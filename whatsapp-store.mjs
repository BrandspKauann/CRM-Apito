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

function phoneAliases(phone) {
  const aliases = [phone,'00'+phone];
  // A number known to be Brazilian may also be stored as DDD + subscriber.
  if (/^55[1-9][0-9]{9,10}$/.test(phone)) aliases.push(phone.slice(2));
  return aliases;
}

export async function ingestWhatsAppMessage(transaction, packet) {
  const message = validateMessage(packet);
  return transaction(async client => {
    // The conflict update takes a row lock so retries and simultaneous first messages
    // resolve the same conversation even if two workers overlap during a restart.
    const {rows:[thread]} = await client.query(`
      INSERT INTO crm.whatsapp_conversations(account_id,chat_id,phone,name,last_message_at)
      VALUES($1,$2,$3,$4,$5)
      ON CONFLICT (account_id,chat_id) DO UPDATE SET account_id=EXCLUDED.account_id
      RETURNING id,phone,name,contact_id`,
      [message.accountId,message.chatId,message.phone,message.name,message.sentAt]);
    const inserted = await client.query(`
      INSERT INTO crm.whatsapp_messages(conversation_id,provider_id,direction,kind,text,sent_at)
      VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT (conversation_id,provider_id) DO NOTHING RETURNING id`,
      [thread.id,message.messageId,message.direction,message.kind,message.text,message.sentAt]);
    if (!inserted.rowCount) return {inserted:false,conversationId:thread.id};

    const phone = thread.phone || message.phone;
    let contactId = thread.contact_id;
    if (contactId == null && phone) {
      const {rows} = await client.query(`
        SELECT id FROM brain.contacts
        WHERE phone ~ '^[+]?[0-9 .() -]+$' AND regexp_replace(phone,'[^0-9]','','g')=ANY($1::text[])
        LIMIT 2`,[phoneAliases(phone)]);
      if (rows.length === 1) contactId = rows[0].id;
    }
    await client.query(`
      UPDATE crm.whatsapp_conversations
      SET phone=$2, contact_id=$3, last_message_at=greatest(last_message_at,$4::timestamptz),
        name=CASE WHEN $5<>'' AND ($4::timestamptz>=last_message_at OR name='') THEN $5 ELSE name END
      WHERE id=$1`,[thread.id,phone,contactId,message.sentAt,message.name]);

    if (contactId == null && message.direction === 'inbound' && !message.historical) {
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
const threadFields = `w.id,w.phone,coalesce(nullif(p.name,''),nullif(w.name,''),nullif(w.phone,''),'Conversa do WhatsApp') AS name,
  coalesce(d.contact,w.contact_id) AS "contactId",coalesce(d.company,p.company) AS "companyId",
  d.id AS "dealId",w.last_message_at AS "lastMessageAt"`;
const previewFields = `left(m.text,240) AS "lastText",m.direction AS "lastDirection"`;
const previewJoin = `LEFT JOIN LATERAL (
  SELECT direction,text FROM crm.whatsapp_messages WHERE conversation_id=w.id ORDER BY sent_at DESC,id DESC LIMIT 1
) m ON true`;

export async function listWhatsAppConversations(query, {limit=30,before=null}={}) {
  limit = positiveInteger(limit,100);
  const [date,id] = timestampCursor(before);
  const {rows} = await query(`
    WITH recent AS (
      SELECT * FROM crm.whatsapp_conversations
      WHERE chat_id NOT LIKE 'group:%'
        AND ($1::timestamptz IS NULL OR (last_message_at,id)<($1::timestamptz,$2::int))
      ORDER BY last_message_at DESC,id DESC LIMIT $3
    )
    SELECT ${threadFields},${previewFields}
    FROM recent w ${links} ${previewJoin}
    ORDER BY w.last_message_at DESC,w.id DESC`,[date,id,limit+1]);
  return pageResult(rows,limit,row=>Buffer.from(JSON.stringify([new Date(row.lastMessageAt).toISOString(),row.id])).toString('base64url'));
}

export async function getWhatsAppConversation(query, id, {limit=50,before=null}={}) {
  id = positiveInteger(id,maxId);
  limit = positiveInteger(limit,100);
  const [date,cursorId] = timestampCursor(before);
  const {rows:[conversation]} = await query(`
    SELECT ${threadFields} FROM crm.whatsapp_conversations w ${links}
    WHERE w.id=$1 AND w.chat_id NOT LIKE 'group:%'`,[id]);
  if (!conversation) return null;
  const {rows} = await query(`
    SELECT id,direction,kind,text,sent_at AS "sentAt"
    FROM crm.whatsapp_messages
    WHERE conversation_id=$1 AND ($2::timestamptz IS NULL OR (sent_at,id)<($2::timestamptz,$3::int))
    ORDER BY sent_at DESC,id DESC LIMIT $4`,[id,date,cursorId,limit+1]);
  return {conversation,...pageResult(rows,limit,row=>Buffer.from(JSON.stringify([new Date(row.sentAt).toISOString(),row.id])).toString('base64url'))};
}

export async function getWhatsAppProfile(query, kind, id) {
  id = positiveInteger(id,maxId);
  if (!['contact','company'].includes(kind)) throw new RangeError('Tipo de ficha do WhatsApp inválido.');
  const match = kind === 'contact' ? 'coalesce(d.contact,w.contact_id)' : 'coalesce(d.company,p.company)';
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
