// A proposta assinada é imutável. Esta composição é exclusiva da produção.
export function seedForEvent(row) {
  const items=(row.items||[]).map(i=>({id:'item-'+i.id,name:i.name,category:i.inventory_id?'material':'other',
    quantity:Number(i.quantity),unitCost:Number(i.unit_cost),unitPrice:Number(i.unit_price)}));
  const expenses=(row.expenses||[]).filter(i=>i.kind==='expense' && i.status==='planned' && !i.sale_forecast)
    .map(i=>({id:'expense-'+i.id,name:i.description,category:'other',quantity:1,unitCost:Number(i.amount)}));
  return {lines:[...items,...expenses],term:'full',warnings:[],
    rates:{agency:0,equipment:0,commission:Number(row.commission_percent),tax:Number(row.tax_percent),cash:0,days30:0,days60:0,days90:0}};
}

// Chamado na transação que já bloqueou operation_events. Uma ficha incompleta
// não substitui a última previsão válida. Receita e baixas não são regravadas.
export async function syncProductionForecast(query,eventId,planned) {
  if(!planned?.complete || !Number.isFinite(planned.totalCost) || planned.totalCost<0)return;
  await query(`WITH balance AS (
      SELECT c.event_id,
        min(x.id) FILTER (WHERE x.sale_forecast AND x.status='planned') AS managed_id,
        $2::numeric-coalesce(sum(x.amount) FILTER (WHERE NOT x.sale_forecast OR x.status='realized'),0) AS remaining
      FROM crm.operation_sale_confirmations c
      JOIN crm.operation_events e ON e.id=c.event_id AND e.status IN ('confirmed','completed')
      LEFT JOIN crm.operation_expenses x ON x.event_id=c.event_id AND x.kind='expense'
      WHERE c.event_id=$1 GROUP BY c.event_id
    ), removed AS (
      DELETE FROM crm.operation_expenses x USING balance b
      WHERE x.event_id=b.event_id AND x.kind='expense' AND x.sale_forecast AND x.status='planned'
        AND (b.remaining<=0 OR x.id<>b.managed_id)
    ), adjusted AS (
      UPDATE crm.operation_expenses x SET amount=b.remaining FROM balance b
      WHERE x.id=b.managed_id AND x.sale_forecast AND x.status='planned'
        AND b.remaining>0 AND x.amount<>b.remaining
    )
    INSERT INTO crm.operation_expenses(event_id,kind,status,description,category,amount,sale_forecast)
    SELECT event_id,'expense','planned','Custos previstos do evento','Produção',remaining,true
    FROM balance WHERE remaining>0 AND managed_id IS NULL`,[eventId,planned.totalCost]);
}

export async function confirmedFees(query,ids){
  const result=new Map();
  if(!ids.length)return result;
  const {rows}=await query(`SELECT r.event_id AS sid,r.name AS role,a.id,c.name,i.fee::float AS fee
    FROM crm.staffing_roles r JOIN crm.staffing_assignments a ON a.role_id=r.id
    JOIN crm.event_invitations i ON i.assignment_id=a.id JOIN brain.contacts c ON c.id=a.contact_id
    WHERE r.event_id=ANY($1::int[]) AND a.status='confirmed' ORDER BY a.id`,[ids]);
  for(const row of rows){
    if(!result.has(row.sid))result.set(row.sid,[]);
    result.get(row.sid).push(row);
  }
  return result;
}

const roleName=name=>String(name).split(' — ').at(-1).trim().slice(0,120).toLowerCase();
export function withEventCosts(model,fees=[],expenses=[]){
  const lines=(model.lines||[]).map(line=>({...line,category:line.category==='cast'?'staff':line.category}));
  for(const member of fees){
    const id='convite-'+member.id;
    const saved=lines.find(line=>line.id===id);
    if(saved)continue; // Uma edição manual posterior é preservada.
    const planned=lines.find(line=>line.category==='staff'&&!String(line.id).startsWith('convite-')&&
      roleName(line.name)===roleName(member.role)&&line.quantity>0);
    if(planned)planned.quantity=Number(planned.quantity)-1;
    const individual={id,category:'staff',name:(member.role+' · '+member.name).slice(0,300),
      feeBase:planned?.feeBase||'',quantity:1,unitCost:Number(member.fee),unitPrice:planned?.unitPrice??null,
      actualQuantity:null,actualUnitCost:null};
    // Ao desdobrar uma previsão já realizada, transfere uma unidade em vez de duplicar o realizado.
    if(planned?.actualQuantity>0){
      individual.actualQuantity=1;
      individual.actualUnitCost=planned.actualUnitCost;
      planned.actualQuantity=Number(planned.actualQuantity)-1;
    }
    lines.push(individual);
  }
  const extras=new Map(lines.filter(l=>/^expense-\d+$/.test(l.id)).map(l=>[l.id,l]));
  const retained=lines.filter(l=>!extras.has(l.id));
  for(const item of expenses){
    if(item.kind!=='expense'||item.sale_forecast)continue;
    const id='expense-'+item.id,prior=extras.get(id),real=item.status==='realized';
    const line={...prior,id,category:'other',name:item.description,feeBase:'none',
      quantity:real?(prior?.quantity??0):1,unitCost:real?(prior?.unitCost??0):Number(item.amount),
      actualQuantity:real?1:prior?.actualQuantity??null,actualUnitCost:real?Number(item.amount):prior?.actualUnitCost??null};
    retained.push(line);
  }
  return {...model,lines:retained};
}
