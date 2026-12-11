const rates = ['km','night','meal','uplift'];
const counts = ['distance','nights','meals','fees'];
const lines = [
 ['km','distance','Deslocamento da van'],
 ['night','nights','Diárias de hospedagem'],
 ['meal','meals','Refeições'],
 ['uplift','fees','Reajuste de cachês']
];
class TravelError extends Error {
 constructor(message,status=400){super(message);this.status=status;}
}
export function travelInputs(body,includeCounts=true) {
 const city = typeof body?.city === 'string' ? body.city.trim() : '';
 if (!city || city.length>120) throw new TravelError('Informe a cidade ou região.');
 const result={city};
 for(const key of [...rates,...(includeCounts?counts:[])]) {
  const value=body[key];
  if (!['number','string'].includes(typeof value) || !/^\d{1,7}(\.\d{1,2})?$/.test(String(value)) || (key==='uplift' && Number(value)>1000)) throw new TravelError('Confira os valores e quantidades da tabela.');
  result[key]=Number(value);
 }
 return result;
}
export function travelLines(input) {
 return lines.map(([rate,count,title])=>{
  const extra=rate==='uplift';
  const quantity=extra?1:input[count];
  const cost=extra?Math.round(input.fees*100*input.uplift/100)/100:input[rate];
  return {kind:rate,name:title+' · '+input.city,quantity,cost};
 }).filter(item=>item.quantity>0 && item.cost>0);
}
export async function handleEventTravel(req,res,{query,transaction,json,sameOrigin,readJson}) {
 const match=/^\/api\/event-travel\/(rates|[1-9]\d{0,8})$/.exec(req.url.split('?')[0]);
 if(!match) return false;
 const send=(code,data)=>{json(res,code,data);return true;};
 const isRates=match[1]==='rates';
 const id=isRates?null:Number(match[1]);
 if(req.method==='GET') {
  const result=isRates
   ? await query('SELECT city,km,night,meal,uplift FROM crm.event_travel_rates ORDER BY city')
   : await query('SELECT inputs FROM crm.event_travel_plans WHERE event_id=$1',[id]);
  return send(200,isRates?{rates:result.rows}:{plan:result.rows[0]?.inputs??null});
 }
 if(req.method!=='PUT') return send(405,{error:'Método inválido.'});
 if(!sameOrigin(req) || !req.headers['content-type']?.startsWith('application/json')) return send(403,{error:'Origem ou formato inválido.'});
 const body=await readJson(req,res);
 if(body===undefined) return true;
 try {
  const input=travelInputs(body,!isRates);
  if(isRates) {
   await query(`INSERT INTO crm.event_travel_rates(city,km,night,meal,uplift) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (lower(trim(city))) DO UPDATE SET km=excluded.km,night=excluded.night,meal=excluded.meal,uplift=excluded.uplift`,
     [input.city,...rates.map(k=>input[k])]);
  } else {
   await transaction(async client=>{
    const event=await client.query('SELECT status FROM crm.operation_events WHERE id=$1 FOR UPDATE',[id]);
    if(!event.rowCount) throw new TravelError('Evento não encontrado.',404);
    if(['confirmed','completed','cancelled'].includes(event.rows[0].status)) throw new TravelError('O orçamento desse evento já foi encerrado.',409);
    const items=travelLines(input);
    await client.query('DELETE FROM crm.operation_items WHERE event_id=$1 AND travel_kind IS NOT NULL AND NOT (travel_kind=ANY($2::text[]))',[id,items.map(item=>item.kind)]);
    for (const item of items) {
     await client.query(`INSERT INTO crm.operation_items(event_id,travel_kind,name,quantity,unit_cost,unit_price)
       VALUES($1,$2,$3,$4,$5,0) ON CONFLICT(event_id,travel_kind) WHERE travel_kind IS NOT NULL
       DO UPDATE SET name=excluded.name, quantity=excluded.quantity, unit_cost=excluded.unit_cost`,[id,item.kind,item.name,item.quantity,item.cost]);
    }
    await client.query(`INSERT INTO crm.event_travel_plans(event_id,city,inputs) VALUES ($1,$2,$3)
      ON CONFLICT(event_id) DO UPDATE SET city=excluded.city,inputs=excluded.inputs,updated_at=now()`,[id,input.city,JSON.stringify(input)]);
   });
  }
  return send(200,{saved:true});
 } catch(error) {
  if(error instanceof TravelError) return send(error.status,{error:error.message});
  throw error;
 }
}
