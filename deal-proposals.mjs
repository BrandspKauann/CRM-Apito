import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {buildProduction,modelForProduct,loadProductionModels} from './production-models.mjs';
import {calculateProduction} from './public/production-pricing.js';
import {catalogDescription} from './catalog-description.mjs';
import {openProposalSmtp} from './automation-smtp.mjs';
import {openWhatsAppConversation,queueWhatsAppText} from './whatsapp-outbox.mjs';
import {proposalPdf,formatDay} from './event-proposal-pdf.mjs';
import {classifyEvent,validCompany} from './deploy/apitinho/event-types.mjs';
import {PDFDocument,PDFName} from 'pdf-lib';

const publicBase='https://crm-apito.vercel.app/api/public/deal-proposals/';
const hash=value=>createHash('sha256').update(value).digest('hex');
const today="(now() AT TIME ZONE 'America/Sao_Paulo')::date";
const problem=(status,message)=>{throw Object.assign(new Error(message),{expected:true,status});};
const get=async(q,sql,args=[])=> (await q(sql,args)).rows[0];
const closed=['Ganho','Perdido','Clientes','Finalizado sem desfecho','Orçamento aprovado'];
function id(value){
  if(!/^[1-9]\d{0,9}$/.test(String(value))||Number(value)>2147483647) problem(400,'Identificador inválido.');
  return Number(value);
}
function key(value){
  if(typeof value!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value))problem(400,'Identificação da ação inválida.');
  return value;
}
function text(value,limit,required=false){
  if(value==null)value='';
  if(typeof value!=='string'||value.length>limit||value.includes('\0')||(required&&!value.trim()))problem(400,'Revise os campos obrigatórios e o tamanho dos textos.');
  return value.trim();
}
function decimal(value,min,max,places){
  if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max||Number(value.toFixed(places))!==value)
    problem(400,'Confira os valores, quantidades e percentuais.');
  return value;
}
function day(value){
  if(!/^(20\d\d)-\d\d-\d\d$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)
    problem(400,'Data inválida.');
  return value;
}
function time(value){
  if(!value)return '';
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))problem(400,'Informe data e horário válidos.');
  day(value.slice(0,10));return value;
}
function dateLabel(value){return value?formatDay(value)+' às '+value.slice(11):'';}
export function commercialSnapshot(body,catalog){
  if(!Array.isArray(body.items)||!body.items.length||body.items.length>40)problem(400,'Inclua de 1 a 40 itens na proposta.');
  const items=body.items.map(item=>{
    const catalogId=item?.catalogId==null?null:id(item.catalogId);
    if(catalogId&&!catalog.some(c=>c.id===catalogId))problem(409,'Produto não encontrado. Atualize o catálogo.');
    const quantity=decimal(item?.quantity,.001,99999,3),unitPrice=decimal(item?.unitPrice,0,99999999,2);
    const cents=Math.round(quantity*1000)*Math.round(unitPrice*100);
    if(!Number.isSafeInteger(cents))problem(400,'O valor do item excedeu o limite.');
    return {catalogId,name:text(item.name,180,true),description:text(item.description,3200),quantity,unitPrice,total:Math.round(cents/1000)/100};
  });
  const subtotal=items.reduce((sum,item)=>sum+Math.round(item.total*100),0);
  const adjustment=decimal(body.adjustment??0,-100,100,2);
  const total=(subtotal+Math.round(subtotal*Math.round(adjustment*100)/10000))/100;
  if(total<=0||total>9999999999)problem(400,'Informe um valor de venda positivo dentro do limite.');
  const startsAt=time(body.startsAt),endsAt=time(body.endsAt);
  if(!startsAt||!endsAt||endsAt<=startsAt)problem(400,'Informe o início e o término do evento em ordem cronológica.');
  const title=text(body.title,160,true),company=text(body.company,180),venue=text(body.venue,300);
  const occasion=body.occasion??(classifyEvent(title).tipoEvento==='Casamento'?'wedding':'other');
  if(!['wedding','other'].includes(occasion))problem(400,'Confira o tipo de evento.');
  if(occasion!=='wedding'&&!validCompany(company))problem(400,'Informe o nome da empresa. Apenas casamentos dispensam esse campo.');
  if(!venue)problem(400,'Informe o local do evento.');
  if(body.guests==null)problem(400,'Informe o número de convidados.');
  if(!['standard','direct'].includes(body.priceTable))problem(400,'Selecione a tabela de preços.');
  return {contactId:id(body.contactId),client:text(body.client,180,true),company,occasion,
    email:text(body.email,254),phone:text(body.phone,40),title,venue,
    startsAt,endsAt,date:startsAt?dateLabel(startsAt)+' até '+dateLabel(endsAt)+' (Brasília)':'',
    guests:decimal(body.guests,1,10000000,0),scope:text(body.scope,3200),conditions:text(body.conditions,1500),
    validUntil:day(text(body.validUntil,10,true)),priceTable:body.priceTable,items,adjustment,subtotal:subtotal/100,total};
}

const contactSql=`SELECT c.id,c.name,c.email,c.phone,co.name AS company FROM brain.contacts c
  LEFT JOIN brain.companies co ON co.id=c.company WHERE c.merged_into IS NULL AND `;
const dealSql=`SELECT d.id,d.name,d.amount,d.stage,d.contact,co.name AS company,d.company AS "companyId",
  l.event_id AS "eventId" FROM crm.deals d LEFT JOIN brain.companies co ON co.id=d.company
  LEFT JOIN crm.deal_event_links l ON l.deal_id=d.id WHERE NOT EXISTS(SELECT FROM crm.deal_archives ar WHERE ar.deal_id=d.id) AND `;
const catalogSql='SELECT id,name,description,category,unit,price,cost,source_id FROM crm.operation_catalog ORDER BY lower(name),id';
const channelSql=`SELECT (EXISTS(SELECT FROM crm.proposal_mail_settings WHERE id=1) OR EXISTS(SELECT FROM crm.automation_smtp_settings WHERE id=1)) AS email,
  EXISTS(SELECT FROM crm.whatsapp_connection WHERE id=1 AND state='connected' AND connected_account_id IS NOT NULL
         AND updated_at>=now()-interval '90 seconds')
  AND NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='crm.whatsapp_outbox'::regclass
      AND tgname IN ('hold_commercial_enqueue','hold_commercial_dispatch') AND tgenabled<>'D') AS whatsapp`;
const historySql=`SELECT p.id,p.version,p.code,p.snapshot,p.created_at AS "createdAt",p.sent_at AS "sentAt",
  p.valid_until::text AS "validUntil",p.decision,p.decided_at AS "decidedAt",
  l.event_id AS "eventId",
  coalesce((SELECT jsonb_agg(jsonb_build_object('channel',d.channel,'destination',d.destination,
    'status',CASE WHEN d.status='processing' AND d.created_at<now()-interval '5 minutes' THEN 'unknown' ELSE d.status END)
    ORDER BY d.created_at DESC) FROM crm.deal_proposal_deliveries d WHERE d.proposal_id=p.id),'[]') AS deliveries
  FROM crm.deal_proposals p LEFT JOIN crm.deal_event_links l ON l.proposal_id=p.id WHERE p.deal_id=$1 ORDER BY p.version DESC`;

function referencePrice(sourceId,source,models){
  const model=modelForProduct(sourceId,source,models);
  return model&&!model.review?calculateProduction(model).planned.fullPrice:null;
}
async function context(q,params){
  const dealId=params.has('dealId')?id(params.get('dealId')):null;
  let deal=dealId?await get(q,dealSql+'d.id=$1',[dealId]):null;
  if(dealId&&!deal)problem(404,'Oportunidade não encontrada.');
  const contactId=dealId?deal.contact:id(params.get('contactId'));
  const deals=contactId?(await q(dealSql+'d.contact=$1 ORDER BY d.id DESC',[contactId])).rows:[];
  deal??=deals.find(row=>!closed.includes(row.stage)&&!row.eventId)??null;
  const contacts=(await q(contactSql+'(c.id=$1 OR c.company=$2) ORDER BY (c.id=$1) DESC,c.name LIMIT 50',[contactId,deal?.companyId??null])).rows;
  const contact=contacts.find(c=>c.id===contactId)??null;
  if(!dealId&&!contact)problem(404,'Contato não encontrado.');
  const [products,entries,channels,models]=await Promise.all([q(catalogSql),deal?q(historySql,[deal.id]):{rows:[]},get(q,channelSql),loadProductionModels(q)]);
  const catalog=products.rows.map(({id,name,description,category,unit,price,source_id})=>({
    id,name,description:catalogDescription(description),category,unit,price:Number(price),
    prices:{standard:referencePrice(source_id,'upper',models),direct:referencePrice(source_id,'direct',models)}
  }));
  return {contact,contacts,deal,deals,catalog,history:entries.rows,channels,eventId:deal?.eventId??null};
}

async function review(q,body,actor){
  const requestId=key(body.requestId);
  await q('SELECT pg_advisory_xact_lock(hashtext($1))',[requestId]);
  const old=await get(q,'SELECT id,code,version,deal_id AS "dealId",snapshot FROM crm.deal_proposals WHERE request_id=$1 AND created_by=$2',[requestId,actor]);
  if(old)return {id:old.id,code:old.code,version:old.version,dealId:old.dealId,total:old.snapshot.total};
  const catalog=(await q(catalogSql)).rows;
  const doc=commercialSnapshot(body,catalog);
  const {date}=await get(q,'SELECT '+today+'::text AS date');
  if(doc.validUntil<date)problem(400,'A validade não pode estar no passado.');
  const contact=await get(q,'SELECT id,company FROM brain.contacts WHERE id=$1 AND merged_into IS NULL',[doc.contactId]);
  if(!contact)problem(404,'Selecione um contato válido.');
  let dealId;
  if(body.dealId!=null){
    dealId=id(body.dealId);
    const d=await get(q,'SELECT contact,stage FROM crm.deals WHERE id=$1 AND NOT EXISTS(SELECT FROM crm.deal_archives WHERE deal_id=$1) FOR UPDATE',[dealId]);
    if(!d)problem(404,'Oportunidade não encontrada.');
    if(closed.includes(d.stage)||await get(q,'SELECT 1 FROM crm.deal_event_links WHERE deal_id=$1',[dealId]))problem(409,'Negócio encerrado. Crie uma nova oportunidade.');
    if(!d.contact)await q('UPDATE crm.deals SET contact=$1 WHERE id=$2',[contact.id,dealId]);
  }else{
    const created=await get(q,`INSERT INTO crm.deals(name,contact,company,amount,stage,notes)
      VALUES($1,$2,$3,$4,'Em contato','') RETURNING id`,[doc.title,contact.id,contact.company,doc.total]);
    dealId=created.id;
    await q('INSERT INTO crm.commercial_deal_pipelines(deal_id,pipeline_id) SELECT $1,id FROM crm.commercial_pipelines WHERE is_main ON CONFLICT DO NOTHING',[dealId]);
  }
  const {version}=await get(q,'SELECT coalesce(max(version),0)+1 AS version FROM crm.deal_proposals WHERE deal_id=$1',[dealId]);
  const code='AP-'+date.replaceAll('-','')+'-'+String(dealId).padStart(5,'0')+'-V'+version;
  Object.assign(doc,{dealId,code,issuedOn:date});
  const production=buildProduction(doc,catalog,await loadProductionModels(q));
  const token=randomBytes(32).toString('hex');
  const file=await proposalPdf(doc,publicBase+token);
  const saved=await get(q,`INSERT INTO crm.deal_proposals(deal_id,contact_id,version,code,request_id,created_by,valid_until,snapshot,production,document,token_hash)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [dealId,contact.id,version,code,requestId,actor,doc.validUntil,doc,production,file,hash(token)]);
  return {id:saved.id,code,version,dealId,total:doc.total};
}

async function send(deps,proposalId,body,manual,actor){
  const channel=manual?'manual':body.channel;
  if(body.confirmed!==true||!['email','whatsapp','manual'].includes(channel)||(!manual&&channel==='manual'))problem(400,'Confirme o canal e o envio da proposta.');
  const requestId=manual?randomUUID():key(body.requestId);
  const message=text(body.message,2000)||'Olá! Segue a proposta da Apito de Mestre. Você pode responder pelo botão no PDF.';
  const prepared=await deps.transaction(async client=>{
    const q=client.query.bind(client);
    const d=await get(q,'SELECT id,stage FROM crm.deals d WHERE id=(SELECT deal_id FROM crm.deal_proposals WHERE id=$1) AND NOT EXISTS(SELECT FROM crm.deal_archives ar WHERE ar.deal_id=d.id) FOR UPDATE',[proposalId]);
    if(!d)problem(404,'Proposta não encontrada.');
    const previous=await get(q,`SELECT status FROM crm.deal_proposal_deliveries WHERE proposal_id=$1 AND channel=$2
      AND (status<>'failed' OR request_id=$3) ORDER BY created_at DESC LIMIT 1`,[proposalId,channel,requestId]);
    if(previous)return {status:previous.status==='processing'?'unknown':previous.status,detail:'Este envio já foi registrado. Confira o histórico.'};
    const p=await get(q,`SELECT *,valid_until<${today} AS expired FROM crm.deal_proposals WHERE deal_id=$1 ORDER BY version DESC LIMIT 1 FOR UPDATE`,[d.id]);
    if(p.id!==proposalId||p.decision||p.expired||closed.includes(d.stage)||await get(q,'SELECT 1 FROM crm.deal_event_links WHERE deal_id=$1',[d.id]))
      problem(409,'Confira a versão mais recente, a validade e a situação do negócio.');
    if(!manual&&!(await get(q,channelSql))[channel])problem(409,'Canal indisponível. Nenhum envio foi agendado.');
    const destination=manual?p.snapshot.client:p.snapshot[channel==='email'?'email':'phone'];
    if(channel==='email'&&!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(destination))problem(400,'Confira o e-mail da proposta.');
    if(channel==='whatsapp'&&!/^\+?[\d() -]+$/.test(destination))problem(400,'Confira o WhatsApp da proposta.');
    await q(`INSERT INTO crm.deal_proposal_deliveries(request_id,proposal_id,channel,destination,author,status)
      VALUES($1,$2,$3,$4,$5,$6)`,[requestId,proposalId,channel,destination,actor,manual?'sent':'processing']);
    if(manual)return {status:'sent',detail:'Encaminhamento manual registrado.'};
    const pdf=Buffer.from(p.document);
    if(channel==='whatsapp'){
      let phone=destination.replace(/\D/g,'');
      if(!destination.startsWith('+')&&[10,11].includes(phone.length))phone='55'+phone;
      if(!/^\d{10,15}$/.test(phone))problem(400,'Confira o número e o DDD.');
      const nested=fn=>fn(client);
      const thread=await openWhatsAppConversation(nested,{phone});
      const queued=await queueWhatsAppText(nested,thread.id,{text:message,requestId,author:actor,
        attachment:{name:p.code+'.pdf',mimeType:'application/pdf',data:pdf.toString('base64')}});
      await q("UPDATE crm.deal_proposal_deliveries SET status='queued',outbox_id=$2 WHERE request_id=$1",[requestId,queued.id]);
      return {status:'queued',detail:'Aguardando confirmação do WhatsApp.'};
    }
    return {pdf,destination,code:p.code};
  });
  if(prepared.status)return prepared;
  let sender,started=false,status='failed';
  try{
    sender=await openProposalSmtp(deps.query);
    if(sender){
      started=true;
      const result=await sender.transport.sendMail({from:sender.username,to:prepared.destination,subject:'Apito de Mestre | Proposta '+prepared.code,
        text:message,attachments:[{content:prepared.pdf,filename:prepared.code+'.pdf',contentType:'application/pdf'}]});
      if(result.accepted?.length)status='sent';
    }
  }catch(error){if(started&&!error.responseCode)status='unknown';}
  finally{sender?.transport.close();}
  await deps.query('UPDATE crm.deal_proposal_deliveries SET status=$2 WHERE request_id=$1',[requestId,status]);
  return {status,detail:status==='unknown'?'Sem confirmação. Confira a caixa de enviados antes de tentar de novo.':status==='failed'?'Envio recusado. Confira o SMTP e o destinatário.':'E-mail aceito para envio.'};
}

// O segredo só existe no PDF privado. Listagens e links inválidos não o expõem.
async function responseLink(p){
  const doc=await PDFDocument.load(p.document);
  const link=doc.getPages().at(-1).node.Annots()?.lookup(0)?.lookup(PDFName.of('A'))?.lookup(PDFName.of('URI'))?.decodeText();
  if(!link?.startsWith(publicBase)||hash(link.slice(publicBase.length))!==p.token_hash)problem(409,'Consulte o PDF da proposta.');
  return link;
}
export async function handleDealProposals(req,res,deps){
  const {query,transaction,readJson,json,authenticatedUsername,sameOrigin}=deps;
  const {pathname,searchParams}=new URL(req.url,'https://crm.invalid');
  if(!pathname.startsWith('/api/deal-proposals/'))return false;
  try{
    const action=pathname.slice('/api/deal-proposals/'.length);
    const match=/^(\d+)\/(pdf|link|manual|send)$/.exec(action);
    let result;
    if(req.method==='GET'&&action==='context')result=await context(query,searchParams);
    else if(req.method==='GET'&&action==='status'){
      result=(await query(`SELECT d.id,d.stage,d.amount,d.next_action,p.code,p.decision,
        p.valid_until<${today} AS expired,l.event_id AS "eventId" FROM crm.deals d
        LEFT JOIN crm.deal_event_links l ON l.deal_id=d.id
        LEFT JOIN LATERAL (SELECT code,decision,valid_until FROM crm.deal_proposals
          WHERE deal_id=d.id AND (sent_at IS NOT NULL OR decision='approved')
          ORDER BY (decision IS NOT DISTINCT FROM 'approved') DESC,version DESC LIMIT 1) p ON true
        WHERE (l.event_id IS NOT NULL OR p.code IS NOT NULL)
        AND NOT EXISTS(SELECT FROM crm.deal_archives ar WHERE ar.deal_id=d.id)`)).rows;
    }
    else if(req.method==='GET'&&action==='contacts'){
      const term=(searchParams.get('q')||'').trim().slice(0,100);
      result=term?(await query(contactSql+"position(lower($1) in lower(concat_ws(' ',c.name,c.email,c.phone,co.name)))>0 ORDER BY c.name,c.id LIMIT 25",[term])).rows:[];
    }else if(req.method==='GET'&&match&&['pdf','link'].includes(match[2])){
      const p=await get(query,'SELECT code,document,token_hash,sent_at FROM crm.deal_proposals WHERE id=$1',[id(match[1])]);
      if(!p)problem(404,'Proposta não encontrada.');
      if(match[2]==='pdf'){
        res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'inline; filename="'+p.code+'.pdf"','Cache-Control':'private, no-store'}).end(Buffer.from(p.document));
        return true;
      }
      if(!p.sent_at)problem(409,'Registre o envio antes de copiar o link.');
      result={url:await responseLink(p)};
    }else if(req.method==='POST'&&(action==='review'||['manual','send'].includes(match?.[2]))){
      if(!sameOrigin(req)||!req.headers['content-type']?.startsWith('application/json'))problem(403,'Origem inválida.');
      const body=await readJson(req,res,500000);
      if(res.writableEnded)return true;
      if(!body||typeof body!=='object')problem(400,'Dados inválidos.');
      const actor=authenticatedUsername(req);
      result=action==='review'?await transaction(client=>review(client.query.bind(client),body,actor)):
        await send(deps,id(match[1]),body,match[2]==='manual',actor);
    }else problem(404,'Ação indisponível.');
    json(res,200,result);
  }catch(error){
    if(!error.expected)throw error;
    json(res,error.status,{error:error.message});
  }
  return true;
}
