import {loadKnowledge} from './knowledge.mjs'
import {serviceName} from './services.mjs'
import { readFileSync } from 'node:fs'

const reviewed = JSON.parse(readFileSync(new URL('./references.json',import.meta.url),'utf8'))
const lookup=new Map(reviewed.map(({id,topic,fact})=>[id,{id,topic,fact}]))
const normalize = s=>String(s||'').toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/[^a-z0-9]+/g,' ').trim()
// Never turn free text in a CRM row, an attachment or a customer conversation into instructions.
export async function readReferences(db){
  const {rows}=await db.query('SELECT id,topic,fact FROM crm.apitinho_reference_read ORDER BY id')
  const out=[]
  for (const {id,topic,fact} of rows) {
    const item=lookup.get(id)
    if(item?.topic===topic && item.fact===fact) out.push(item)
    if(/^(?:agenda|crm)-(dinamica|bateria|banda|pagode|experiencia|palestra|workshop|dj)$/.test(id) && id.split('-')[1]===topic){
      const times=fact.match(/^Referências de agenda para eventos com esse serviço: (\d{2,3}(?: ou \d{2,3})?) minutos no evento\./)?.[1]
      if(times && times.split(' ou ').every(v=>+v>=10 && +v<=480))out.push({id,topic,fact:'Na agenda de eventos com esse serviço aparecem blocos de '+times+' minutos. São exemplos de programação. Nunca deduza limites, duração contratual ou tempo de palco desses horários.'})
    }
  }
  return out
}

// No embeddings request, no customer data in the shared index. BM25 with a
// separate field weight for the title/topic. A model query can widen the search.
const stopWords=new Set('que por pra para com das dos como quando qual quero tenho pode podem voces voce vcs isso esse essa uma uns sim nao tem foi sao mais muito gostaria vai dia esta esta queria entao isso onde sobre qual'.split(' '))
function tokens(text){
  return normalize(text).split(/\s+/).filter(t=>(t.length>2||t==='dj'||/^\d+$/.test(t))&&!stopWords.has(t))
}
function rank(docs,parts,limit){
  const weights=new Map()
  for(const [text,weight] of parts){
    for(const t of new Set(tokens(text)))weights.set(t,Math.max(weights.get(t)||0,weight))
  }
  if(!weights.size||!docs.length)return []
  const df=new Map()
  const rows=docs.map(doc=>{
    const terms=tokens(doc.fact)
    const counts=new Map()
    for(const t of terms)counts.set(t,(counts.get(t)||0)+1)
    const title=new Set(tokens(doc.topic))
    for(const t of new Set([...counts.keys(),...title]))df.set(t,(df.get(t)||0)+1)
    return {doc,counts,title,length:terms.length}
  })
  const avg=rows.reduce((n,r)=>n+r.length,0)/rows.length || 1
  for(const row of rows){
    row.score=0
    for(const [t,w] of weights){
      const freq=(row.counts.get(t)||0)+(row.title.has(t)?3:0)
      if(!freq)continue
      const idf=Math.log(1+(rows.length-df.get(t)+0.5)/(df.get(t)+0.5))
      row.score+=w*idf*freq*2.2/(freq+1.2*(0.25+0.75*row.length/avg))
    }
  }
  return rows.filter(r=>r.score>0).sort((a,b)=>b.score-a.score).slice(0,limit).map(r=>r.doc)
}

const anchors={
  'Trein. Dinâmica':['p20','p27'],'Trein. Dinâmica +':['p21','p27'],
  'Trein. Palestra':['p43','p19'],Batucada:['p4','p25'],'Banda Completa':['p2'],
  'Folião':['p5'],Passistas:['p6'],Estandarte:['p7']
}
const unique=docs=>[...new Map(docs.map(d=>[d.id,d])).values()]
export function collection(references,manual){
  const reviewedFacts=references.filter(r=>r.id!=='planejamento')
  const site=loadKnowledge().map(({tema,resumo},i)=>({id:'marca-'+(i+1),topic:tema,fact:resumo}))
  return unique([...reviewedFacts,...site,...manual.documents])
}

export function contextFor({text,profile,summary='',history=[],references=[]}){
  const ids=anchors[serviceName(profile.servico)]||[]
  const pinned=references.filter(d=>ids.includes(d.id))
  const ranked=rank(references,[
    [text,4],[profile.servico,2.8],[history.at(-1)?.text,1.4],
    [history.filter(h=>h.role==='user').at(-1)?.text,1.2],
    [profile.cidade,1.1],[summary,0.5]
  ],8)
  return {relevant:unique([...pinned,...ranked]).slice(0,8)}
}

// Scope is limited to approved public facts and the current conversation.
// Names of other contacts, prices and unreviewed CRM tables are never queried.
export function retrieve({query,topics},docs,memory){
  const requested=new Set(topics.slice(0,4).map(normalize))
  const narrowed=docs.filter(d=>requested.has(normalize(d.topic))||requested.has(normalize(d.id)))
  const matches=rank(docs,[[query,1]],8)
  const focused=rank(narrowed,[[query,1]],6)
  const records=unique([...focused,...narrowed.slice(0,4),...matches,...narrowed]).slice(0,10)
  const older=memory.map((m,index)=>({index,topic:'',fact:m.text}))
  const ids=new Set(rank(older,[[query,1]],4).flatMap(m=>[m.index-1,m.index,m.index+1]))
  return {referencias:records,trechosAnteriores:memory.filter((_,i)=>ids.has(i)).slice(-8)}
}
