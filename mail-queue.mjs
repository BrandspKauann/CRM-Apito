import {readFileSync} from 'node:fs';
import pg from 'pg';
import {isAutomationEmail,openAutomationSmtp} from './automation-smtp.mjs';

const sender='contato@apitodemestre.com.br';
const secret=name=>readFileSync('/run/secrets/'+name,'utf8').trim();
const client=new pg.Client({connectionString:secret('database_url'),connectionTimeoutMillis:8000});
const query=client.query.bind(client);

async function tick(){
  if(!(await query('SELECT pg_try_advisory_lock(44217089) AS locked')).rows[0].locked)return;
  const {rows:[job]}=await query(`
    SELECT q.*,c.subject,c.body FROM crm.mail_queue q
    JOIN crm.mail_campaigns c ON c.id=q.campaign
    WHERE c.active AND q.state='pending'
    AND (SELECT count(*) FROM crm.mail_queue WHERE attempted>now()-interval '24 hours')<300
    AND NOT EXISTS(SELECT FROM crm.mail_queue WHERE attempted>now()-interval '270 seconds')
    ORDER BY c.created_at,q.contact_id LIMIT 1`);
  if(!job)return;
  const args=[job.campaign,job.email];
  const finish=state=>query('UPDATE crm.mail_queue SET state=$3 WHERE campaign=$1 AND email=$2', [...args,state]);
  if(!isAutomationEmail(job.email)||job.email===sender)return finish('blocked');
  process.env.CRM_AUTOMATION_SMTP_KEY=secret('smtp_key');
  const smtp=await openAutomationSmtp(query);
  if(!smtp||smtp.username!==sender||smtp.transport.options.host!=='smtp.gmail.com')throw Error('SMTP');
  await smtp.transport.verify();
  // Reserve before sending. A crash or ambiguous response requires manual review.
  const claim=await query(`UPDATE crm.mail_queue q SET state='review',attempted=now()
    FROM crm.mail_campaigns c WHERE q.campaign=$1 AND q.email=$2 AND q.state='pending'
    AND c.id=q.campaign AND c.active AND c.subject=$3 AND c.body=$4
    AND NOT EXISTS(SELECT FROM crm.mail_optouts o WHERE o.email=q.email)
    AND EXISTS(SELECT FROM brain.contacts b WHERE b.id=q.contact_id AND lower(trim(b.email))=q.email)`,
    [...args,job.subject,job.body]);
  if(!claim.rowCount)return query(`UPDATE crm.mail_queue q SET state='blocked'
    WHERE campaign=$1 AND email=$2 AND state='pending' AND
    (EXISTS(SELECT FROM crm.mail_optouts o WHERE o.email=q.email)
    OR NOT EXISTS(SELECT FROM brain.contacts b WHERE b.id=q.contact_id AND lower(trim(b.email))=q.email))`,args);
  const result=await smtp.transport.sendMail({from:sender,to:job.email,subject:job.subject,
    text:job.body+'\n\nPara sair da lista, responda com SAIR.',
    headers:{'List-Unsubscribe':'<mailto:'+sender+'?subject=SAIR>'}});
  if(result.accepted?.length===1)await finish('accepted');
}
try {
  await client.connect();
  if(process.argv.includes('--count')){
    const {rows}=await query('SELECT DISTINCT lower(trim(email)) AS email FROM brain.contacts');
    console.log(rows.filter(r=>isAutomationEmail(r.email)&&r.email!==sender).length);
  }else await tick();
}catch(e){console.error('Mail queue error',String(e.code||'SMTP').slice(0,16));process.exitCode=1}
finally{await client.end()}
