import {randomUUID} from 'node:crypto';
import {findConnectedWhatsAppAccount} from './whatsapp-outbox.mjs';

export function automationWhatsAppPhone(value) {
  if (typeof value !== 'string' || value.length > 40) return null;
  const raw = value.trim();
  if (!/^\+?[0-9 .()-]+$/.test(raw)) return null;
  let digits = raw.replace(/\D/g, '');
  const international = raw.startsWith('+') || digits.startsWith('00');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (!international && /^[1-9]\d[2-9]\d{7,8}$/.test(digits)) digits = '55' + digits;
  if (!international && !digits.startsWith('55')) return null;
  if (digits.startsWith('55')) return /^55[1-9]\d[2-9]\d{7,8}$/.test(digits) ? digits : null;
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

export async function getAutomationWhatsApp(query) {
  return {connected: Boolean(await findConnectedWhatsAppAccount(query))};
}

export async function getAutomationWhatsAppStatus(query, {runId, stepIndex}) {
  const {rows:[item]} = await query(`
    SELECT o.status,w.account_id AS "accountId"
    FROM crm.whatsapp_outbox o JOIN crm.whatsapp_conversations w ON w.id=o.conversation_id
    WHERE o.automation_run_id=$1 AND o.automation_step_index=$2`, [runId, stepIndex]);
  if (!item) return null;
  if (item.status === 'queued' && await findConnectedWhatsAppAccount(query) !== item.accountId) {
    return {status:'disconnected', error:'Aguardando a reconexão do WhatsApp usado neste envio.'};
  }
  if (item.status === 'failed') return {status:'failed', error:'Envio de WhatsApp interrompido. Confira a conexão e o telefone do contato.'};
  if (item.status === 'unknown') return {status:'unknown', error:'O WhatsApp não confirmou o envio. Confira a conversa antes de repetir.'};
  return {status:item.status};
}

export async function queueAutomationWhatsApp(client, {runId, stepIndex, contactId, phone, message, actor}) {
  const query = client.query.bind(client);
  const existing = await getAutomationWhatsAppStatus(query, {runId, stepIndex});
  if (existing) return existing;

  const number = automationWhatsAppPhone(phone);
  if (!contactId || !number) {
    return {status:'skipped', error:'O contato vinculado não possui um telefone válido para WhatsApp.'};
  }
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text || text.length > 4000 || text.includes('\u0000')) {
    return {status:'skipped', error:'A mensagem de WhatsApp precisa ter de 1 a 4.000 caracteres.'};
  }
  const accountId = await findConnectedWhatsAppAccount(query);
  if (!accountId) return {status:'disconnected', error:'Aguardando a conexão do WhatsApp por QR code.'};
  const chatId = number + '@s.whatsapp.net';
  const {rows:[created]} = await query(`
    INSERT INTO crm.whatsapp_conversations(account_id,chat_id,phone,contact_id,last_message_at)
    VALUES ($1,$2,$3,$4,now()) ON CONFLICT (account_id,chat_id) DO NOTHING RETURNING id`,
  [accountId, chatId, number, contactId]);
  const target = created ?? (await query(`
    SELECT id FROM crm.whatsapp_conversations WHERE account_id=$1 AND chat_id=$2`, [accountId, chatId])).rows[0];
  if (!target) throw new Error('Conversa indisponível para automação.');
  const item = await query(`
    INSERT INTO crm.whatsapp_outbox(request_id,conversation_id,text,author,automation_run_id,automation_step_index,automation_contact_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (automation_run_id,automation_step_index) WHERE automation_run_id IS NOT NULL DO NOTHING`,
  [randomUUID(), target.id, text, actor || 'CRM Apito', runId, stepIndex, contactId]);
  return item.rowCount ? {status:'queued'} : getAutomationWhatsAppStatus(query, {runId, stepIndex});
}
