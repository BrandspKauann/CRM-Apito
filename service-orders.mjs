import {createHash} from 'node:crypto';
import {eventReadSql, OperationsError, quotedProposalSql} from './operations.mjs';
import {calculateProduction,categoryLabels,rateLabels,termLabels} from './public/production-pricing.js';
import {serviceOrderPdf} from './service-order-pdf.mjs';
import {loadProductionModels} from './production-models.mjs';
import {confirmedFees,withEventCosts,syncProductionForecast,seedForEvent} from './event-costs.mjs';

// A escolha manual também exige que as quantidades marcadas sejam revisadas.
const modelForEditor=({id,name,source,rates,lines,warnings,review})=>({
  id,name,source,rates,warnings,review,
  lines:lines.map(line=>review && line.quantity===0?{...line,quantity:null}:line)
});

const code=id=>'OS-'+String(id).padStart(6,'0');
const fail=(status,message)=>{throw new OperationsError(status,message);};
const conflict='A produção foi alterada. Reabra a ficha para conferir a versão atual antes de salvar.';
const isObject=value=>value && typeof value==='object' && !Array.isArray(value);

function text(value,max,label,required=false) {
  if(value==null && !required)return '';
  if(typeof value!=='string' || value.length>max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) || (required && !value.trim())) {
    fail(400,'Confira o campo '+label+'.');
  }
  return value.trim();
}
function number(value,label,{scale=2,min=0,max=999999999999.99}={}) {
  if(value==null || value==='')return null;
  if(!['number','string'].includes(typeof value) || !/^-?\d+(?:\.\d+)?$/.test(String(value)) ||
    (String(value).split('.')[1]?.length||0)>scale || Number(value)<min || Number(value)>max)fail(400,'Confira '+label+'.');
  return Number(value);
}

export function normalizeProduction(input,source,models=[]) {
  if(!isObject(input) || !Array.isArray(input.lines) || input.lines.length>700)fail(400,'Confira os itens da produção. O limite é de 700 itens.');
  if(typeof input.term!=='string'||!Object.hasOwn(termLabels,input.term))fail(400,'Escolha uma condição de pagamento.');
  const ids=new Set();
  const lines=input.lines.map((line,i)=>{
    const label='do item '+(i+1);
    if(!isObject(line) || typeof line.category!=='string' || !Object.hasOwn(categoryLabels,line.category) || !['','none','equipment','agency'].includes(line.feeBase??''))fail(400,'Confira a categoria '+label+'.');
    const id=text(line.id,180,'identificação '+label,true);
    if(ids.has(id))fail(400,'Há itens repetidos. Reabra a produção.');
    ids.add(id);
    const scale=line.category==='staff'?0:3;
    return {id,category:line.category,name:text(line.name,300,'nome '+label,true),feeBase:line.feeBase||'',autoMeals:line.autoMeals===true,
      quantity:number(line.quantity,'a quantidade prevista '+label,{scale}),
      unitCost:number(line.unitCost,'o custo previsto '+label),
      unitPrice:number(line.unitPrice,'o preço '+label),
      actualQuantity:number(line.actualQuantity,'a quantidade real '+label,{scale}),
      actualUnitCost:number(line.actualUnitCost,'o custo real '+label)};
  });
  // Os vínculos são propriedade do Financeiro e da escala. O navegador não cria nem remove estes IDs.
  const reserved=key=>/^(?:convite|expense)-\d+$/.test(key);
  const linked=new Map((source.lines||[]).filter(l=>reserved(l.id)).map(l=>[l.id,l]));
  for(const line of lines){
    if(!reserved(line.id))continue;
    const original=linked.get(line.id);
    if(!original)fail(409,conflict);
    const actual=line.id.startsWith('convite-')?{actualQuantity:line.actualQuantity,actualUnitCost:line.actualUnitCost}:{};
    if(actual.actualQuantity>1)fail(400,'A presença individual não pode exceder uma pessoa.');
    Object.assign(line,original,actual);
    linked.delete(line.id);
  }
  if(linked.size)fail(409,conflict);
  const selected=models.find(m=>m.id===input.modelId);
  if(input.modelId!=null && !selected)fail(400,'Escolha uma composição disponível.');
  const normalized={lines,term:input.term,notes:text(input.notes,4000,'observações'),rates:{},actualRates:{},amounts:{},actualAmounts:{},
    modelId:selected?.id,modelName:selected?.name,modelSource:selected?.source,
    contractedPrice:source.contractedPrice,warnings:selected?.warnings??source.warnings??[]};
  for(const [key,name] of Object.entries({...rateLabels,...termLabels})){
    if(key==='full')continue;
    const bounds={scale:4,min:key==='cash'?-100:0,max:key==='cash'?0:['agency','equipment'].includes(key)?10000:100};
    for(const prop of ['rates','actualRates']){
      const value=number(input[prop]?.[key],'a taxa de '+name,bounds);
      if(value!=null||prop==='rates')normalized[prop][key]=value;
    }
    if(Object.hasOwn(rateLabels,key))for(const prop of ['amounts','actualAmounts']){
      const value=number(input[prop]?.[key],'o valor de '+name);
      if(value!=null)normalized[prop][key]=value;
    }
  }
  return normalized;
}

const contextSql=`
SELECT e.id,e.name,e.status,e.staffing_event_id,
  EXISTS(SELECT FROM crm.operation_sale_confirmations sc WHERE sc.event_id=e.id) AS finance_prepared,e.starts_at,e.ends_at,e.venue_name,e.notes,e.items,e.expenses,e.effective_price,
  e.tax_percent,e.commission_percent,e.deal_id,d.amount AS deal_amount,d.name AS deal_name,
  v.address,v.city,v.state,v.postal_code,c.name AS client,c.email,c.phone,co.name AS company,
  coalesce(p.snapshot,legacy.snapshot) AS proposal,coalesce(p.code,legacy.code) AS proposal_code,p.production AS model,
  saved.version,saved.production,
  so.id AS order_id,so.issued_at,so.version AS issued_version,
  (SELECT jsonb_agg(jsonb_build_object('version',h.version,'action',h.action,'createdAt',h.created_at,
    'actor',h.created_by,'totals',h.totals) ORDER BY h.version DESC) FROM crm.event_production h WHERE h.event_id=e.id) AS history
FROM (${eventReadSql}) e
LEFT JOIN crm.operation_venues v ON v.id=e.venue_id
LEFT JOIN crm.deals d ON d.id=e.deal_id
LEFT JOIN crm.deal_event_links link ON link.event_id=e.id AND link.deal_id=e.deal_id
LEFT JOIN crm.deal_proposals p ON p.id=coalesce(link.proposal_id,${quotedProposalSql})
  AND p.deal_id=e.deal_id AND (link.proposal_id IS NULL OR (p.deal_id=link.deal_id AND p.decision='approved'))
LEFT JOIN LATERAL (SELECT ep.contact_id,ep.snapshot,ep.code FROM crm.event_proposals ep
  WHERE ep.event_id=e.id AND ep.decision='approved' AND p.id IS NULL ORDER BY ep.version DESC LIMIT 1) legacy ON true
LEFT JOIN brain.contacts c ON c.id=coalesce(p.contact_id,legacy.contact_id,e.contact_id,d.contact)
LEFT JOIN brain.companies co ON co.id=coalesce(d.company,c.company)
LEFT JOIN LATERAL (SELECT version,production FROM crm.event_production
  WHERE event_id=e.id ORDER BY version DESC LIMIT 1) saved ON true
LEFT JOIN crm.service_orders so ON so.event_id=e.id
WHERE e.id=$1`;

export async function readProduction(query,eventId) {
  const {rows:[row]}=await query(contextSql,[eventId]);
  if(!row)fail(404,'Evento não encontrado.');
  const snap=row.proposal||{};
  const items=Array.isArray(snap.items)?snap.items:(row.items||[]).map(i=>({name:i.name,quantity:i.quantity,unitPrice:i.unit_price}));
  const event={id:row.id,title:row.name||snap.title,client:snap.client||row.client||'',company:snap.company||row.company||'',
    email:snap.email||row.email||'',phone:snap.phone||row.phone||'',venue:row.venue_name||snap.venue||'',
    address:[row.address,row.city,row.state,row.postal_code].filter(Boolean).join(' · '),
    startsAt:row.starts_at||snap.startsAt,endsAt:row.ends_at||snap.endsAt,guests:snap.guests,
    scope:snap.scope||'',conditions:snap.conditions||'',deal:row.deal_name||'',proposal:row.proposal_code||'',
    subtotal:snap.subtotal,adjustment:snap.adjustment,
    items:items.map(i=>({name:i.name,description:i.description||'',quantity:i.quantity,unitPrice:i.unitPrice,total:i.total}))};
  const model=row.model?.lines?.length ? row.model : seedForEvent(row);
  const contractedPrice=Number(snap.total??(Number(row.deal_amount)>0?row.deal_amount:row.effective_price));
  const fees=(await confirmedFees(query,row.staffing_event_id?[row.staffing_event_id]:[])).get(row.staffing_event_id)||[];
  const production=withEventCosts({notes:row.proposal?'':row.notes||'',...(row.production||model),contractedPrice,
    warnings:row.production?.warnings??row.model?.warnings??[]},fees,row.expenses);
  const source=createHash('sha256').update(JSON.stringify([event,contractedPrice,row.status,row.production?null:model,fees,row.expenses])).digest('hex');
  const order=row.order_id?{id:row.order_id,code:code(row.order_id),issuedAt:row.issued_at,version:row.issued_version}:null;
  return {financePrepared:!!row.finance_prepared,version:row.version||0,source,event,production,order,history:row.history||[],
    awaitingSale:snap.source==='apitinho' && ['draft','quoted'].includes(row.status)};
}

function totalsForHistory({planned,actual}) {
  const summary=({totalCost,margin,profit,complete})=>({totalCost,margin,profit,complete});
  return {planned:summary(planned),actual:summary(actual)};
}

// O bloqueio no evento cobre inclusive o primeiro salvamento, quando ainda não há versão.
async function changeProduction(query,eventId,actor,action,body) {
  if(!Number.isSafeInteger(body?.version) || body.version<0)fail(400,'Confira a versão da produção.');
  if(action==='delete' && body.confirm!==true)fail(400,'Confirme a exclusão da ordem de serviço.');
  const {rows:[locked]}=await query('SELECT id FROM crm.operation_events WHERE id=$1 FOR UPDATE',[eventId]);
  if(!locked)fail(404,'Evento não encontrado.');
  const current=await readProduction(query,eventId);
  if(current.version!==body.version || (action!=='delete' && current.source!==body.source))fail(409,conflict);
  if(action!=='save' && (body.orderId??null)!==(current.order?.id??null))fail(409,conflict);
  if(action==='delete' && !current.order)fail(404,'Ordem de serviço não encontrada.');
  const models=action!=='delete' && body.production?.modelId!=null?await loadProductionModels(query):[];
  const production=action==='delete'?current.production:normalizeProduction(body.production,current.production,models);
  const totals=calculateProduction(production);
  const {event}=current;
  if(action==='issue'){
    if(current.awaitingSale)fail(409,'Confirme a venda antes de emitir a ordem de serviço.');
    if(!event.client && !event.company)fail(400,'Vincule o cliente ao evento antes de emitir a OS.');
    if(!(production.contractedPrice>0))fail(400,'Informe o valor contratado antes de emitir a OS.');
    if(!production.lines.length || !totals.planned.complete)fail(400,'Complete as quantidades, os custos previstos e as taxas antes de emitir a OS. Use zero para itens sem custo.');
  }
  const version=current.version+1;
  const {rows:[saved]}=await query(
    'INSERT INTO crm.event_production(event_id,version,action,production,totals,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING created_at',
    [eventId,version,action,production,totalsForHistory(totals),actor]);
  if(action!=='delete'&&current.financePrepared)await syncProductionForecast(query,eventId,totals.planned);
  if(action==='delete'){
    const result=await query('DELETE FROM crm.service_orders WHERE event_id=$1 AND id=$2',[eventId,current.order.id]);
    if(result.rowCount!==1)fail(409,conflict);
  }else if(action==='issue'){
    const id=current.order?.id??(await query("SELECT nextval('crm.service_orders_id_seq')::integer AS id")).rows[0].id;
    const snapshot={code:code(id),event,production,totals,issuedAt:saved.created_at,version,actor};
    const document=await serviceOrderPdf(snapshot);
    await query(`INSERT INTO crm.service_orders(id,event_id,version,snapshot,document,issued_at,issued_by)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(event_id) DO UPDATE SET version=excluded.version,
      snapshot=excluded.snapshot,document=excluded.document,issued_at=excluded.issued_at,issued_by=excluded.issued_by`,
      [id,eventId,version,snapshot,document,saved.created_at,actor]);
  }
  return readProduction(query,eventId);
}

async function listOrders(query,url) {
  const term=(url.searchParams.get('q')||'').slice(0,100).trim();
  const page=Number(url.searchParams.get('page')||1);
  if(!Number.isInteger(page)||page<1||page>1000000)fail(400,'Página inválida.');
  const {rows}=await query(`SELECT o.id,o.event_id AS "eventId",o.version,o.issued_at AS "issuedAt",o.issued_by AS actor,
      o.snapshot->'event'->>'title' AS title,o.snapshot->'event'->>'client' AS client,o.snapshot->'event'->>'company' AS company,
      o.snapshot->'event'->>'startsAt' AS "startsAt",o.snapshot->'production'->>'contractedPrice' AS price,
      (SELECT max(h.version) FROM crm.event_production h WHERE h.event_id=o.event_id) AS "productionVersion",
      count(*) OVER()::int AS count
    FROM crm.service_orders o WHERE $1='' OR position(lower($1) IN lower(concat_ws(' ',
       'OS-'||lpad(o.id::text,greatest(length(o.id::text),6),'0'),o.snapshot->'event'->>'title',
       o.snapshot->'event'->>'client',o.snapshot->'event'->>'company'))) > 0
    ORDER BY o.issued_at DESC,o.id DESC LIMIT 15 OFFSET $2`,[term,(page-1)*15]);
  return {orders:rows.map(({count,...row})=>({...row,code:code(row.id)})),total:rows[0]?.count||0,page};
}

export async function handleServiceOrders(req,res,{query,transaction,readJson,json,sameOrigin,authenticatedUsername}) {
  const url=new URL(req.url,'https://crm.invalid');
  const route=/^\/api\/service-orders(?:\/([^/]+)(\/pdf)?)?$/.exec(url.pathname);
  if(!route)return false;
  try {
    const actor=authenticatedUsername(req);
    if(!actor)fail(401,'Entre no CRM para consultar a produção.');
    if(route[1]==='models' && !route[2]){
      if(req.method!=='GET')fail(405,'Método inválido.');
      const models=await loadProductionModels(query);
      json(res,200,{models:models.map(modelForEditor)});
      return true;
    }
    const eventId=Number(route[1]);
    if(route[1] && (!/^[1-9]\d{0,9}$/.test(route[1]) || eventId>2147483647))fail(400,'Evento inválido.');
    if(req.method==='GET' && !route[1])json(res,200,await listOrders(query,url));
    else if(req.method==='GET' && route[2]){
      const {rows:[file]}=await query('SELECT id,version,document FROM crm.service_orders WHERE event_id=$1',[eventId]);
      if(!file)fail(404,'Ordem de serviço não encontrada.');
      if(url.searchParams.has('version') && String(file.version)!==url.searchParams.get('version'))fail(409,'A OS mudou. Atualize a lista para abrir o PDF vigente.');
      res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'inline; filename="'+code(file.id)+'.pdf"',
        'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}).end(file.document);
    }else if(req.method==='GET')json(res,200,await readProduction(query,eventId));
    else if(eventId && !route[2] && ['POST','PUT','DELETE'].includes(req.method)){
      if(!sameOrigin(req) || req.headers['content-type']?.split(';')[0]!=='application/json')fail(403,'Origem ou formato inválido.');
      const body=await readJson(req,res,1024000);
      if(body===undefined)return true;
      const action={POST:'issue',PUT:'save',DELETE:'delete'}[req.method];
      const record=await transaction(client=>changeProduction(client.query.bind(client),eventId,actor,action,body));
      json(res,200,record);
    }else fail(405,'Método inválido.');
  }catch(error){
    if(error instanceof OperationsError)json(res,error.status,{error:error.message});
    else if(error.code==='P0001')json(res,409,{error:error.message});
    else if(error instanceof RangeError)json(res,400,{error:'Confira os valores informados e a composição dos custos.'});
    else throw error;
  }
  return true;
}
