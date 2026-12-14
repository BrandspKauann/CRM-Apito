import {getWhatsAppConversation, phoneAliases} from './whatsapp-store.mjs';
import {WhatsAppOutboxError} from './whatsapp-outbox.mjs';

const validId = value => Number.isInteger(value) && value > 0 && value <= 2147483647;
const text = (value, max) => typeof value === 'string' ? value.trim().replace(/\u0000/g,'').slice(0,max) : '';
const normalize = value => value.normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase().replace(/\s+/g,' ');

export async function searchWhatsAppLinks(query, conversationId, {kind, q}) {
  if (!['contact','company'].includes(kind)) throw new RangeError('Escolha contato ou empresa.');
  const {rows:[thread]} = await query(`SELECT phone FROM crm.whatsapp_conversations
    WHERE id=$1 AND chat_id NOT LIKE 'group:%'`,[conversationId]);
  if (!thread) return null;
  const search = text(q,100);
  if (kind === 'company') {
    if (!search) return {items:[]};
    const {rows:items} = await query(`
      SELECT id,name,city FROM brain.companies
      WHERE strpos(lower(name),lower($1))>0 OR strpos(lower(city),lower($1))>0
      ORDER BY lower(name)=lower($1) DESC,lower(name),id LIMIT 15`,[search]);
    return {items};
  }

  const digits = /^[+\d ().-]+$/.test(search) ? search.replace(/\D/g,'') : '';
  const aliases = thread.phone ? phoneAliases(thread.phone) : [];
  const suggestByPhone = !search || aliases.includes(digits);
  const {rows:items} = await query(`
    SELECT p.id,p.name,p.email,p.phone,p.company AS "companyId",b.name AS "companyName"
    FROM brain.contacts p LEFT JOIN brain.companies b ON b.id=p.company
    WHERE p.merged_into IS NULL AND (($1<>'' AND strpos(lower(p.name),lower($1))>0)
      OR ($1<>'' AND EXISTS(SELECT FROM brain.contact_identities x WHERE x.contact_id=p.id AND x.kind='email' AND strpos(x.key,lower($1))>0))
      OR ($2<>'' AND EXISTS(SELECT FROM brain.contact_identities x WHERE x.contact_id=p.id AND x.kind='phone' AND strpos(x.key,$2)>0))
      OR ($3<>'' AND EXISTS(SELECT FROM brain.contact_identities x WHERE x.contact_id=p.id AND x.kind='phone' AND x.key=brain.phone_key($3))))
    ORDER BY (EXISTS(SELECT FROM brain.contact_identities x WHERE x.contact_id=p.id AND x.kind='phone' AND x.key=brain.phone_key($3))) DESC,
      lower(p.name)=lower($1) DESC,lower(p.name),p.id LIMIT 15`,[search,digits,suggestByPhone ? thread.phone : '']);
  return {items};
}

function parseLinks(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RangeError('Informe o vínculo.');
  const {contactId,companyId,createContact,createCompany} = body;
  for (const [id, create] of [[contactId,createContact],[companyId,createCompany]]) {
    if (id !== undefined && id !== null && !validId(id)) throw new RangeError('Selecione um cadastro válido.');
    if (create !== undefined && (!create || typeof create !== 'object' || Array.isArray(create) || id !== undefined)) {
      throw new RangeError('Escolha criar ou vincular um cadastro.');
    }
  }
  if ([contactId,companyId,createContact,createCompany].every(value => value === undefined)) {
    throw new RangeError('Selecione um contato ou uma empresa.');
  }
  const contactName = text(createContact?.name,200);
  const email = text(createContact?.email,254).toLowerCase();
  const companyName = text(createCompany?.name,200);
  if ((createContact && !contactName) || (createCompany && !companyName)) throw new RangeError('Informe o nome do cadastro.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RangeError('Informe um e-mail válido.');
  return {contactId,companyId,
    contact:createContact && {name:contactName,email},
    company:createCompany && {name:companyName,city:text(createCompany.city,120)}};
}

async function companyRecord(query, id, create) {
  if (create) {
    await query('SELECT pg_advisory_xact_lock(91373,hashtext($1))',[normalize(create.name)]);
    const {rows:[existing]} = await query(`
      SELECT id FROM brain.companies
      WHERE lower(btrim(name))=lower($1) AND lower(btrim(city))=lower($2)
      ORDER BY id LIMIT 1`,[create.name,create.city]);
    if (existing) return existing.id;
    const {rows:[added]} = await query('INSERT INTO brain.companies(name,city) VALUES($1,$2) RETURNING id',[create.name,create.city]);
    return added.id;
  }
  if (id == null) return id;
  const {rowCount} = await query('SELECT id FROM brain.companies WHERE id=$1',[id]);
  if (!rowCount) throw new WhatsAppOutboxError(404,'Empresa não encontrada.');
  return id;
}

async function contactRecord(query, {id,create,linked,company,phone}) {
  if (create) {
    await query('SELECT pg_advisory_xact_lock(91372,$1::integer)',[company || 0]);
    const {rows:identities} = await query(`SELECT DISTINCT contact_id AS id FROM brain.contact_identities
      WHERE (kind='email' AND $1<>'' AND key=lower(btrim($1))) OR (kind='phone' AND $2<>'' AND key=brain.phone_key($2)) LIMIT 2`,[create.email,phone]);
    if (identities.length && !(identities.length===1 && identities[0].id===linked))
      throw new WhatsAppOutboxError(409,'Este telefone ou e-mail já pertence a outro contato.');
    const {rows} = await query('SELECT id,name,email,phone FROM brain.contacts WHERE merged_into IS NULL AND company IS NOT DISTINCT FROM $1::integer',[company]);
    const aliases = phone ? phoneAliases(phone) : [];
    const duplicate = rows.find(row => normalize(row.name)===normalize(create.name)
      || (create.email && row.email.trim().toLowerCase()===create.email));
    if (duplicate && duplicate.id === linked && normalize(duplicate.name)===normalize(create.name)
        && duplicate.email.trim().toLowerCase()===create.email
        && (aliases.length ? aliases.includes(duplicate.phone.replace(/\D/g,'')) : !duplicate.phone)) return duplicate.id;
    if (duplicate) throw new WhatsAppOutboxError(409,'Já existe um contato com esse nome ou e-mail. Procure pelo cadastro existente.');
    const {rows:[added]} = await query(`
      INSERT INTO brain.contacts(name,email,phone,company) VALUES($1,$2,$3,$4) RETURNING id`,
    [create.name,create.email,phone,company]);
    return added.id;
  }
  if (id == null) return id;
  const {rowCount} = await query('SELECT id FROM brain.contacts WHERE merged_into IS NULL AND id=$1',[id]);
  if (!rowCount) throw new WhatsAppOutboxError(404,'Contato não encontrado.');
  return id;
}

export async function saveWhatsAppLinks(transaction, conversationId, body) {
  const change = parseLinks(body);
  return transaction(async client => {
    const query = client.query.bind(client);
    const {rows:[thread]} = await query(`
      SELECT w.phone,w.contact_id,w.company_id,i.converted_deal_id
      FROM crm.whatsapp_conversations w
      LEFT JOIN crm.commercial_inbox i ON i.source='whatsapp' AND i.source_ref=w.id::text
      WHERE w.id=$1 AND w.chat_id NOT LIKE 'group:%' FOR UPDATE OF w`,[conversationId]);
    if (!thread) return null;
    const {rows:[deal]} = thread.converted_deal_id ? await query(
      'SELECT id,contact,company FROM crm.deals WHERE id=$1 FOR UPDATE',[thread.converted_deal_id]) : {rows:[]};
    const linked = deal?.contact ?? thread.contact_id;
    const currentCompany = deal?.company ?? thread.company_id;
    const changesContact = change.contactId !== undefined || Boolean(change.contact);
    const changesCompany = change.companyId !== undefined || Boolean(change.company);
    const company = changesCompany ? await companyRecord(query,change.companyId,change.company) : currentCompany;
    const contact = changesContact ? await contactRecord(query,{
      id:change.contactId, create:change.contact, linked, company, phone:thread.phone
    }) : linked;
    if (deal && contact == null && company == null) {
      throw new WhatsAppOutboxError(409,'Mantenha um contato ou uma empresa vinculada à oportunidade.');
    }
    await query(`UPDATE crm.whatsapp_conversations
      SET contact_id=$2,company_id=$3,contact_manually_linked=contact_manually_linked OR $4 WHERE id=$1`,
    [conversationId,contact,company,changesContact]);
    if (deal && (contact !== deal.contact || company !== deal.company)) {
      await query('UPDATE crm.deals SET contact=$2,company=$3 WHERE id=$1',[deal.id,contact,company]);
    }
    const result = await getWhatsAppConversation(query,conversationId,{limit:1});
    return {conversation:result.conversation};
  });
}
