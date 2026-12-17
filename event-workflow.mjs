import {randomUUID} from 'node:crypto';
import {applyEventProduction, createStaffing, eventReadSql, OperationsError, stockMovement} from './operations.mjs';
import {syncProductionForecast} from './event-costs.mjs';

const confirmationColumns = `confirmed_at AS "confirmedAt", confirmed_by AS "confirmedBy", price,
  staffing_event_id AS "staffingEventId", reserved_items AS "reservedItems"`;

async function readConfirmation(query,id) {
  const {rows} = await query('SELECT '+confirmationColumns+' FROM crm.operation_sale_confirmations WHERE event_id=$1',[id]);
  return rows[0] ?? null;
}

async function readEvent(query,id) {
  const {rows} = await query(`SELECT budget.*,coalesce(company.name,contact.name,'') AS customer_name,
    to_regclass('crm.event_production') IS NOT NULL AS production_installed,
    coalesce(venue.city,'') AS municipality,
    to_char(budget.starts_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS service_day
    FROM (${eventReadSql}) budget
    LEFT JOIN crm.deals deal ON deal.id=budget.deal_id
    LEFT JOIN brain.contacts contact ON contact.id=coalesce(budget.contact_id,deal.contact)
    LEFT JOIN brain.companies company ON company.id=coalesce(deal.company,contact.company)
    LEFT JOIN crm.operation_venues venue ON venue.id=budget.venue_id
    WHERE budget.id=$1`,[id]);
  if (!rows[0]) throw new OperationsError(404,'Evento não encontrado.');
  return rows[0];
}

export async function readEventWorkflow(query,id) {
  const [event,confirmation] = await Promise.all([readEvent(query,id),readConfirmation(query,id)]);
  return {confirmation,fiscal:{
    customerName:event.customer_name,serviceMunicipality:event.municipality,
    description:event.name,amountCents:Math.round(Number(confirmation?.price ?? event.effective_price)*100),
    competence:event.service_day,
  }};
}

function parseRoles(roles) {
  if (!Array.isArray(roles) || roles.length>80) throw new OperationsError(400,'Confira as funções da equipe.');
  const names = new Set();
  return roles.map(role=>{
    const name = typeof role?.name==='string' ? role.name.trim() : '';
    const key = name.toLocaleLowerCase('pt-BR');
    if (!name || name.length>120 || /[\u0000-\u001f]/.test(name) || names.has(key) ||
        !Number.isInteger(role?.capacity) || role.capacity<1 || role.capacity>999) {
      throw new OperationsError(400,'Use funções diferentes com um nome e de 1 a 999 vagas por função.');
    }
    names.add(key);
    return {name,capacity:role.capacity};
  });
}

async function prepareStaffing(query,event,roles) {
  if (!event.starts_at && !event.staffing_event_id) {
    if (roles.length) throw new OperationsError(409,'Informe as datas do evento antes de gerar vagas.');
    return null;
  }
  const {id} = await createStaffing(query,event.id);
  for (const role of roles) {
    await query(`INSERT INTO crm.staffing_roles(event_id,name,capacity) VALUES ($1,$2,$3)
      ON CONFLICT(event_id,name) DO UPDATE SET capacity=greatest(crm.staffing_roles.capacity,excluded.capacity)`,
      [id,role.name,role.capacity]);
  }
  return id;
}

async function reserveItems(query,id) {
  // Uma reserva feita manualmente antes da confirmação já atende parte da necessidade.
  const {rows} = await query(`WITH needs AS (
    SELECT inventory_id,sum(quantity) AS required FROM crm.operation_items
    WHERE event_id=$1 AND inventory_id IS NOT NULL GROUP BY inventory_id
  ), allocated AS (
    SELECT inventory_id,sum(CASE kind WHEN 'reserve' THEN quantity WHEN 'release' THEN -quantity ELSE 0 END) AS quantity
    FROM crm.operation_movements WHERE event_id=$1 GROUP BY inventory_id
  ) SELECT n.inventory_id,n.required-coalesce(a.quantity,0) AS needed
    FROM needs n LEFT JOIN allocated a USING (inventory_id)
    WHERE n.required>coalesce(a.quantity,0) ORDER BY n.inventory_id`,[id]);
  for (const item of rows) {
    await stockMovement(query,item.inventory_id,{event_id:id,kind:'reserve',quantity:item.needed,
      notes:'Reserva na confirmação da venda',request_id:randomUUID()});
  }
  return rows.length;
}

async function forecastRevenue(query,event,dueOn) {
  await query(`WITH balance AS (
    SELECT $2::numeric-coalesce(sum(amount),0) AS remaining
    FROM crm.operation_expenses WHERE event_id=$1 AND kind='revenue'
  ) INSERT INTO crm.operation_expenses(event_id,kind,status,description,category,amount,occurred_on,sale_forecast)
    SELECT $1,'revenue','planned','Recebimento da proposta','Venda',remaining,$3::date,true
    FROM balance WHERE remaining>0`,[event.id,event.effective_price,dueOn]);
}

async function salePlan(query,event) {
  if(!event.production_installed){
    // Somente bancos anteriores à ficha de produção (migração 053).
    const {rows:[legacy]}=await query(`SELECT $1::numeric + round($2::numeric*$3::numeric/100,2)
      + round($2::numeric*$4::numeric/100,2) AS amount`,
      [event.estimated_cost,event.effective_price,event.tax_percent,event.commission_percent]);
    return {complete:true,totalCost:Number(legacy.amount),directCost:event.estimated_cost};
  }
  const plan=(await applyEventProduction(query,[event])).get(event.id);
  if(!plan?.complete)throw new OperationsError(409,'Complete os custos, as quantidades e as taxas da ficha de produção antes de preparar o financeiro.');
  if(plan.price!==Number(event.effective_price))throw new OperationsError(409,'Confira o valor contratado na produção antes de preparar o financeiro.');
  return plan;
}

function validDay(value) {
  if (typeof value!=='string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed=new Date(value+'T12:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10)===value;
}

// Executar sempre na transação que mantém o bloqueio do evento até o COMMIT.
export async function confirmEventSale(query,id,expectedPrice,actor,{roles=[],dueOn=null}={}) {
  const {rows:[locked]}=await query('SELECT id FROM crm.operation_events WHERE id=$1 FOR UPDATE',[id]);
  if (!locked) throw new OperationsError(404,'Evento não encontrado.');
  if (!['number','string'].includes(typeof expectedPrice) || !/^\d{1,12}(\.\d{1,2})?$/.test(String(expectedPrice)) || Number(expectedPrice)<=0) {
    throw new OperationsError(400,'Confira o valor da venda antes de confirmar.');
  }
  if (dueOn!==null && !validDay(dueOn)) throw new OperationsError(400,'Informe um vencimento válido.');
  const requestedRoles=parseRoles(roles);
  const existing=await readConfirmation(query,id);
  if (existing) {
    if (Number(existing.price)!==Number(expectedPrice)) throw new OperationsError(409,'Venda já confirmada com outro valor.');
    const event=await readEvent(query,id);
    if(event.production_installed && event.status==='confirmed'){
      await syncProductionForecast(query,id,await salePlan(query,event));
    }
    return existing;
  }
  const event=await readEvent(query,id);
  if (!['draft','quoted','confirmed'].includes(event.status)) throw new OperationsError(409,'O evento já foi encerrado ou cancelado.');
  if (Number(event.effective_price)!==Number(expectedPrice)) {
    throw new OperationsError(409,'O orçamento mudou. Atualize a tela e confira o preço antes de confirmar.');
  }
  const {rows:[approved]}=await query(`SELECT snapshot->>'total' AS price FROM crm.event_proposals
    WHERE event_id=$1 AND decision='approved' ORDER BY version DESC LIMIT 1`,[id]);
  if (approved && Number(approved.price)!==Number(event.effective_price)) {
    throw new OperationsError(409,'O valor atual difere da proposta aprovada. Confira o valor aprovado antes de confirmar a venda.');
  }
  if (event.deal_id) {
    const {rowCount}=await query(`UPDATE crm.deals SET stage='Ganho',amount=$2
      WHERE id=$1 AND (contact IS NOT NULL OR company IS NOT NULL)`,[event.deal_id,event.effective_price]);
    if (!rowCount) throw new OperationsError(409,'Vincule um contato ou empresa à oportunidade antes de confirmar.');
  }
  const staffingId=await prepareStaffing(query,event,requestedRoles);
  const reserved=await reserveItems(query,id);
  const plan=await salePlan(query,{...event,staffing_event_id:staffingId});
  await forecastRevenue(query,event,dueOn);
  // O orçamento histórico guarda o custo direto, a previsão financeira já inclui comissão e imposto.
  await query("UPDATE crm.operation_events SET status='confirmed',proposal_price=$2,confirmed_estimated_cost=$3 WHERE id=$1",[id,event.effective_price,plan.directCost]);
  const {rows:[receipt]}=await query(`INSERT INTO crm.operation_sale_confirmations(event_id,price,confirmed_by,staffing_event_id,reserved_items)
    VALUES ($1,$2,$3,$4,$5) RETURNING ${confirmationColumns}`,[id,event.effective_price,actor,staffingId,reserved]);
  await syncProductionForecast(query,id,plan);
  return receipt;
}

async function completeEvent(query,id) {
  const {rows:[event]}=await query('SELECT status FROM crm.operation_events WHERE id=$1 FOR UPDATE',[id]);
  if (!event) throw new OperationsError(404,'Evento não encontrado.');
  if (event.status==='completed') return {status:'completed'};
  if (event.status!=='confirmed') throw new OperationsError(409,'Confirme a venda antes de concluir o evento.');
  const held=await query(`SELECT inventory_id FROM crm.operation_movements
    WHERE event_id=$1 AND kind IN ('reserve','release','consume') GROUP BY inventory_id
    HAVING sum(CASE WHEN kind='reserve' THEN quantity ELSE -quantity END)>0 LIMIT 1`,[id]);
  if (held.rows.length) throw new OperationsError(409,'Baixe ou libere as reservas de estoque antes de concluir o evento.');
  await query("UPDATE crm.operation_events SET status='completed' WHERE id=$1",[id]);
  return {status:'completed'};
}

export async function handleEventWorkflow(req,res,{query,transaction,json,readJson,sameOrigin,username}) {
  const path=req.url.split('?')[0];
  const route=/^\/api\/event-workflow\/(\d{1,10})(\/(?:confirm|complete))?$/.exec(path);
  if (!route) return false;
  const send=(status,data)=>{json(res,status,data);return true;};
  const id=Number(route[1]);
  if (id<1 || id>2147483647) return send(400,{error:'Evento inválido.'});
  try {
    if (!route[2] && req.method==='GET') return send(200,await readEventWorkflow(query,id));
    if (!route[2] || req.method!=='POST') return send(405,{error:'Método inválido.'});
    const actor=username(req);
    if (!actor) return send(401,{error:'Entre no CRM para confirmar a venda.'});
    if (!sameOrigin(req) || req.headers['content-type']?.split(';')[0]!=='application/json') return send(403,{error:'Origem ou formato inválido.'});
    const body=await readJson(req,res,16000);
    if (body===undefined) return true;
    if (body?.confirm!==true) return send(400,{error:'Confirme a ação antes de continuar.'});
    if (route[2]==='/complete') return send(200,await transaction(client=>completeEvent(client.query.bind(client),id)));
    const confirmation=await transaction(client=>confirmEventSale(client.query.bind(client),id,body.expectedPrice,actor,
      {roles:body.roles,dueOn:body.dueOn}));
    return send(200,{confirmation});
  } catch (error) {
    if (error instanceof OperationsError) return send(error.status,{error:error.message});
    throw error;
  }
}
