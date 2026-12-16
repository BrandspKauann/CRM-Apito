import {classifyEvent,proposalTitle} from './event-types.mjs'

const lower=s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim()
const months='janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro'.split(' ')
export function schedule(p){
 const date=lower(p.data).replace(/^(?:dia |em |no dia )/,'')
 const br=date.match(/^(\d{1,2})[./-](\d{1,2})[./-](20\d\d)$/)
 const ext=date.match(/^(\d{1,2}) (?:de )?([a-z]+) (?:de )?(20\d\d)$/)
 const iso=date.match(/^(20\d\d)-(\d\d)-(\d\d)$/)
 const parts=br?[br[3],br[2],br[1]]:ext?[ext[3],months.indexOf(ext[2])+1,ext[1]]:iso?.slice(1)
 const hour=lower(p.horario).replace(/^(?:comeca |inicio |a partir )?(?:as |das )?/,'').match(/^([01]?\d|2[0-3])(?:h(?::?([0-5]\d))?|:([0-5]\d)| horas?)?$/)
 const length=lower(p.duracao).replace(/^(?:umas? |cerca de |aproximadamente )/,'')
 const h=length.match(/^(\d{1,2})\s*(?:h|horas?)(?:\s*(?:e )?(\d{1,2})\s*(?:min(?:utos?)?)?)?$/)
 const m=length.match(/^(\d{1,4})\s*min(?:utos?)?$/)
 const duration=h?Number(h[1])*60+Number(h[2]||0):Number(m?.[1])
 if(!parts||!hour||!duration||duration>1440||Number(h?.[2])>59)return {}
 const day=parts.map(n=>String(n).padStart(2,'0')).join('-')
 const start=day+'T'+hour[1].padStart(2,'0')+':'+(hour[2]||hour[3]||'00')
 const ms=Date.parse(start+'Z')
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,16)!==start)return {}
 return {startsAt:start,endsAt:new Date(ms+duration*60000).toISOString().slice(0,16)}
}

export function eventPlan(p,items,pricing,buildProduction){
 const date=[p.data,p.horario,p.duracao].filter(Boolean).join(' · ')
 const guests=lower(p.participantes).match(/^(\d{1,7})(?: (?:pessoas|convidados|participantes))?$/)
 const total=items.reduce((sum,item)=>sum+item.cents,0)/100
 const snapshot={
  source:'apitinho',test:true,title:proposalTitle(p),...classifyEvent(p.evento),
  client:p.nome||'',company:p.empresa||'',date,...schedule(p),
  guests:Number(guests?.[1])||null,venue:[p.local,p.cidade].filter(Boolean).join(' · '),
  scope:[p.servico,p.infraestrutura,p.participantes].filter(Boolean).join(' · '),
  conditions:'Simulação. Sinal de 40% e saldo até 10 dias antes do evento. Data e estrutura sujeitas a confirmação.',
  priceTable:'standard',adjustment:0,total,subtotal:total,
  items:items.map(({name,cents})=>({name,quantity:1,unitPrice:cents/100,total:cents/100,description:'',
   catalogId:pricing.find(r=>r.model.name===name)?.catalogId??null}))
 }
 // Some Excel services have no MeEventos product. Use temporary IDs only for the
 // shared calculation. Never persist a made-up catalog key in CRM records.
 const calc={...snapshot,items:snapshot.items.map((i,k)=>({...i,catalogId:k+1}))}
 const catalog=items.map(({name},k)=>({id:k+1,name,source_id:'model-'+name}))
 const models=pricing.map(({model})=>({...model,productIds:['model-'+model.name]}))
 return {snapshot,production:buildProduction(calc,catalog,models)}
}
