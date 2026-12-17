// A proposta assinada é imutável. Esta composição é exclusiva da produção.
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
    const planned=lines.find(line=>line.category==='staff'&&!line.id.startsWith('convite-')&&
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
