import {createHash, createHmac, timingSafeEqual} from 'node:crypto';
import {originForAttribution, websiteAttribution} from './lead-origins.mjs';
import {queueWebsiteLeadNotification} from './website-lead-notifications.mjs';

const endpoint = '/api/website-leads';
const siteRef = /^[a-z0-9-]{20,80}$/i;
const digest = value => createHash('sha256').update(value).digest();
const string = (value, max) => typeof value === 'string' ? value.trim().slice(0,max) : '';

class FormLimit extends Error {}
function validSiteSignature(body,time,signature,token){
  if(!/^\d{13}$/.test(time)||Math.abs(Date.now()-Number(time))>300000||!/^[a-f0-9]{64}$/.test(signature))return false;
  const expected=createHmac('sha256',token).update('v1:website-leads:'+time+':'+JSON.stringify(body)).digest();
  return timingSafeEqual(expected,Buffer.from(signature,'hex'));
}

async function registerLead(transaction, lead) {
  return transaction(async client => {
    const query = client.query.bind(client);
    const {rows:[pipeline]} = await query(
      "SELECT id,stages->0->>'key' AS stage FROM crm.commercial_pipelines WHERE is_main");
    if (!pipeline?.stage) throw Error('Funil comercial indisponível.');
    const {rows:[inbox]} = await query(
      "INSERT INTO crm.commercial_inbox(title,source,source_ref,contact_name,email,phone,notes,created_by,attribution) " +
      "VALUES($1,'form',$2,$3,$7,$4,$5,'Formulário do site',$6) ON CONFLICT (source,source_ref) DO NOTHING RETURNING id",
      [lead.title,lead.reference,lead.name,lead.phone,lead.notes,lead.attribution,lead.email]);
    if (!inbox) {
      const {rows:[saved]} = await query(
        "SELECT id,converted_deal_id FROM crm.commercial_inbox WHERE source='form' AND source_ref=$1",[lead.reference]);
      if (!saved?.converted_deal_id) return {id:saved?.id,created:false,review:true};
      return {id:saved.id,dealId:saved.converted_deal_id,created:false};
    }

    await query('SELECT pg_advisory_xact_lock(51482,hashtext(coalesce(brain.phone_key($1),$1)))',[lead.phone]);
    if(lead.fromSite){
      // The phone lock serializes concurrent requests. Duplicate references already
      // returned above. Roll back the current inbox row when the window is full.
      const {rows:excess}=await query(`SELECT 1 FROM crm.commercial_inbox
        WHERE source='form' AND created_at>=now()-interval '10 minutes'
          AND id<>$2 AND brain.phone_key(phone)=brain.phone_key($1)
        LIMIT 1 OFFSET 4`,[lead.phone,inbox.id]);
      if(excess.length)throw new FormLimit();
    }
    const {rows:contacts} = await query(`
      SELECT c.id,c.company,lower(trim(c.name))=lower($2) AS same_name,
        bool_or(i.kind='phone') AS phone_match,bool_or(i.kind='email') AS email_match
      FROM brain.contact_identities i JOIN brain.contacts c ON c.id=i.contact_id
      WHERE (i.kind='phone' AND i.key=brain.phone_key($1)) OR (i.kind='email' AND i.key=lower($3))
      GROUP BY c.id ORDER BY same_name DESC,c.id LIMIT 3`,[lead.phone,lead.name,lead.email]);
    // Keep the submission available for review when shared numbers or contradictory
    // email/phone pairs do not establish one person. Never create a duplicate to resolve it.
    if (contacts.length>1) return {id:inbox.id,created:true,review:true};
    let contact=contacts[0];
    if (!contact) {
      await query('SAVEPOINT website_contact');
      try {
        ({rows:[contact]}=await query(
          'INSERT INTO brain.contacts(name,email,phone) VALUES($1,$2,$3) RETURNING id,company',[lead.name,lead.email,lead.phone]));
        await query('RELEASE SAVEPOINT website_contact');
      } catch(error) {
        if (error.code!=='23505' || error.constraint!=='contact_identity_unique') throw error;
        await query('ROLLBACK TO SAVEPOINT website_contact');
        return {id:inbox.id,created:true,review:true};
      }
    }
    // Public submissions must not overwrite the contact's employer or create
    // companies based on unverified free text. Link only an unambiguous match.
    let company=contact.company;
    if(lead.company){
      const {rows}=await query('SELECT id FROM brain.companies WHERE lower(trim(name))=lower($1) LIMIT 2',[lead.company]);
      company=rows.length===1?rows[0].id:null;
    }
    const {rows:[deal]} = await query(
      'INSERT INTO crm.deals(name,contact,company,stage,amount,notes) VALUES($1,$2,$3,$4,0,$5) RETURNING id',
      [lead.title,contact.id,company,pipeline.stage,lead.notes]);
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
  const legacy=process.env.CRM_WEBSITE_LEAD_TOKEN;
  const token=process.env.APITO_SITE_LEADS_TOKEN;
  const signed=req.headers['x-apito-signature'];
  const time=req.headers['x-apito-time'];
  const fromSite=signed!==undefined || time!==undefined;
  const unauthorized=()=>send(401,{error:'Acesso não autorizado.'});
  if(fromSite){
    if(!token||token.length<32||typeof signed!=='string'||typeof time!=='string')return unauthorized();
  }else if(!legacy||legacy.length<32||!timingSafeEqual(digest(req.headers.authorization||''),digest('Bearer '+legacy))){
    return unauthorized();
  }
  if(req.headers['content-type']?.split(';')[0].trim().toLowerCase()!=='application/json')return send(415,{error:'Formato inválido.'});
  const body = await readJson(req,res,24000);
  if(body===undefined)return true;
  if(fromSite&&!validSiteSignature(body,time,signed,token))return unauthorized();

  const reference = string(body?.reference,81);
  const name = string(body?.name,160);
  const address=string(body?.email,255);
  const email=address.length<=254 && /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(address) ? address : '';
  const rawPhone = string(body?.phone,32).replace(/\D/g,'');
  const phone = rawPhone.length === 10 || rawPhone.length === 11 ? '55'+rawPhone : rawPhone;
  if (!siteRef.test(reference) || !name || !/^[1-9]\d{7,14}$/.test(phone)) {
    return send(400,{error:'Confira nome, telefone e referência do formulário.'});
  }
  const service = string(body?.service,140);
  const attendees = string(body?.attendees,80);
  const attendance = string(body?.attendance,140);
  const company=string(body?.company,160);
  const date=string(body?.eventDate,10);
  const message=string(body?.message,2400);
  const form=['whatsapp','popup','contato'].includes(body?.form)?body.form:'';
  const attribution=websiteAttribution(body?.attribution);
  for(const field of ['utm_id','campaign_id']){
    const id=string(body?.attribution?.[field],80);
    if(/^[a-z0-9_-]+$/i.test(id))attribution[field]=id;
  }
  const landing=string(body?.landing,400);
  if(/^\/(?!\/)[a-z0-9%/_-]*$/i.test(landing))attribution.landing=landing;
  if(form)attribution.form=form;
  const notes = ['Origem: formulário de contato do site'+(form?' ('+form+')':''),
    company && 'Empresa: '+company, service && 'Serviço: '+service, attendees && 'Pessoas: '+attendees,
    attendance && (form?'Cidade: ':'Atendimento: ')+attendance,
    date && 'Data do evento: '+date.split('-').reverse().join('/'), message && 'Mensagem: '+message
  ].filter(Boolean).join('\n');
  if(notes.length>3000)return send(400,{error:'Dados do evento muito longos.'});
  let result;
  try{
    result = await registerLead(transaction,{
    fromSite,
    reference:'site:'+reference.toLowerCase(), name, phone, email, notes,
    title:service ? (name+' · '+service).slice(0,200) : name, service, attendees, attendance,
    company, attribution
    });
  }catch(error){
    if(!(error instanceof FormLimit))throw error;
    res.setHeader('Retry-After','600');
    return send(429,{error:'Limite de solicitações atingido.'});
  }
  return send(result.created ? 201 : 200,result);
}
