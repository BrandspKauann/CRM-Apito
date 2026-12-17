import {maxWhatsAppAudioBytes, normalizeWhatsAppAudioType} from './whatsapp-audio.mjs';
import {maxWhatsAppDocumentBytes, whatsappDocumentDetails} from './whatsapp-documents.mjs';
import {leadPresentation} from './lead-presentation.mjs';

const maxId = 2147483647;
const phonePattern = /^[0-9]{7,15}$/;
const directChat = /^(?:[0-9]{7,15}(?:@(?:s\.whatsapp\.net|c\.us))?|[0-9]{1,30}@lid)$/;

function providerValue(value, maximum) {
  if (typeof value !== 'string') return '';
  return value.replace(/\u0000/g,'').trim().slice(0,maximum);
}

function validateMessage(packet) {
  const {accountId,chatId,messageId,phone,direction,sentAt,kind,name,text,historical} = packet ?? {};
  const sent = typeof sentAt === 'string' ? new Date(sentAt) : null;
  if (typeof accountId !== 'string' || !directChat.test(accountId) ||
      typeof chatId !== 'string' || !directChat.test(chatId) ||
      typeof messageId !== 'string' || !/^[\w.-]{1,160}$/.test(messageId) ||
      !['inbound','outbound'].includes(direction) || typeof kind !== 'string' ||
      !/^[a-z][a-z0-9_-]{0,31}$/.test(kind) || sent == null || !Number.isFinite(sent.valueOf()) ||
      (phone !== '' && (typeof phone !== 'string' || !phonePattern.test(phone)))) {
    throw new TypeError('Mensagem individual do WhatsApp inválida.');
  }
  return {accountId,chatId,messageId,phone,direction,sentAt:sent.toISOString(),kind,
    name:providerValue(name,200),text:providerValue(text,16000),historical:historical === true};
}

export function phoneAliases(phone) {
  const aliases = [phone,'00'+phone];
  // A number known to be Brazilian may also be stored as DDD + subscriber.
  if (/^55[1-9][0-9]{9,10}$/.test(phone)) aliases.push(phone.slice(2));
  return aliases;
}

export async function ingestWhatsAppMessage(transaction, packet) {
  const message = validateMessage(packet);
  const audioType = message.kind === 'audio' && normalizeWhatsAppAudioType(packet.audio?.mimeType);
  const audio = packet.audio?.data;
  const document = message.kind === 'document' && whatsappDocumentDetails(packet.document);
  const documentContent = packet.document?.data;
  return transaction(async client => {
    // The conflict update takes a row lock so retries and simultaneous first messages
    // resolve the same conversation even if two workers overlap during a restart.
    const {rows:[thread]} = await client.query(`
      INSERT INTO crm.whatsapp_conversations(account_id,chat_id,phone,name,last_message_at)
      VALUES($1,$2,$3,$4,$5)
      ON CONFLICT (account_id,chat_id) DO UPDATE SET account_id=EXCLUDED.account_id
      RETURNING id,phone,name,contact_id,company_id,contact_manually_linked`,
      [message.accountId,message.chatId,message.phone,message.name,message.sentAt]);
    const inserted = await client.query(`
      INSERT INTO crm.whatsapp_messages(conversation_id,provider_id,direction,kind,text,sent_at)
      VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT (conversation_id,provider_id) DO NOTHING RETURNING id`,
      [thread.id,message.messageId,message.direction,message.kind,message.text,message.sentAt]);
    if (audioType && Buffer.isBuffer(audio) && audio.length && audio.length <= maxWhatsAppAudioBytes) {
      await client.query(`
        INSERT INTO crm.whatsapp_audio(conversation_id,provider_id,mime_type,content)
        VALUES($1,$2,$3,$4) ON CONFLICT (conversation_id,provider_id) DO NOTHING`,
        [thread.id,message.messageId,audioType,audio]);
    }
    if (document && Buffer.isBuffer(documentContent) && documentContent.length &&
        documentContent.length <= maxWhatsAppDocumentBytes) {
      await client.query(`
        INSERT INTO crm.whatsapp_documents(conversation_id,provider_id,name,mime_type,content)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT (conversation_id,provider_id) DO NOTHING`,
        [thread.id,message.messageId,document.name,document.mimeType,documentContent]);
    }
    if (!inserted.rowCount) return {inserted:false,conversationId:thread.id};

    const phone = thread.phone || message.phone;
    let contactId = thread.contact_id;
    if (contactId == null && phone && !thread.contact_manually_linked) {
      const {rows} = await client.query(`
        SELECT DISTINCT contact_id AS id FROM brain.contact_phones
        WHERE key=brain.phone_key($1) LIMIT 2`,[phone]);
      if (rows.length === 1) contactId = rows[0].id;
    }
    await client.query(`
      UPDATE crm.whatsapp_conversations
      SET phone=$2, contact_id=$3, last_message_at=greatest(last_message_at,$4::timestamptz),
        name=CASE WHEN $5<>'' AND ($4::timestamptz>=last_message_at OR name='') THEN $5 ELSE name END
      WHERE id=$1`,[thread.id,phone,contactId,message.sentAt,message.name]);

    if (contactId == null && !thread.contact_manually_linked && !thread.company_id &&
        message.direction === 'inbound' && !message.historical) {
      const displayName = message.name || thread.name;
      await client.query(`
        INSERT INTO crm.commercial_inbox(title,source,source_ref,contact_name,phone,notes,created_by)
        VALUES($1,'whatsapp',$2,$3,$4,'Conversa recebida pelo WhatsApp.','Integração WhatsApp')
        ON CONFLICT (source,source_ref) DO NOTHING`,
        [displayName || phone || 'Conversa do WhatsApp',String(thread.id),displayName,phone]);
    }
    return {inserted:true,conversationId:thread.id};
  });
}

function positiveInteger(value, maximum) {
  if (!/^\d{1,10}$/.test(String(value)) || Number(value)<1 || Number(value)>maximum) {
    throw new RangeError('Identificador ou limite do WhatsApp inválido.');
  }
  return Number(value);
}

function timestampCursor(value) {
  if (value == null) return [null,null];
  try {
    if (typeof value !== 'string' || !/^[\w-]{1,120}$/.test(value)) throw Error();
    const [date,id] = JSON.parse(Buffer.from(value,'base64url').toString('utf8'));
    if (typeof date !== 'string' || new Date(date).toISOString() !== date) throw Error();
    return [date,positiveInteger(id,maxId)];
  } catch {
    throw new RangeError('Página de conversas do WhatsApp inválida.');
  }
}

function pageResult(rows, limit, cursor) {
  const items = rows.slice(0,limit);
  return {items,nextCursor:rows.length>limit ? cursor(items.at(-1)) : null};
}

const links = `
  LEFT JOIN crm.commercial_inbox i ON i.source='whatsapp' AND i.source_ref=w.id::text
  LEFT JOIN crm.deals d ON d.id=i.converted_deal_id
  LEFT JOIN brain.contacts p ON p.id=coalesce(d.contact,w.contact_id)`;
const companyLink = 'coalesce(d.company,w.company_id,p.company)';
const threadFields = `w.id,w.phone,coalesce(nullif(p.name,''),nullif(w.name,''),nullif(w.phone,''),'Conversa do WhatsApp') AS name,
  coalesce(d.contact,w.contact_id) AS "contactId",p.name AS "contactName",
  ${companyLink} AS "companyId",coalesce(d.company,w.company_id) AS "directCompanyId",
  d.id AS "dealId",d.stage AS "dealStage",w.last_message_at AS "lastMessageAt"`;
const photoFields = `(wp.checked_at IS NOT NULL) AS "photoAvailable",wp.checked_at AS "photoVersion"`;
const photoJoin = `LEFT JOIN crm.whatsapp_profile_photos wp ON wp.conversation_id=w.id AND wp.valid_until>now()
  AND EXISTS (SELECT FROM crm.whatsapp_connection c WHERE c.id=1 AND c.state='connected'
    AND c.connected_account_id=w.account_id AND c.updated_at >= now()-interval '90 seconds')`;
const commercialDetails = `
  b.name AS "companyName",d.name AS "dealName",d.amount AS "dealAmount",
  coalesce(lead.source,i.source,'whatsapp') AS source,coalesce(lead.attribution,i.attribution,'{}'::jsonb) AS attribution,
  d.lead_origin_override,
  nullif(d.next_action,'') AS "nextAction",d.follow_up_on::text AS "followUpOn",nr.task AS "nextTask"`;
const commercialJoins = `
  LEFT JOIN brain.companies b ON b.id=${companyLink}
  LEFT JOIN LATERAL (
    SELECT source,attribution FROM crm.commercial_inbox WHERE converted_deal_id=d.id
    ORDER BY (source='form') DESC,created_at DESC,id DESC LIMIT 1
  ) lead ON true
  LEFT JOIN LATERAL (
    SELECT json_build_object('id',t.id,'title',t.title,'kind',t.kind,
      'responsible',t.responsible,'dueOn',t.due_on) AS task
    FROM crm.commercial_tasks t WHERE t.completed_at IS NULL
      AND (t.deal_id=d.id OR (t.deal_id IS NULL AND t.contact_id=p.id))
    ORDER BY t.due_on,t.id LIMIT 1
  ) nr ON true`;
const previewFields = `left(m.text,240) AS "lastText",m.direction AS "lastDirection",m.kind AS "lastKind"`;
const previewJoin = `LEFT JOIN LATERAL (
  SELECT direction,text,kind FROM crm.whatsapp_messages WHERE conversation_id=w.id ORDER BY sent_at DESC,id DESC LIMIT 1
) m ON true`;

export async function listWhatsAppConversations(query, {limit=30,before=null,q='',view='all',folder=null,owner=null}={}) {
  limit = positiveInteger(limit,100);
  if (!['all','inbox','campaign'].includes(view)) throw new RangeError('Filtro de conversas inválido.');
  let members=null;
  if(folder!==null){
    if(!owner)throw new RangeError('Sessão inválida.');
    const {rows:[group]}=await query('SELECT members FROM crm.whatsapp_folders WHERE id=$1 AND owner_name=$2',[positiveInteger(folder,maxId),owner]);
    members=group?.members||[];
    if(!members.length)return {items:[],nextCursor:null};
  }
  const campaign = `EXISTS (SELECT 1 FROM crm.whatsapp_outbox o WHERE o.conversation_id=w.id
    AND o.author='Apito de Mestre / comunicado' AND o.status='accepted')`;
  // Replies stay in both views. Only hide threads consisting solely of notices.
  const filter = view === 'campaign' ? `AND ${campaign}` : view === 'inbox' ? `AND (
    NOT ${campaign} OR EXISTS (
      SELECT 1 FROM crm.whatsapp_messages x WHERE x.conversation_id=w.id
      AND (x.direction='inbound' OR NOT EXISTS (
        SELECT 1 FROM crm.whatsapp_outbox y WHERE y.conversation_id=x.conversation_id
          AND y.provider_id=x.provider_id AND y.author='Apito de Mestre / comunicado'
      ))
    ))` : '';
  const search = q.trim().slice(0,100);
  const [date,id] = timestampCursor(before);
  const {rows} = await query(`
    WITH recent AS (
      SELECT w.* FROM crm.whatsapp_conversations w ${search ? links : ''}
      WHERE w.chat_id NOT LIKE 'group:%'
        ${filter}
        ${members ? 'AND w.id=ANY($'+(search?6:4)+'::int[])' : ''}
        AND ($1::timestamptz IS NULL OR (w.last_message_at,w.id)<($1::timestamptz,$2::int))
        ${search ? `AND (strpos(lower(coalesce(nullif(p.name,''),w.name)),lower($4))>0
          OR ($5<>'' AND strpos(w.phone,$5)>0))` : ''}
      ORDER BY w.last_message_at DESC,w.id DESC LIMIT $3
    )
    SELECT ${threadFields},${previewFields},${photoFields}
    FROM recent w ${links} ${previewJoin} ${photoJoin}
    ORDER BY w.last_message_at DESC,w.id DESC`,
    [...(search ? [date,id,limit+1,search,/^[+\d ().-]+$/.test(search) ? search.replace(/\D/g,'') : ''] : [date,id,limit+1]),...(members?[members]:[])]);
  return pageResult(rows,limit,row=>Buffer.from(JSON.stringify([new Date(row.lastMessageAt).toISOString(),row.id])).toString('base64url'));
}

export async function getWhatsAppConversation(query, id, {limit=50,before=null,withAuthor=false}={}) {
  id = positiveInteger(id,maxId);
  limit = positiveInteger(limit,100);
  const [date,cursorId] = timestampCursor(before);
  const {rows:[conversation]} = await query(`
    SELECT ${threadFields},${commercialDetails},${photoFields},EXISTS (
      SELECT FROM crm.whatsapp_connection c WHERE c.id=1 AND c.state='connected'
        AND c.connected_account_id=w.account_id AND c.updated_at >= now()-interval '90 seconds'
    ) AS "canSend" FROM crm.whatsapp_conversations w ${links} ${commercialJoins} ${photoJoin}
    WHERE w.id=$1 AND w.chat_id NOT LIKE 'group:%'`,[id]);
  if (!conversation) return null;
  Object.assign(conversation,leadPresentation(conversation));
  if (!conversation.originLabel || conversation.originLabel === 'Não informada') conversation.originLabel='Mensagem no WhatsApp';
  const {rows} = await query(`
    SELECT m.id,m.provider_id AS "providerId",m.direction,m.kind,m.text,m.sent_at AS "sentAt",
      ${withAuthor?`CASE WHEN m.direction='outbound' THEN (
        SELECT CASE WHEN count(DISTINCT src.author)=1 THEN min(src.author) END
        FROM crm.whatsapp_outbox src WHERE src.conversation_id=m.conversation_id
        AND src.provider_id=m.provider_id AND src.provider_id<>''
      ) END AS "senderAccount",`:''}
      m.direction='outbound' AND EXISTS (SELECT FROM crm.whatsapp_outbox o
        WHERE o.conversation_id=m.conversation_id AND o.provider_id=m.provider_id
        AND o.author='Apitinho') AS "isApitinho",
      EXISTS (SELECT FROM crm.whatsapp_audio a
        WHERE a.conversation_id=m.conversation_id AND a.provider_id=m.provider_id) AS "audioAvailable",
      tr.text AS "transcriptText",tr.status AS "transcriptStatus",
      CASE WHEN d.conversation_id IS NOT NULL THEN
        json_build_object('name',d.name,'mimeType',d.mime_type,'size',d.size) END AS attachment
    FROM crm.whatsapp_messages m
    LEFT JOIN crm.whatsapp_documents d ON d.conversation_id=m.conversation_id AND d.provider_id=m.provider_id
    LEFT JOIN crm.whatsapp_audio_transcripts tr ON tr.conversation_id=m.conversation_id AND tr.provider_id=m.provider_id
    WHERE m.conversation_id=$1 AND ($2::timestamptz IS NULL OR (m.sent_at,m.id)<($2::timestamptz,$3::int))
    ORDER BY m.sent_at DESC,m.id DESC LIMIT $4`,[id,date,cursorId,limit+1]);
  return {conversation,...pageResult(rows,limit,row=>Buffer.from(JSON.stringify([new Date(row.sentAt).toISOString(),row.id])).toString('base64url'))};
}

export async function getWhatsAppAudio(query, conversationId, messageId) {
  const {rows:[audio]} = await query(`
    SELECT a.mime_type AS "mimeType",a.content
    FROM crm.whatsapp_messages m
    JOIN crm.whatsapp_conversations w ON w.id=m.conversation_id
    JOIN crm.whatsapp_audio a ON a.conversation_id=m.conversation_id AND a.provider_id=m.provider_id
    WHERE w.id=$1 AND m.id=$2 AND w.chat_id NOT LIKE 'group:%' AND m.kind='audio'`,
    [positiveInteger(conversationId,maxId),positiveInteger(messageId,maxId)]);
  return audio ?? null;
}

export async function getWhatsAppDocument(query, conversationId, messageId) {
  const {rows:[document]} = await query(`
    SELECT d.name,d.mime_type AS "mimeType",d.content
    FROM crm.whatsapp_messages m
    JOIN crm.whatsapp_documents d ON d.conversation_id=m.conversation_id AND d.provider_id=m.provider_id
    JOIN crm.whatsapp_conversations w ON w.id=m.conversation_id
    WHERE w.id=$1 AND m.id=$2 AND w.chat_id NOT LIKE 'group:%' AND m.kind='document'`,
    [positiveInteger(conversationId,maxId),positiveInteger(messageId,maxId)]);
  return document ?? null;
}

export async function getWhatsAppPhoto(query, conversationId) {
  const {rows:[photo]} = await query(`
    SELECT p.mime_type AS "mimeType",p.content
    FROM crm.whatsapp_profile_photos p
    JOIN crm.whatsapp_conversations w ON w.id=p.conversation_id
    JOIN crm.whatsapp_connection c ON c.id=1 AND c.connected_account_id=w.account_id
    WHERE w.id=$1 AND w.chat_id NOT LIKE 'group:%' AND p.valid_until>now()
      AND c.state='connected' AND c.updated_at >= now()-interval '90 seconds'`,[conversationId]);
  return photo ?? null;
}

export async function requestWhatsAppPhoto(query, conversationId) {
  await query(`
    INSERT INTO crm.whatsapp_profile_photos AS p(conversation_id,requested_at)
    SELECT w.id,clock_timestamp()
    FROM crm.whatsapp_conversations w
    JOIN crm.whatsapp_connection c ON c.id=1 AND c.connected_account_id=w.account_id
    WHERE w.id=$1 AND w.chat_id NOT LIKE 'group:%' AND c.state='connected'
      AND c.updated_at >= now()-interval '90 seconds'
      AND EXISTS (SELECT FROM crm.whatsapp_messages m WHERE m.conversation_id=w.id AND m.direction='inbound')
    ON CONFLICT (conversation_id) DO UPDATE SET requested_at=EXCLUDED.requested_at
    WHERE p.requested_at <= now()-interval '30 minutes'
      AND (p.checked_at IS NULL OR p.checked_at <= now()-interval '30 minutes')
      AND (p.valid_until IS NULL OR p.valid_until <= now())`,[conversationId]);
}

export async function getWhatsAppProfile(query, kind, id) {
  id = positiveInteger(id,maxId);
  if (!['contact','company'].includes(kind)) throw new RangeError('Tipo de ficha do WhatsApp inválido.');
  const match = kind === 'contact' ? 'coalesce(d.contact,w.contact_id)' : companyLink;
  const [{rows:[totals]},{rows:items}] = await Promise.all([
    query(`SELECT count(*) FILTER (WHERE m.direction='inbound') AS received,
        count(*) FILTER (WHERE m.direction='outbound') AS sent,max(m.sent_at) AS "lastMessageAt"
      FROM crm.whatsapp_conversations w ${links}
      JOIN crm.whatsapp_messages m ON m.conversation_id=w.id WHERE ${match}=$1`,[id]),
    query(`SELECT ${threadFields},${previewFields}
      FROM crm.whatsapp_conversations w ${links} ${previewJoin}
      WHERE ${match}=$1 ORDER BY w.last_message_at DESC,w.id DESC LIMIT 12`,[id])
  ]);
  return {sent:Number(totals.sent),received:Number(totals.received),lastMessageAt:totals.lastMessageAt,items};
}
