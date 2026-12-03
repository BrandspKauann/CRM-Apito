import {isAutomationEmail, openAutomationSmtp} from './automation-smtp.mjs';

const fields = 'id,status,error';
const pending = "r.status IN ('queued','waiting','retry') AND r.deal_id IS NOT NULL AND r.step_index=o.step_index";
const recipientValid = 'coalesce(d.contact=o.contact_id AND lower(btrim(c.email))=lower(btrim(o.recipient)),false)';
const recipientChanged = 'O contato vinculado ou seu e-mail mudou antes do envio.';
const confirmationLost = 'O SMTP não confirmou o envio. Confira a caixa de enviados antes de reenviar.';

export async function getAutomationEmailStatus(query, {runId, stepIndex}) {
  const {rows:[row]} = await query(`
    SELECT ${fields} FROM crm.automation_email_outbox WHERE run_id=$1 AND step_index=$2`, [runId, stepIndex]);
  return row || null;
}

export async function queueAutomationEmail(query, {runId, stepIndex, contactId, recipient, subject, message}) {
  if (!Number.isInteger(contactId) || contactId < 1 || !isAutomationEmail(recipient) ||
      typeof subject !== 'string' || !subject.trim() || subject.length > 200 ||
      /[\r\n\u0000]/.test(subject) || typeof message !== 'string' || !message.trim() || message.length > 4000 ||
      message.includes('\u0000')) {
    throw new RangeError('Confira o e-mail do contato, o assunto e a mensagem.');
  }
  const {rows:[row]} = await query(`
    INSERT INTO crm.automation_email_outbox(run_id,step_index,contact_id,recipient,subject,message)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(run_id,step_index) DO NOTHING
    RETURNING ${fields}`, [runId,stepIndex,contactId,recipient,subject,message]);
  return row || getAutomationEmailStatus(query, {runId,stepIndex});
}

async function claimEmail(transaction) {
  return transaction(async client => {
    const {rows:[job]} = await client.query(`
      WITH next AS (
        SELECT o.id,${recipientValid} AS recipient_valid FROM crm.automation_email_outbox o
        JOIN crm.automation_flow_runs r ON r.id=o.run_id
        JOIN crm.automation_flows f ON f.id=r.flow_id
        JOIN crm.deals d ON d.id=r.deal_id
        LEFT JOIN brain.contacts c ON c.id=o.contact_id
        WHERE f.status='active' AND ${pending} AND o.status IN ('queued','retry') AND o.due_at<=now()
        ORDER BY o.due_at,o.id LIMIT 1 FOR UPDATE OF o SKIP LOCKED
      )
      UPDATE crm.automation_email_outbox o
      SET status='sending',updated_at=now(),attempts=least(attempts+1,1000),error=NULL
      FROM next WHERE o.id=next.id
      RETURNING o.id,o.recipient,o.subject,o.message,o.attempts,next.recipient_valid`);
    return job;
  });
}

async function eligible(query, job) {
  const {rows:[current]} = await query(`
    SELECT ${recipientValid} AS recipient_valid FROM crm.automation_email_outbox o
    JOIN crm.automation_flow_runs r ON r.id=o.run_id
    JOIN crm.automation_flows f ON f.id=r.flow_id
    JOIN crm.deals d ON d.id=r.deal_id
    LEFT JOIN brain.contacts c ON c.id=o.contact_id
    WHERE o.id=$1 AND o.status='sending' AND f.status='active' AND ${pending}`, [job.id]);
  return current;
}

async function finish(query, job, status, error = null, delay = 0) {
  await query(`
    UPDATE crm.automation_email_outbox
    SET status=$2,error=$3,due_at=now()+$4::integer*interval '1 second',updated_at=now()
    WHERE id=$1 AND status='sending'`, [job.id,status,error,delay]);
}

function deliveryStatus(error, attempts) {
  const command = typeof error?.command === 'string' ? error.command.toUpperCase() : '';
  const responseCode = error?.responseCode;
  const temporary = responseCode >= 400 && responseCode < 500;
  const beforeData = /^(?:CONN|EHLO|HELO|STARTTLS|AUTH\b|MAIL FROM|RCPT TO)/.test(command);
  const authFailure = error?.code === 'EAUTH';
  if (authFailure || temporary || (beforeData && !responseCode)) {
    const delay = Math.min(3600, 30 * 2 ** Math.min(attempts - 1, 7));
    const message = authFailure ? 'O SMTP recusou as credenciais. Atualize a configuração de e-mail.' :
      'O SMTP está temporariamente indisponível. O envio será tentado novamente.';
    return {status:'retry',message,delay};
  }
  if (responseCode >= 500 && responseCode < 600) {
    return {status:'failed',message:'O SMTP recusou a mensagem ou o destinatário.'};
  }
  return {status:'unknown',message:confirmationLost};
}

async function dispatch(query, smtp, job) {
  const current = await eligible(query, job);
  if (!current) {
    await finish(query, job, 'queued');
    return;
  }
  if (!job.recipient_valid || !current.recipient_valid) {
    await finish(query, job, 'failed', recipientChanged);
    return;
  }
  const {username, transport} = smtp;
  const domain = username.split('@')[1];
  let result;
  try {
    result = await transport.sendMail({
      from:username, to:job.recipient, envelope:{from:username,to:job.recipient},
      subject:job.subject, text:job.message, messageId:`<crm-apito-automation-${job.id}@${domain}>`,
    });
  } catch (error) {
    const {status,message,delay} = deliveryStatus(error, job.attempts);
    await finish(query, job, status, message, delay);
    return;
  }
  if (result.accepted?.length === 1) await finish(query, job, 'sent');
  else await finish(query, job, 'unknown', confirmationLost);
}

export async function runAutomationEmailWork({transaction, query, limit = 3, openSmtp = openAutomationSmtp}) {
  await query(`
    UPDATE crm.automation_email_outbox SET status='unknown',error=$1,updated_at=now()
    WHERE status='sending' AND updated_at<now()-interval '2 minutes'`, [confirmationLost]);
  const smtp = await openSmtp(query);
  if (!smtp) return 0;
  let sent = 0;
  try {
    while (sent < limit) {
      const job = await claimEmail(transaction);
      if (!job) break;
      await dispatch(query, smtp, job);
      sent++;
    }
    return sent;
  } finally {
    smtp.transport.close();
  }
}
