import {randomUUID} from 'node:crypto';
import {calculateProduction} from './public/production-pricing.js';
import {confirmedFees,seedForEvent,syncProductionForecast,withEventCosts} from './event-costs.mjs';

// Vincule o orçamento provisório sem criar o registro de venda ganha.
export const quotedProposalSql = `(SELECT q.id FROM crm.deal_proposals q
  WHERE q.deal_id=e.deal_id AND e.status IN ('draft','quoted')
    AND q.sent_at IS NOT NULL AND q.decision IS NULL AND q.snapshot->>'source'='apitinho'
    AND NOT EXISTS (SELECT FROM crm.deal_proposals newer WHERE newer.deal_id=q.deal_id
      AND newer.version>q.version AND newer.sent_at IS NOT NULL)
  ORDER BY q.version DESC LIMIT 1)`;

export class OperationsError extends Error {
  constructor(status,message) {
    super(message);
    this.status=status;
  }
}

function invalid(message) {
  throw new OperationsError(400,message);
}

function field(value,label,limit,required=false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.trim().length > limit || value.includes('\0') ||
      (required && !value.trim())) invalid('Confira o campo ' + label + '.');
  return value.trim();
}

function identifier(value,required=false) {
  if (!required && (value == null || value === '')) return null;
  if (!['string','number'].includes(typeof value) || !/^\d{1,10}$/.test(String(value)) || Number(value)<1 || Number(value)>2147483647) {
    invalid('Selecione um registro válido.');
  }
  return Number(value);
}

function decimal(value,label,{scale=2,positive=false,max=99999999999,fallback=0}={}) {
  if (value == null || value === '') return fallback;
  if (!['number','string'].includes(typeof value)) invalid('Confira o valor de ' + label + '.');
  const raw=String(value).trim().replace(',', '.');
  if (!new RegExp('^\\d+(?:\\.\\d{1,' + scale + '})?$').test(raw) ||
      Number(raw)>max || (positive && Number(raw)<=0)) invalid('Confira o valor de ' + label + '.');
  return raw;
}

function select(value,choices,label) {
  if (!choices.includes(value)) invalid('Selecione ' + label + ' válido.');
  return value;
}

function date(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) {
    invalid('Informe uma data válida.');
  }
  const day=new Date(value+'T00:00:00Z');
  if (!Number.isFinite(+day) || day.toISOString().slice(0,10)!==value) invalid('Informe uma data válida.');
  return value;
}

function instant(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    invalid('Informe data e horário válidos.');
  }
  date(value.slice(0,10));
  const result=new Date(value);
  if (!Number.isFinite(+result)) invalid('Informe data e horário válidos.');
  return result;
}

function quantity(value,label,options) {
  return decimal(value,label,{scale:3,...options});
}

const eventStatuses=['draft','quoted','confirmed','completed','cancelled'];
const movementDirections={
  entry:[1,0],exit:[-1,0],reserve:[0,1],release:[0,-1],consume:[-1,-1],
};
const movementKinds=Object.keys(movementDirections);

const entities={
  venues:{
    table:'operation_venues',
    values:body=>({
      name:field(body.name,'nome',180,true),address:field(body.address,'endereço',300),
      city:field(body.city,'cidade',140),state:field(body.state,'estado',40),
      postal_code:field(body.postal_code,'CEP',24),capacity:identifier(body.capacity),
      notes:field(body.notes,'observações',3000),
    }),
  },
  partners:{
    table:'operation_partners',
    values:body=>({
      name:field(body.name,'nome',180,true),
      ...(Object.hasOwn(body,'company_id') ? {company_id:identifier(body.company_id)} : {}),
      category:field(body.category,'categoria',120),email:field(body.email,'e-mail',254),
      phone:field(body.phone,'telefone',60),city:field(body.city,'cidade',140),
      notes:field(body.notes,'observações',3000),
    }),
  },
  inventory:{
    table:'operation_inventory',
    values:body=>({
      name:field(body.name,'nome',180,true),code:field(body.code,'código',100),
      category:field(body.category,'categoria',120),unit:field(body.unit,'unidade',60)||'un',
      minimum:quantity(body.minimum,'estoque mínimo'),cost:decimal(body.cost,'custo'),
      partner_id:identifier(body.partner_id),notes:field(body.notes,'observações',3000),
    }),
  },
  catalog:{
    table:'operation_catalog',
    values:body=>({
      name:field(body.name,'nome',180,true),category:field(body.category,'categoria',120),
      unit:field(body.unit,'unidade',60)||'un',cost:decimal(body.cost,'custo'),price:decimal(body.price,'preço'),
      description:field(body.description,'descrição',3000),
    }),
  },
  events:{
    table:'operation_events',
    values:body=>{
      const starts_at=instant(body.starts_at),ends_at=instant(body.ends_at);
      if ((starts_at || ends_at) && !(starts_at && ends_at && starts_at<ends_at)) {
        invalid('Preencha início e fim do evento com o fim posterior ao início.');
      }
      const percent=(value,label,fallback)=>decimal(value,label,{max:99.99,fallback});
      const target_margin=percent(body.target_margin,'margem',33);
      const tax_percent=percent(body.tax_percent,'impostos',0);
      const commission_percent=percent(body.commission_percent,'comissão',0);
      const basisPoints=value=>Math.round(Number(value)*100);
      if (basisPoints(target_margin)+basisPoints(tax_percent)+basisPoints(commission_percent)>=10000) {
        invalid('A soma da margem, dos impostos e da comissão precisa ficar abaixo de 100%.');
      }
      return {
        name:field(body.name,'nome',160,true),venue_id:identifier(body.venue_id),partner_id:identifier(body.partner_id),
        deal_id:identifier(body.deal_id),contact_id:identifier(body.contact_id),staffing_event_id:identifier(body.staffing_event_id),
        starts_at,ends_at,status:select(body.status ?? 'draft',eventStatuses,'um status'),
        notes:field(body.notes,'observações',3000),proposal_price:decimal(body.proposal_price,'preço da proposta',{fallback:null}),
        target_margin,tax_percent,commission_percent,
      };
    },
  },
  items:{
    table:'operation_items',
    values:body=>{
      const catalog_id=identifier(body.catalog_id),inventory_id=identifier(body.inventory_id);
      if (catalog_id && inventory_id) invalid('Escolha um item de catálogo ou de estoque.');
      return {
        name:field(body.name,'nome',180,true),catalog_id,inventory_id,
        quantity:quantity(body.quantity,'quantidade',{positive:true,fallback:null}) ?? invalid('Informe a quantidade.'),
        unit_cost:decimal(body.unit_cost,'custo unitário'),unit_price:decimal(body.unit_price,'preço unitário'),
      };
    },
  },
  expenses:{
    table:'operation_expenses',
    values:body=>({
      description:field(body.description,'descrição',240,true),category:field(body.category,'categoria',120),
      kind:select(body.kind,['expense','revenue'],'um tipo'),status:select(body.status,['planned','realized'],'um status'),
      amount:decimal(body.amount,'lançamento',{positive:true,fallback:null}) ?? invalid('Informe o valor do lançamento.'),
      occurred_on:date(body.occurred_on),partner_id:identifier(body.partner_id),
    }),
  },
};

export const eventReadSql=`
  WITH totals AS (
    SELECT e.*,v.name AS venue_name,p.name AS partner_name,
      coalesce(i.items,'[]'::jsonb) AS items,coalesce(x.expenses,'[]'::jsonb) AS expenses,
      coalesce(e.confirmed_estimated_cost,round(coalesce(i.item_cost,0)+coalesce(x.planned_cost,0),2)) AS estimated_cost,
      round(coalesce(i.item_price,0),2) AS listed_price,
      coalesce(x.actual_revenue,0) AS actual_revenue,
      coalesce(x.actual_cost,0) AS actual_cost
    FROM crm.operation_events e
    LEFT JOIN crm.operation_venues v ON v.id=e.venue_id
    LEFT JOIN crm.operation_partners p ON p.id=e.partner_id
    LEFT JOIN LATERAL (
      SELECT sum(unit_cost*quantity) AS item_cost,sum(unit_price*quantity) AS item_price,
        jsonb_agg(to_jsonb(i) ORDER BY i.id) AS items
      FROM crm.operation_items i WHERE i.event_id=e.id
    ) i ON true
    LEFT JOIN LATERAL (
      SELECT sum(amount) FILTER(WHERE kind='expense' AND status='planned' AND NOT sale_forecast) AS planned_cost,
        sum(amount) FILTER(WHERE kind='expense' AND status='realized') AS actual_cost,
        sum(amount) FILTER(WHERE kind='revenue' AND status='realized') AS actual_revenue,
        jsonb_agg(to_jsonb(x) ORDER BY x.id) AS expenses
      FROM crm.operation_expenses x WHERE x.event_id=e.id
    ) x ON true
  ),
  minimum AS (
    SELECT totals.*,
      ceil(estimated_cost*10000/(100-target_margin-tax_percent-commission_percent))/100 AS suggested_price
    FROM totals
  ),
  pricing AS (
    SELECT minimum.*,coalesce(proposal_price,greatest(listed_price,suggested_price)) AS effective_price
    FROM minimum
  )
  SELECT pricing.*, round(actual_revenue-actual_cost,2) AS actual_balance,
    CASE WHEN effective_price>0 THEN round(
      100-tax_percent-commission_percent-estimated_cost/effective_price*100,2
    ) END AS net_margin
  FROM pricing
  ORDER BY starts_at DESC NULLS LAST,id DESC`;

async function overview(query) {
  const names=['venues','partners','inventory','catalog'];
  const rows=await Promise.all([
    ...names.map(name=>query('SELECT * FROM crm.'+entities[name].table+' ORDER BY lower(name),id')),
    query(eventReadSql),
    query('SELECT id,name,starts_at,ends_at,location FROM crm.staffing_events s WHERE EXISTS (SELECT FROM crm.operation_events e WHERE e.staffing_event_id=s.id) ORDER BY starts_at DESC,id DESC'),
  ]);
  const data=Object.fromEntries([...names,'events','staffing'].map((name,index)=>[name,rows[index].rows]));
  await applyEventProduction(query,data.events);
  return data;
}

// Mesma composição para o painel, a confirmação da venda e a conciliação.
// Não retorne as linhas da ficha no resumo dos eventos.
export async function applyEventProduction(query,events){
  const plans=new Map();
  if(!events.length)return plans;
  const byId=new Map(events.map(e=>[e.id,e]));
  const {rows:links}=await query(`
    SELECT e.id,l.deal_id AS won_deal_id,p.id AS proposal_id,p.code AS proposal_code,
      p.decided_at AS accepted_at,p.sent_at AS proposal_sent_at,p.snapshot->>'company' AS proposal_company,
      p.snapshot->>'client' AS proposal_client,p.snapshot->>'venue' AS proposal_venue,
      saved.production,p.production AS model,coalesce(p.snapshot,legacy.snapshot)->>'total' AS total,
      d.amount AS deal_amount
    FROM crm.operation_events e
    LEFT JOIN crm.deals d ON d.id=e.deal_id
    LEFT JOIN crm.deal_event_links l ON l.event_id=e.id AND l.deal_id=e.deal_id
    LEFT JOIN crm.deal_proposals p ON p.id=coalesce(l.proposal_id,${quotedProposalSql})
      AND p.deal_id=e.deal_id AND (l.proposal_id IS NULL OR p.decision='approved')
    LEFT JOIN LATERAL (SELECT ep.snapshot FROM crm.event_proposals ep
      WHERE ep.event_id=e.id AND ep.decision='approved' AND p.id IS NULL ORDER BY ep.version DESC LIMIT 1) legacy ON true
    LEFT JOIN LATERAL (SELECT production FROM crm.event_production WHERE event_id=e.id ORDER BY version DESC LIMIT 1) saved ON true
    WHERE e.id=ANY($1::int[])`,[[...byId.keys()]]);
  const fees=await confirmedFees(query,events.map(e=>e.staffing_event_id).filter(Boolean));
  for(const {id,production,model,total,deal_amount,...info} of links){
    const event=byId.get(id);
    if(!event)continue;
    Object.assign(event,info);
    const source=production||(model?.lines?.length?model:seedForEvent(event));
    const contractedPrice=Number(total??(Number(deal_amount)>0?deal_amount:event.effective_price));
    const {planned,actual}=calculateProduction(withEventCosts({...source,contractedPrice},
      fees.get(event.staffing_event_id),event.expenses));
    plans.set(id,planned);
    let managed=0,other=0;
    for(const x of event.expenses){
      if(x.kind!=='expense')continue;
      const cents=Math.round(Number(x.amount)*100);
      if(x.status==='planned'&&x.sale_forecast)managed+=cents;
      else other+=cents;
    }
    Object.assign(event,{has_production:true,estimated_cost:planned.complete?planned.totalCost:null,
      net_margin:planned.margin,suggested_price:planned.suggestedPrice,production_profit:planned.profit,
      production_tax:planned.tax,production_commission:planned.commission,production_direct:planned.directCost,
      forecast_outdated:event.status==='confirmed'&&event.confirmed_estimated_cost!=null&&planned.complete&&
        managed!==Math.max(0,Math.round(planned.totalCost*100)-other),
      actual_production_cost:actual.complete?actual.totalCost:null,actual_production_profit:actual.profit});
  }
  return plans;
}

async function partnerDetails(query,id) {
  const {rows:[result]}=await query(`SELECT p.*,c.name AS company_name,
    coalesce((
      SELECT jsonb_agg(to_jsonb(use) ORDER BY use.starts_at DESC NULLS LAST,use.id DESC)
      FROM (
        SELECT e.id,e.name,e.status,e.starts_at,e.ends_at,v.name AS venue_name
        FROM crm.operation_events e LEFT JOIN crm.operation_venues v ON v.id=e.venue_id
        WHERE e.partner_id=p.id
      ) use
    ),'[]'::jsonb) AS events,
    coalesce((
      SELECT jsonb_agg(to_jsonb(item) ORDER BY lower(item.name),item.id)
      FROM (
        SELECT i.id,i.name,i.code,i.category,i.quantity::text,i.reserved::text,i.unit
        FROM crm.operation_inventory i WHERE i.partner_id=p.id
      ) item
    ),'[]'::jsonb) AS inventory,
    coalesce((
      SELECT jsonb_agg(to_jsonb(entry) ORDER BY entry.occurred_on DESC NULLS LAST,entry.id DESC)
      FROM (
        SELECT x.id,x.event_id,e.name AS event_name,x.description,x.category,x.kind,x.status,
          x.amount::text,x.occurred_on
        FROM crm.operation_expenses x JOIN crm.operation_events e ON e.id=x.event_id
        WHERE x.partner_id=p.id
      ) entry
    ),'[]'::jsonb) AS expenses
    FROM crm.operation_partners p LEFT JOIN brain.companies c ON c.id=p.company_id
    WHERE p.id=$1`,[id]);
  if (!result) throw new OperationsError(404,'Parceiro ou fornecedor não encontrado.');
  const {events,inventory,expenses,...partner}=result;
  return {partner,events,inventory,expenses};
}

async function insert(query,table,values,ignoreConflict=false) {
  const columns=Object.keys(values);
  const vars=columns.map((_,index)=>'$'+(index+1));
  const {rows:[record]}=await query(`INSERT INTO crm.${table} (${columns.join(',')})
    VALUES (${vars.join(',')}) ${ignoreConflict?'ON CONFLICT DO NOTHING':''} RETURNING id`,Object.values(values));
  return record;
}

async function update(query,table,id,values,owner) {
  const assignments=Object.keys(values).map((column,index)=>column+'=$'+(index+1));
  const params=[...Object.values(values),id];
  const where=['id=$'+params.length];
  if (owner) where.push('event_id=$'+params.push(owner));
  const {rows:[record]}=await query(`UPDATE crm.${table} SET ${assignments.join(',')}
    WHERE ${where.join(' AND ')} RETURNING id`,params);
  if (!record) throw new OperationsError(404,'Registro não encontrado.');
  return record;
}

async function loadEvent(query,id) {
  const {rows:[event]}=await query('SELECT * FROM crm.operation_events WHERE id=$1 FOR UPDATE',[id]);
  if (!event) throw new OperationsError(404,'Evento não encontrado.');
  return event;
}

async function linkEventVenue(query,id,body) {
  const venueId=identifier(body.venue_id,true);
  const previousVenueId=body.previous_venue_id===null ? null : identifier(body.previous_venue_id,true);
  const event=await loadEvent(query,id);
  if (!['draft','quoted','confirmed'].includes(event.status)) {
    throw new OperationsError(409,'O evento não está ativo.');
  }
  if (event.venue_id!==venueId) {
    if (event.venue_id!==previousVenueId) {
      throw new OperationsError(409,'O local deste evento foi alterado. Atualize a página e tente novamente.');
    }
    await update(query,entities.events.table,id,{venue_id:venueId});
  }
  return {id,venue_id:venueId};
}

async function linkPartnerReference(query,resource,id,body) {
  const {table}=entities[resource];
  const key=resource==='partners' ? 'company_id' : 'partner_id';
  const target=body[key]===null ? null : identifier(body[key],true);
  const previous=body['previous_'+key]===null ? null : identifier(body['previous_'+key],true);
  const {rows:[record]}=await query(`SELECT ${key}${resource==='events'?',status':''}
    FROM crm.${table} WHERE id=$1 FOR UPDATE`,[id]);
  if (!record) throw new OperationsError(404,'Registro não encontrado.');
  if (resource==='events' && !['draft','quoted','confirmed'].includes(record.status)) {
    throw new OperationsError(409,'O evento não está ativo.');
  }
  if (record[key]!==target) {
    if (record[key]!==previous) {
      throw new OperationsError(409,'O vínculo foi alterado. Atualize a página e tente novamente.');
    }
    await update(query,table,id,{[key]:target});
  }
  return {id,[key]:target};
}

async function saveEvent(query,id,values) {
  if (id) {
    const stored=await loadEvent(query,id);
    // A produção pode ter preenchido a equipe após a abertura do formulário.
    if (stored.staffing_event_id) values.staffing_event_id=stored.staffing_event_id;
    if(stored.deal_id && (values.deal_id!==stored.deal_id || Number(values.proposal_price)!==Number(stored.proposal_price))){
      const {rows:[link]}=await query(`SELECT coalesce(l.proposal_id,${quotedProposalSql}) AS proposal_id
        FROM crm.operation_events e LEFT JOIN crm.deal_event_links l ON l.event_id=e.id
        WHERE e.id=$1 AND (l.event_id IS NOT NULL OR ${quotedProposalSql} IS NOT NULL)`,[id]);
      if(link&&(link.proposal_id||values.deal_id!==stored.deal_id))
        throw new OperationsError(409,'Preserve a oportunidade e o preço aceito. Ajuste os custos na produção.');
    }
    if (stored.confirmed_estimated_cost!=null) {
      const protectedValues=['proposal_price','target_margin','tax_percent','commission_percent'];
      if (!['confirmed','completed','cancelled'].includes(values.status) || values.deal_id!==stored.deal_id ||
          protectedValues.some(key=>Number(stored[key])!==Number(values[key]))) {
        throw new OperationsError(409,'A venda está confirmada. Preserve o valor, as condições comerciais e a oportunidade vinculada.');
      }
    }
    if (['completed','cancelled'].includes(values.status)) {
      const held=await query(`SELECT inventory_id FROM crm.operation_movements
        WHERE event_id=$1 AND kind IN ('reserve','release','consume')
        GROUP BY inventory_id
        HAVING sum(CASE WHEN kind='reserve' THEN quantity ELSE -quantity END)>0 LIMIT 1`,[id]);
      if (held.rowCount) throw new OperationsError(409,'Resolva as reservas de estoque antes de encerrar o evento.');
    }
  }
  if (values.staffing_event_id) {
    const {rows:[staff]}=await query('SELECT starts_at,ends_at FROM crm.staffing_events WHERE id=$1',[values.staffing_event_id]);
    if (!staff) throw new OperationsError(404,'Escala não encontrada.');
    if (values.starts_at && (+staff.starts_at!==+values.starts_at || +staff.ends_at!==+values.ends_at)) {
      invalid('Use no evento as mesmas datas da escala vinculada.');
    }
    values.starts_at=staff.starts_at;
    values.ends_at=staff.ends_at;
  }
  return id ? update(query,entities.events.table,id,values) : insert(query,entities.events.table,values);
}

export async function createStaffing(query,id) {
  const event=await loadEvent(query,id);
  if (event.staffing_event_id) return {id:event.staffing_event_id};
  if (!event.starts_at || !event.ends_at) invalid('Informe a data e o horário antes de criar a escala.');
  const {rows:[venue]}=await query('SELECT name,address,city FROM crm.operation_venues WHERE id=$1',[event.venue_id]);
  const location=venue ? [venue.name,venue.address,venue.city].filter(Boolean).join(' · ').slice(0,250) : '';
  const record=await insert(query,'staffing_events',{
    name:event.name,starts_at:event.starts_at,ends_at:event.ends_at,location,
  });
  await update(query,entities.events.table,id,{staffing_event_id:record.id});
  return record;
}


export async function stockMovement(query,id,{kind,quantity:amount,event_id,notes,request_id}) {
  // Bloqueie o evento antes do item, para serializar reservas e encerramento.
  const event=event_id && await loadEvent(query,event_id);
  const {rows:[stock]}=await query('SELECT id FROM crm.operation_inventory WHERE id=$1 FOR UPDATE',[id]);
  if (!stock) throw new OperationsError(404,'Item de estoque não encontrado.');

  const {rows:[previous]}=await query(`SELECT m.id,m.inventory_id=$2 AND
    CASE WHEN m.revision=0 THEN
      m.event_id IS NOT DISTINCT FROM $3::integer AND m.kind=$4 AND m.quantity=$5 AND m.notes=$6
    ELSE (edit.previous_values->>'event_id')::integer IS NOT DISTINCT FROM $3::integer
      AND edit.previous_values->>'kind'=$4 AND (edit.previous_values->>'quantity')::numeric=$5
      AND edit.previous_values->>'notes'=$6 END AS same_request
    FROM crm.operation_movements m
    LEFT JOIN crm.operation_movement_edits edit ON edit.movement_id=m.id AND edit.revision=1
    WHERE m.request_id=$1`,[request_id,id,event_id,kind,amount,notes]);
  if (previous) {
    if (!previous.same_request) throw new OperationsError(409,'Já existe uma movimentação com essa referência.');
    return {id:previous.id};
  }
  if (kind==='reserve' && ['completed','cancelled'].includes(event.status)) {
    throw new OperationsError(409,'O evento está encerrado.');
  }
  if (kind==='release' || kind==='consume') {
    const {rows:[held]}=await query(`SELECT coalesce(sum(CASE WHEN kind='reserve' THEN quantity ELSE -quantity END),0)
      >= $3::numeric AS enough FROM crm.operation_movements
      WHERE inventory_id=$1 AND event_id=$2 AND kind IN ('reserve','release','consume')`,[id,event_id,amount]);
    if (!held.enough) throw new OperationsError(409,'O evento tem uma reserva menor que a quantidade informada.');
  }

  const [stockDirection,reserveDirection]=movementDirections[kind];
  const changed=await query(`UPDATE crm.operation_inventory
    SET quantity=quantity+$2::numeric*$3::integer,reserved=reserved+$2::numeric*$4::integer
    WHERE id=$1 AND reserved+$2::numeric*$4::integer BETWEEN 0 AND quantity+$2::numeric*$3::integer`,
    [id,amount,stockDirection,reserveDirection]);
  if (!changed.rowCount) throw new OperationsError(409,'O saldo disponível é menor que a quantidade informada.');
  return insert(query,'operation_movements',{inventory_id:id,event_id,kind,quantity:amount,notes,request_id});
}

function movementFields(body) {
  const kind=select(body.kind,movementKinds,'um tipo de movimento');
  return {
    kind,event_id:identifier(body.event_id,!['entry','exit'].includes(kind)),
    notes:field(body.notes,'observações',1000),
    quantity:quantity(body.quantity,'quantidade',{positive:true,fallback:null}) ?? invalid('Informe a quantidade.'),
  };
}

function movementValues(body) {
  const values=movementFields(body);
  const request_id=body.request_id ?? randomUUID();
  if (typeof request_id!=='string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(request_id)) {
    invalid('A referência da movimentação é inválida.');
  }
  return {...values,request_id};
}

function movementIdentifier(value) {
  if (!/^[1-9]\d{0,18}$/.test(value) || BigInt(value)>9223372036854775807n) {
    invalid('Selecione uma movimentação válida.');
  }
  return value;
}

function thousandths(value) {
  const [units,fraction='']=String(value).split('.');
  return BigInt(units)*1000n+BigInt(fraction.padEnd(3,'0'));
}

function stockQuantity(value) {
  return String(value/1000n)+'.'+String(value%1000n).padStart(3,'0');
}

function inventoryAfterEdit(stock,history,movementId,values,events) {
  // Preserve an opening quantity registered directly on the item before it had a ledger.
  let quantity=thousandths(stock.quantity);
  let reserveDrift=thousandths(stock.reserved);
  for (const movement of history) {
    const amount=thousandths(movement.quantity);
    const [stockDirection,reserveDirection]=movementDirections[movement.kind];
    quantity-=amount*BigInt(stockDirection);
    reserveDrift-=amount*BigInt(reserveDirection);
  }
  if (quantity<0n || reserveDrift!==0n) {
    throw new OperationsError(409,'O saldo atual não corresponde ao histórico deste item. Confira as movimentações.');
  }

  let reserved=0n;
  const heldByEvent=new Map();
  for (const movement of history) {
    const next=movement.id===movementId ? values : movement;
    const amount=thousandths(next.quantity);
    const [stockDirection,reserveDirection]=movementDirections[next.kind];
    const reserveChange=amount*BigInt(reserveDirection);
    quantity+=amount*BigInt(stockDirection);
    reserved+=reserveChange;
    if (reserveDirection) {
      const held=(heldByEvent.get(next.event_id) ?? 0n)+reserveChange;
      if (held<0n) throw new OperationsError(409,'A alteração deixaria uma movimentação sem reserva suficiente para o evento.');
      heldByEvent.set(next.event_id,held);
    }
    if (reserved>quantity) throw new OperationsError(409,'A alteração deixaria saldo insuficiente no histórico deste item.');
    if (quantity>99999999999999n) throw new OperationsError(400,'A alteração excederia o saldo máximo do item.');
  }
  for (const [id,event] of events) {
    if (['completed','cancelled'].includes(event.status) && (heldByEvent.get(id) ?? 0n)>0n) {
      throw new OperationsError(409,'A alteração deixaria uma reserva em aberto para um evento encerrado.');
    }
  }
  return {quantity:stockQuantity(quantity),reserved:stockQuantity(reserved)};
}

async function editStockMovement(query,inventoryId,movementId,values,revision,author) {
  async function loadMovement() {
    const {rows:[movement]}=await query(`SELECT kind,quantity,event_id,notes,revision
      FROM crm.operation_movements WHERE inventory_id=$1 AND id=$2`,[inventoryId,movementId]);
    if (!movement) throw new OperationsError(404,'Movimentação não encontrada neste item.');
    if (movement.revision!==revision) {
      throw new OperationsError(409,'A movimentação foi atualizada. Recarregue o histórico e tente novamente.');
    }
    return movement;
  }

  const snapshot=await loadMovement();
  const eventIds=[...new Set([snapshot.event_id,values.event_id].filter(id=>id!==null))].sort((a,b)=>a-b);
  const events=new Map();
  // Event mutations and stock creation both acquire the event lock before the inventory lock.
  for (const id of eventIds) events.set(id,await loadEvent(query,id));
  const {rows:[stock]}=await query('SELECT quantity,reserved FROM crm.operation_inventory WHERE id=$1 FOR UPDATE',[inventoryId]);
  if (!stock) throw new OperationsError(404,'Item de estoque não encontrado.');

  const {revision:currentRevision,...current}=await loadMovement();
  if (values.kind===current.kind && values.notes===current.notes && values.event_id===current.event_id &&
      thousandths(values.quantity)===thousandths(current.quantity)) {
    return {id:movementId,revision:currentRevision};
  }
  const {rows:history}=await query(`SELECT id::text,kind,quantity,event_id
    FROM crm.operation_movements WHERE inventory_id=$1 ORDER BY operation_movements.id`,[inventoryId]);
  const totals=inventoryAfterEdit(stock,history,movementId,values,events);
  const {rows:[updated]}=await query(`UPDATE crm.operation_movements SET
    kind=$3,quantity=$4,event_id=$5,notes=$6,revision=revision+1
    WHERE inventory_id=$1 AND id=$2 RETURNING id::text,revision`,[
    inventoryId,movementId,values.kind,values.quantity,values.event_id,values.notes
  ]);
  await update(query,entities.inventory.table,inventoryId,totals);
  await query(`INSERT INTO crm.operation_movement_edits
    (movement_id,revision,edited_by,previous_values,new_values) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb)`,[
    movementId,updated.revision,author,JSON.stringify(current),JSON.stringify(values)
  ]);
  return updated;
}

async function stockHistory(query,id) {
  // Read the item, visible rows and all reservations from the same snapshot.
  const {rows:[result]}=await query(`SELECT
    jsonb_build_object('id',s.id,'quantity',s.quantity::text,'reserved',s.reserved::text,'unit',s.unit) AS stock,
    coalesce((
      SELECT jsonb_agg(to_jsonb(history) ORDER BY history.id::bigint DESC) FROM (
        SELECT m.id::text,m.event_id,e.name AS event_name,m.kind,m.quantity::text,m.notes,m.created_at,
          m.revision,edit.edited_at,edit.edited_by
        FROM crm.operation_movements m LEFT JOIN crm.operation_events e ON e.id=m.event_id
        LEFT JOIN crm.operation_movement_edits edit ON edit.movement_id=m.id AND edit.revision=m.revision
        WHERE m.inventory_id=s.id ORDER BY m.id DESC LIMIT 200
      ) history
    ),'[]'::jsonb) AS items,
    coalesce((
      SELECT jsonb_agg(to_jsonb(balance) ORDER BY balance.event_id) FROM (
        SELECT event_id,sum(CASE WHEN kind='reserve' THEN quantity ELSE -quantity END)::text AS quantity
        FROM crm.operation_movements WHERE inventory_id=s.id AND kind IN ('reserve','release','consume')
        GROUP BY event_id HAVING sum(CASE WHEN kind='reserve' THEN quantity ELSE -quantity END)>0
      ) balance
    ),'[]'::jsonb) AS reservations
    FROM crm.operation_inventory s WHERE s.id=$1`,[id]);
  if (!result) throw new OperationsError(404,'Item de estoque não encontrado.');
  return result;
}

async function createInventory(query,values,initial,ignoreConflict) {
  const record=await insert(query,'operation_inventory',values,ignoreConflict);
  if (record && Number(initial)>0) {
    await stockMovement(query,record.id,{
      kind:'entry',quantity:initial,event_id:null,request_id:randomUUID(),
      notes:values.source_id?'Saldo inicial importado do MeEventos':'Saldo inicial',
    });
  }
  return record;
}

const importPaths={venues:'eventlocation',inventory:'equipment',catalog:'products-services'};

function sourceText(value,limit) {
  if (typeof value!=='string' && typeof value!=='number') return '';
  return String(value).replaceAll('\0','').trim().slice(0,limit);
}

function sourceDecimal(value,scale) {
  const raw=sourceText(value,36).replace(/\s/g,'');
  const number=Number(raw.includes(',')?raw.replaceAll('.','').replace(',','.'):raw);
  if (!Number.isFinite(number) || number<0 || number>99999999999) return '0';
  return number.toFixed(scale);
}

function importValues(resource,row) {
  const source_id=sourceText(row?.id,100),name=sourceText(row?.nome,180);
  if (!source_id || !name) return null;
  if (resource==='venues') {
    return {source_id,name,address:[sourceText(row.endereco,240),sourceText(row.numero,30),
      sourceText(row.bairro,120)].filter(Boolean).join(', ').slice(0,300),
      city:sourceText(row.cidade,140),state:sourceText(row.estado,40),postal_code:sourceText(row.cep,24)};
  }
  if (resource==='inventory') {
    return {source_id,name,code:sourceText(row.codigo,100),category:sourceText(row.categoria,120),
      minimum:sourceDecimal(row.lembrete_estoque_minimo,3),cost:sourceDecimal(row.valor_de_custo,2),
      notes:sourceText(row.descricao,3000)};
  }
  return {source_id,name,category:sourceText(row.id_cat,120),cost:sourceDecimal(row.valorcusto,2),
    price:sourceDecimal(row.valor,2),description:sourceText(row.descricao,3000)};
}

async function importMeEventos(resource,read,transaction) {
  if (typeof read!=='function') throw new OperationsError(503,'Integração MeEventos indisponível.');
  const items=[],limit=100;
  const base='/api/v1/'+importPaths[resource];
  try {
    for (let page=1;page<=10;page++) {
      const data=await read(resource==='venues'?base:base+'?page='+page+'&limit='+limit);
      const rows=Array.isArray(data)?data:data?.data;
      if (!Array.isArray(rows)) throw new Error('Formato inválido');
      items.push(...rows);
      const pageCount=Number(data?.pagination?.total_page);
      if (resource==='venues' || (Number.isFinite(pageCount)?page>=pageCount:rows.length<limit)) break;
      if (page===10) throw new OperationsError(422,'O cadastro tem mais de 1.000 registros e excede o limite desta importação.');
    }
  } catch (error) {
    if (error instanceof OperationsError) throw error;
    throw new OperationsError(502,'Confira a conexão com o MeEventos na aba Integrações.');
  }

  return transaction(async client=>{
    const query=client.query.bind(client);
    // Reimportar só inclui fontes inéditas e preserva edições e saldos locais.
    let inserted=0;
    for (const row of items) {
      const values=importValues(resource,row);
      if (!values) continue;
      let record;
      if (resource==='venues') await query('SAVEPOINT import_venue');
      try {
        record=resource==='inventory'
          ? await createInventory(query,values,sourceDecimal(row.total_em_estoque,3),true)
          : await insert(query,entities[resource].table,values,true);
        if (resource==='venues') await query('RELEASE SAVEPOINT import_venue');
      } catch (error) {
        if (resource!=='venues' || !['23505','23514'].includes(error.code)) throw error;
        await query('ROLLBACK TO SAVEPOINT import_venue');
        await query('RELEASE SAVEPOINT import_venue');
      }
      if (record) inserted++;
    }
    return {inserted,skipped:items.length-inserted};
  });
}

async function bodyOf(req) {
  let size=0;
  const parts=[];
  for await (const part of req) {
    const chunk=Buffer.isBuffer(part)?part:Buffer.from(part);
    size+=chunk.length;
    if (size>16000) throw new OperationsError(413,'Solicitação muito longa.');
    parts.push(chunk);
  }
  try {
    const data=JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (data && typeof data==='object' && !Array.isArray(data)) return data;
  } catch {
    // A resposta é a mesma para JSON inválido e valores que não são objetos.
  }
  invalid('Dados inválidos.');
}

function allowWrite(req) {
  if (req.headers['sec-fetch-site']==='cross-site' ||
      req.headers['content-type']?.split(';')[0].trim().toLowerCase()!=='application/json') return false;
  if (!req.headers.origin) return true;
  try { return new URL(req.headers.origin).host===req.headers.host; }
  catch { return false; }
}

function reply(res,status,data) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}).end(JSON.stringify(data));
}

export async function handleOperations(req,res,{query,transaction,readMeEventos,authenticatedUsername}) {
  const path=req.url.split('?')[0],method=req.method;
  if (path!=='/api/operations' && !path.startsWith('/api/operations/')) return false;

  try {
    if (path==='/api/operations') {
      if (method!=='GET') throw new OperationsError(405,'Método inválido.');
      reply(res,200,await overview(query));
      return true;
    }

    const venueLink=/^\/api\/operations\/events\/(\d+)\/venue$/.exec(path);
    if (venueLink) {
      if (method!=='PATCH') throw new OperationsError(405,'Método inválido.');
      if (!allowWrite(req)) throw new OperationsError(403,'Origem ou formato inválido.');
      const id=identifier(venueLink[1],true),body=await bodyOf(req);
      const linked=await transaction(client=>linkEventVenue(client.query.bind(client),id,body));
      reply(res,200,linked);
      return true;
    }

    const partnerLink=/^\/api\/operations\/(?:(events|inventory)\/(\d+)\/partner|partners\/(\d+)\/company)$/.exec(path);
    if (partnerLink) {
      if (method!=='PATCH') throw new OperationsError(405,'Método inválido.');
      if (!allowWrite(req)) throw new OperationsError(403,'Origem ou formato inválido.');
      const resource=partnerLink[1] ?? 'partners';
      const id=identifier(partnerLink[2] ?? partnerLink[3],true),body=await bodyOf(req);
      const linked=await transaction(client=>linkPartnerReference(client.query.bind(client),resource,id,body));
      reply(res,200,linked);
      return true;
    }

    const movementEdit=/^\/api\/operations\/inventory\/(\d+)\/movements\/(\d+)$/.exec(path);
    if (movementEdit) {
      if (method!=='PATCH') throw new OperationsError(405,'Método inválido.');
      if (!allowWrite(req)) throw new OperationsError(403,'Origem ou formato inválido.');
      const user=authenticatedUsername?.(req);
      if (!user) throw new OperationsError(401,'Entre no CRM para editar movimentações.');
      const inventoryId=identifier(movementEdit[1],true),movementId=movementIdentifier(movementEdit[2]);
      const body=await bodyOf(req);
      if (!Number.isInteger(body.revision) || body.revision<0 || body.revision>2147483647) {
        invalid('Informe a revisão da movimentação.');
      }
      const values=movementFields(body);
      const updated=await transaction(client=>editStockMovement(
        client.query.bind(client),inventoryId,movementId,values,body.revision,user
      ));
      reply(res,200,updated);
      return true;
    }

    const entity=/^\/api\/operations\/(venues|partners|inventory|catalog|events)(?:\/(\d+))?$/.exec(path);
    const relation=/^\/api\/operations\/events\/(\d+)\/(items|expenses)(?:\/(\d+))?$/.exec(path);
    const movement=/^\/api\/operations\/inventory\/(\d+)\/movements$/.exec(path);
    const staffing=/^\/api\/operations\/events\/(\d+)\/staffing$/.exec(path);
    const source=/^\/api\/operations\/import\/(venues|inventory|catalog)$/.exec(path);
    if (!(entity || relation || movement || staffing || source)) {
      throw new OperationsError(404,'Recurso de operação não encontrado.');
    }

    if (entity?.[1]==='partners' && entity[2] && method==='GET') {
      reply(res,200,await partnerDetails(query,identifier(entity[2],true)));
      return true;
    }

    if (movement && method==='GET') {
      reply(res,200,await stockHistory(query,identifier(movement[1],true)));
      return true;
    }

    const id=identifier((entity || relation)?.[entity?2:3]);
    const allowed=id?(relation?['PUT','DELETE']:['PUT']):['POST'];
    if (!allowed.includes(method)) throw new OperationsError(405,'Método inválido.');
    if (!allowWrite(req)) throw new OperationsError(403,'Origem ou formato inválido.');
    const body=method==='DELETE'?{}:await bodyOf(req);
    let result;

    if (entity) {
      const resource=entity[1],spec=entities[resource],values=spec.values(body);
      if (resource==='venues') {
        const cep=values.postal_code.replace(/\D/g,'');
        if (!/^(?:\d{8})$/.test(cep)) invalid('Informe um CEP válido com 8 dígitos.');
        values.postal_code=cep.slice(0,5)+'-'+cep.slice(5);
        result=id?await update(query,spec.table,id,values):await insert(query,spec.table,values);
      } else if (resource==='events') {
        result=await transaction(client=>saveEvent(client.query.bind(client),id,values));
      } else if (resource==='inventory' && !id) {
        const initial=quantity(body.initial_quantity,'saldo inicial');
        result=await transaction(client=>createInventory(client.query.bind(client),values,initial,false));
      } else {
        result=id?await update(query,spec.table,id,values):await insert(query,spec.table,values);
      }
    } else if (relation) {
      const owner=identifier(relation[1],true),spec=entities[relation[2]];
      result=await transaction(async client=>{
        const write=client.query.bind(client);
        const event=await loadEvent(write,owner);
        if(id && event.confirmed_estimated_cost!=null && relation[2]==='expenses'){
          const {rows:[forecast]}=await write(`SELECT amount FROM crm.operation_expenses
            WHERE id=$1 AND event_id=$2 AND kind='expense' AND sale_forecast AND status='planned'`,[id,owner]);
          if(forecast && (method==='DELETE'||body.kind!=='expense'||
            (body.status==='planned'&&Number(body.amount)!==Number(forecast.amount)))){
            throw new OperationsError(409,'Ajuste a previsão na ficha de produção ou selecione Realizado para registrar um pagamento.');
          }
        }
        let changed;
        if (method==='DELETE') {
          const deleted=await write('DELETE FROM crm.'+spec.table+' WHERE id=$1 AND event_id=$2 RETURNING id',[id,owner]);
          if (!deleted.rowCount) throw new OperationsError(404,'Registro não encontrado.');
          changed=deleted.rows[0];
        } else {
          const values=spec.values(body);
          changed=id?await update(write,spec.table,id,values,owner):await insert(write,spec.table,{...values,event_id:owner});
        }
        if(event.status==='confirmed'&&event.confirmed_estimated_cost!=null){
          const {rows}=await write('SELECT * FROM ('+eventReadSql+') priced WHERE id=$1',[owner]);
          const planned=(await applyEventProduction(write,rows)).get(owner);
          await syncProductionForecast(write,owner,planned);
        }
        return changed;
      });
    } else if (movement) {
      const inventory=identifier(movement[1],true),values=movementValues(body);
      result=await transaction(client=>stockMovement(client.query.bind(client),inventory,values));
    } else if (staffing) {
      const event=identifier(staffing[1],true);
      result=await transaction(client=>createStaffing(client.query.bind(client),event));
    } else {
      result=await importMeEventos(source[1],readMeEventos,transaction);
    }
    reply(res,source || id?200:201,result);
  } catch (error) {
    if (error instanceof OperationsError) reply(res,error.status,{error:error.message});
    else if (error.code==='42P01') reply(res,503,{error:'A estrutura de operação ainda precisa ser instalada no banco de dados.'});
    else if (error.code==='23503') reply(res,404,{error:'Um dos registros vinculados não está disponível.'});
    else if (error.code==='23505') reply(res,409,{error:error.constraint==='operation_events_one_deal'?'Esta oportunidade já tem um evento. Abra o evento existente em Gestão de Eventos.':error.constraint==='operation_venues_postal_unique'?'Já existe um local cadastrado com este CEP.':'Já existe um cadastro com esse código, referência ou vínculo.'});
    else if (error.code==='23514' || error.code==='22003') reply(res,400,{error:'Confira os valores informados.'});
    else throw error;
  }
  return true;
}
