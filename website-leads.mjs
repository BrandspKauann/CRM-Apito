import {createHash, timingSafeEqual} from 'node:crypto';
import {originForAttribution, websiteAttribution} from './lead-origins.mjs';
import {queueWebsiteLeadNotification} from './website-lead-notifications.mjs';

const endpoint = '/api/website-leads';
const siteRef = /^[a-z0-9-]{20,80}$/i;
const digest = value => createHash('sha256').update(value).digest();
const string = (value, max) => typeof value === 'string' ? value.trim().slice(0,max) : '';

async function registerLead(transaction, lead) {
  return transaction(async client => {
    const query = client.query.bind(client);
    const {rows:[pipeline]} = await query(
      "SELECT id,stages->0->>'key' AS stage FROM crm.commercial_pipelines WHERE is_main");
    if (!pipeline?.stage) throw Error('Funil comercial indisponível.');
    const {rows:[inbox]} = await query(
      "INSERT INTO crm.commercial_inbox(title,source,source_ref,contact_name,phone,notes,created_by,attribution) " +
      "VALUES($1,'form',$2,$3,$4,$5,'Formulário do site',$6) ON CONFLICT (source,source_ref) DO NOTHING RETURNING id",
      [lead.title,lead.reference,lead.name,lead.phone,lead.notes,lead.attribution]);
    if (!inbox) {
      const {rows:[saved]} = await query(
        "SELECT id,converted_deal_id FROM crm.commercial_inbox WHERE source='form' AND source_ref=$1",[lead.reference]);
      if (!saved?.converted_deal_id) throw Error('Já existe uma entrada com essa referência.');
      return {id:saved.id,dealId:saved.converted_deal_id,created:false};
    }

    await query('SELECT pg_advisory_xact_lock(51482,hashtext($1))',[lead.phone]);
    const {rows:contacts} = await query(
      "SELECT id,company,lower(trim(name))=lower($2) AS same_name FROM brain.contacts " +
      "WHERE regexp_replace(phone,'[^0-9]','','g')=ANY($1::text[]) ORDER BY same_name DESC,id LIMIT 2",
      [lead.phone.startsWith('55') ? [lead.phone,lead.phone.slice(2)] : [lead.phone],lead.name]);
    const existing = contacts.length === 1 || contacts[0]?.same_name ? contacts[0] : null;
    const {rows:[contact]} = existing ? {rows:[existing]} : await query(
      "INSERT INTO brain.contacts(name,email,phone) VALUES($1,'',$2) RETURNING id,company",[lead.name,lead.phone]);
    const {rows:[deal]} = await query(
      'INSERT INTO crm.deals(name,contact,company,stage,amount,notes) VALUES($1,$2,$3,$4,0,$5) RETURNING id',
      [lead.title,contact.id,contact.company,pipeline.stage,lead.notes]);
    await query('INSERT INTO crm.commercial_deal_pipelines(deal_id,pipeline_id) VALUES($1,$2)',[deal.id,pipeline.id]);
    await query("UPDATE crm.commercial_inbox SET status='converted',converted_deal_id=$1 WHERE id=$2",[deal.id,inbox.id]);
    if (process.env.CRM_LEAD_WHATSAPP_ENABLED === 'true') {
      await queueWebsiteLeadNotification(query, {
        id:inbox.id, dealId:deal.id, name:lead.name, phone:lead.phone, service:lead.service,
        attendees:lead.attendees, attendance:lead.attendance, attribution:lead.attribution,
        origin:originForAttribution(lead.attribution),
      });
    }
    return {id:inbox.id,dealId:deal.id,stage:pipeline.stage,created:true};
  });
}

export async function handleWebsiteLeads(req,res,{transaction,readJson,json}) {
  if (req.url.split('?',1)[0] !== endpoint) return false;
  const send = (code, body) => {json(res,code,body); return true;};
  if (req.method !== 'POST') return send(405,{error:'Método inválido.'});
  const secret = process.env.CRM_WEBSITE_LEAD_TOKEN;
  if (!secret || secret.length < 32) return send(503,{error:'Integração do formulário indisponível.'});
  const auth = req.headers.authorization ?? '';
  if (!timingSafeEqual(digest(auth),digest('Bearer '+secret))) return send(401,{error:'Acesso não autorizado.'});
  if (!req.headers['content-type']?.startsWith('application/json')) return send(415,{error:'Formato inválido.'});
  const body = await readJson(req,res);
  if (body === undefined) return true;

  const reference = string(body?.reference,81);
  const name = string(body?.name,160);
  const rawPhone = string(body?.phone,32).replace(/\D/g,'');
  const phone = rawPhone.length === 10 || rawPhone.length === 11 ? '55'+rawPhone : rawPhone;
  if (!siteRef.test(reference) || !name || !/^[1-9]\d{7,14}$/.test(phone)) {
    return send(400,{error:'Confira nome, telefone e referência do formulário.'});
  }
  const service = string(body?.service,140);
  const attendees = string(body?.attendees,80);
  const attendance = string(body?.attendance,140);
  const notes = ['Origem: formulário de contato do site',
    service && 'Serviço: '+service, attendees && 'Pessoas: '+attendees, attendance && 'Atendimento: '+attendance
  ].filter(Boolean).join('\n');
  const result = await registerLead(transaction,{
    reference:'site:'+reference.toLowerCase(), name, phone, notes,
    title:service ? (name+' · '+service).slice(0,200) : name, service, attendees, attendance,
    attribution:websiteAttribution(body?.attribution)
  });
  return send(result.created ? 201 : 200,result);
}
