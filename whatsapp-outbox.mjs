import {createHash} from 'node:crypto';
import {decodeWhatsAppDocument} from './whatsapp-documents.mjs';

const directId = /^(?:[0-9]{7,15}(?:@(?:s\.whatsapp\.net|c\.us))?|[0-9]{1,30}@lid)$/;
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const receipt = /^[\w.-]{1,160}$/;
const expiresAfter = "interval '10 minutes'";
const itemFields = 'id,text,status,created_at AS "createdAt",updated_at AS "updatedAt"';
const supportGroup = 'group:central-support';
const attachmentFields = `CASE WHEN document_content IS NOT NULL THEN
  json_build_object('name',document_name,'mimeType',document_mime_type,'size',octet_length(document_content))
  END AS attachment`;

export class WhatsAppOutboxError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function identifier(value) {
  if (!/^[1-9]\d{0,9}$/.test(String(value)) || Number(value) > 2147483647) {
    throw new RangeError('Conversa ou envio inválido.');
  }
  return Number(value);
}

function phoneDigits(value) {
  if (typeof value !== 'string' || value.length > 40 || !/^\+?[0-9 .()-]+$/.test(value.trim())) {
    throw new RangeError('Informe um número de WhatsApp com DDI e DDD.');
  }
  const phone = value.replace(/\D/g,'');
  if (!/^[1-9]\d{7,14}$/.test(phone)) {
    throw new RangeError('Informe um número de WhatsApp com DDI e DDD.');
  }
  return phone;
}

export async function findConnectedWhatsAppAccount(query) {
  const {rows:[connection]} = await query(`
    SELECT connected_account_id AS "accountId" FROM crm.whatsapp_connection
    WHERE id=1 AND state='connected' AND updated_at >= now()-interval '90 seconds'`);
  return directId.test(connection?.accountId ?? '') ? connection.accountId : null;
}

async function connectedAccount(query) {
  const accountId = await findConnectedWhatsAppAccount(query);
  if (!accountId) {
    throw new WhatsAppOutboxError(409,'Conecte o WhatsApp para enviar mensagens.');
  }
  return accountId;
}

export async function openWhatsAppConversation(transaction, {phone:value}) {
  const phone = phoneDigits(value);
  const chatId = phone+'@s.whatsapp.net';
  return transaction(async client => {
    const query = client.query.bind(client);
    const accountId = await connectedAccount(query);
    const {rows:[existing]} = await query(`
      SELECT id FROM crm.whatsapp_conversations
      WHERE account_id=$1 AND (phone=$2 OR chat_id=$3)
      ORDER BY (chat_id=$3) DESC,id LIMIT 1`,[accountId,phone,chatId]);
    if (existing) return existing;

    const aliases = [phone,'00'+phone];
    if (/^55[1-9][0-9]{9,10}$/.test(phone)) aliases.push(phone.slice(2));
    const {rows:contacts} = await query(`
      SELECT id FROM brain.contacts
      WHERE phone ~ '^[+]?[0-9 .() -]+$' AND regexp_replace(phone,'[^0-9]','','g')=ANY($1::text[])
      LIMIT 2`,[aliases]);
    const {rows:[created]} = await query(`
      INSERT INTO crm.whatsapp_conversations(account_id,chat_id,phone,contact_id,last_message_at)
      VALUES($1,$2,$3,$4,now()) ON CONFLICT (account_id,chat_id) DO NOTHING RETURNING id`,
      [accountId,chatId,phone,contacts.length === 1 ? contacts[0].id : null]);
    if (created) return created;
    const {rows:[concurrent]} = await query(`
      SELECT id FROM crm.whatsapp_conversations WHERE account_id=$1 AND chat_id=$2`,[accountId,chatId]);
    if (!concurrent) throw new WhatsAppOutboxError(409,'Reabra a conversa e tente novamente.');
    return concurrent;
  });
}

function validateRequest(requestId, author) {
  if (typeof requestId !== 'string' || !uuid.test(requestId)) throw new RangeError('Pedido de envio inválido.');
  if (typeof author !== 'string' || !author || author.length > 254) throw new RangeError('Conta inválida.');
}

export async function queueWhatsAppText(transaction, conversationId, message) {
  return queueText(transaction, identifier(conversationId), message);
}

export function queueWhatsAppSupportGroupText(transaction, message) {
  return queueText(transaction, null, message);
}

async function queueText(transaction, conversationId, {text,requestId,author,attachment}) {
  const group = conversationId === null;
  const document = !group && attachment != null ? decodeWhatsAppDocument(attachment) : null;
  const digest = document ? createHash('sha256').update(document.content).digest('hex') : null;
  text = typeof text === 'string' ? text.trim() : '';
  if ((!text && !document) || text.length > 4000 || text.includes('\u0000')) {
    throw new RangeError('Escreva uma mensagem de até 4.000 caracteres.');
  }
  validateRequest(requestId, author);
  return transaction(async client => {
    const query = client.query.bind(client);
    async function priorRequest() {
      const {rows:[previous]} = await query(`
        SELECT ${itemFields},${attachmentFields}, conversation_id,author,
          CASE WHEN document_content IS NOT NULL THEN encode(sha256(document_content),'hex') END AS "documentDigest",
          (SELECT chat_id FROM crm.whatsapp_conversations WHERE id=o.conversation_id) AS "chatId"
        FROM crm.whatsapp_outbox o WHERE request_id=$1::uuid`,[requestId]);
      if (!previous) return null;
      const {conversation_id: storedConversation, author: storedAuthor, chatId, documentDigest, ...item} = previous;
      const sameTarget = group ? chatId === supportGroup : storedConversation === conversationId && directId.test(chatId);
      const sameDocument = (documentDigest ?? null) === digest && (!document ||
        (item.attachment?.name === document.name && item.attachment.mimeType === document.mimeType));
      if (!sameTarget || storedAuthor !== author || item.text !== text || !sameDocument) {
        throw new WhatsAppOutboxError(409,'Este pedido já está associado a outro envio.');
      }
      return item;
    }
    const previous = await priorRequest();
    if (previous) return previous;

    let targetId = conversationId;
    if (group) {
      const accountId = await connectedAccount(query);
      await query(`
        INSERT INTO crm.whatsapp_conversations(account_id,chat_id,last_message_at)
        VALUES ($1,$2,now()) ON CONFLICT (account_id,chat_id) DO NOTHING`,[accountId,supportGroup]);
      const {rows:[thread]} = await query(`
        SELECT id FROM crm.whatsapp_conversations WHERE account_id=$1 AND chat_id=$2`,[accountId,supportGroup]);
      if (!thread) throw new WhatsAppOutboxError(409,'Grupo indisponível para envio.');
      targetId = thread.id;
    } else {
      const {rows:[thread]} = await query(`
        SELECT account_id AS "accountId",chat_id AS "chatId"
        FROM crm.whatsapp_conversations WHERE id=$1 AND chat_id NOT LIKE 'group:%'`,[conversationId]);
      if (!thread) throw new WhatsAppOutboxError(404,'Conversa não encontrada.');
      const accountId = await connectedAccount(query);
      if (thread.accountId !== accountId || !directId.test(thread.chatId)) {
        throw new WhatsAppOutboxError(409,'Esta conversa pertence a outro número conectado.');
      }
    }
    const {rows:[created]} = document ? await query(`
      INSERT INTO crm.whatsapp_outbox(request_id,conversation_id,text,author,
        document_name,document_mime_type,document_content)
      VALUES($1::uuid,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (request_id) DO NOTHING RETURNING ${itemFields},${attachmentFields}`,
      [requestId,targetId,text,author,document.name,document.mimeType,document.content]) : await query(`
      INSERT INTO crm.whatsapp_outbox(request_id,conversation_id,text,author)
      VALUES($1::uuid,$2,$3,$4) ON CONFLICT (request_id) DO NOTHING RETURNING ${itemFields}`,
      [requestId,targetId,text,author]);
    return created ?? await priorRequest();
  });
}

export async function getWhatsAppSupportGroupText(query, {requestId,author}) {
  validateRequest(requestId, author);
  const {rows:[item]} = await query(`
    SELECT ${itemFields} FROM crm.whatsapp_outbox o
    WHERE request_id=$1::uuid AND author=$2 AND EXISTS (
      SELECT 1 FROM crm.whatsapp_conversations WHERE id=o.conversation_id AND chat_id=$3
    )`,[requestId,author,supportGroup]);
  return item ?? null;
}

export async function listWhatsAppOutbox(query, conversationId) {
  conversationId = identifier(conversationId);
  const {rowCount} = await query(`
    SELECT id FROM crm.whatsapp_conversations WHERE id=$1 AND chat_id NOT LIKE 'group:%'`,[conversationId]);
  if (!rowCount) return null;
  const {rows:items} = await query(`
    SELECT o.id,o.text,o.provider_id AS "providerId",o.author='Apitinho' AS "isApitinho",${attachmentFields},CASE WHEN status='queued' AND automation_run_id IS NULL AND created_at < now()-${expiresAfter}
      THEN 'failed' ELSE status END AS status, created_at AS "createdAt", updated_at AS "updatedAt"
    FROM crm.whatsapp_outbox o WHERE o.conversation_id=$1
      AND (o.status NOT IN ('accepted','unknown') OR NOT EXISTS (
        SELECT 1 FROM crm.whatsapp_messages m
        WHERE m.conversation_id=o.conversation_id AND m.provider_id=o.provider_id AND m.direction='outbound'))
    ORDER BY o.id DESC LIMIT 30`,[conversationId]);
  return {items};
}

export async function recoverWhatsAppOutbox(query) {
  await query(`
    UPDATE crm.whatsapp_outbox SET
      status=CASE WHEN status='sending' THEN 'unknown' ELSE 'failed' END,updated_at=clock_timestamp()
    WHERE status='sending' OR (status='queued' AND automation_run_id IS NULL AND created_at < now()-${expiresAfter})`);
}

export async function claimWhatsAppText(query, accountId) {
  if (typeof accountId !== 'string' || !directId.test(accountId)) return null;
  const {rows:[job]} = await query(`
    WITH expired AS (
      UPDATE crm.whatsapp_outbox o SET status='failed',updated_at=clock_timestamp()
      WHERE o.status='queued' AND (
        (o.automation_run_id IS NULL AND o.created_at < now()-${expiresAfter})
        OR EXISTS (
          SELECT 1 FROM crm.whatsapp_automation_outbox_status a
          WHERE a.id=o.id AND a.state='cancelled'
        )
      )
    ), next AS MATERIALIZED (
      SELECT o.id,o.automation_run_id,w.account_id,w.chat_id FROM crm.whatsapp_outbox o
      JOIN crm.whatsapp_conversations w ON w.id=o.conversation_id
      JOIN crm.whatsapp_connection c ON c.id=1 AND c.connected_account_id=w.account_id
      WHERE o.status='queued' AND w.account_id=$1 AND c.state='connected'
        AND c.updated_at >= now()-interval '90 seconds'
        AND ((o.automation_run_id IS NULL AND o.created_at >= now()-${expiresAfter})
          OR EXISTS (
            SELECT 1 FROM crm.whatsapp_automation_outbox_status a
            WHERE a.id=o.id AND a.state='ready'
          ))
      ORDER BY o.created_at,o.id LIMIT 1 FOR UPDATE OF o SKIP LOCKED
    ), reserved AS MATERIALIZED (
      SELECT * FROM next
      WHERE automation_run_id IS NULL OR crm.lock_whatsapp_automation_outbox(id)
    )
    UPDATE crm.whatsapp_outbox o SET status='sending',updated_at=clock_timestamp()
    FROM reserved WHERE o.id=reserved.id
    RETURNING o.id,o.conversation_id AS "conversationId",reserved.account_id AS "accountId",
      reserved.chat_id AS "chatId",o.text,o.document_name AS "documentName",
      o.document_mime_type AS "documentMimeType",o.document_content AS "documentContent"`,
    [accountId]);
  return job ?? null;
}

export async function finishWhatsAppText(query, id, status, providerId=null) {
  id = identifier(id);
  const validReceipt = typeof providerId === 'string' && receipt.test(providerId);
  if (!['accepted','failed','unknown'].includes(status) ||
      (status === 'accepted' && !validReceipt)) {
    throw new RangeError('Resultado de envio inválido.');
  }
  await query(`
    WITH finished AS (
      UPDATE crm.whatsapp_outbox SET status=$2,provider_id=$3,updated_at=clock_timestamp()
      WHERE id=$1 AND status='sending' RETURNING conversation_id,status,provider_id,text,updated_at,
        document_name,document_mime_type,document_content
    ), recorded AS (
      INSERT INTO crm.whatsapp_messages(conversation_id,provider_id,direction,kind,text,sent_at)
      SELECT conversation_id,provider_id,'outbound',
        CASE WHEN document_content IS NULL THEN 'text' ELSE 'document' END,text,updated_at
      FROM finished WHERE status='accepted'
      ON CONFLICT (conversation_id,provider_id) DO NOTHING RETURNING conversation_id,provider_id
    ), attached AS (
      INSERT INTO crm.whatsapp_documents(conversation_id,provider_id,name,mime_type,content)
      SELECT f.conversation_id,f.provider_id,f.document_name,f.document_mime_type,f.document_content
      FROM finished f LEFT JOIN recorded r USING(conversation_id,provider_id)
      WHERE f.status='accepted' AND f.document_content IS NOT NULL
      ON CONFLICT (conversation_id,provider_id) DO NOTHING
    )
    UPDATE crm.whatsapp_conversations w SET last_message_at=greatest(last_message_at,f.updated_at)
    FROM finished f WHERE f.status='accepted' AND w.id=f.conversation_id`,
    [id,status,status !== 'failed' && validReceipt ? providerId : null]);
}
