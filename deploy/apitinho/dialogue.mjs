import {classifyEvent} from './event-types.mjs'
import {displayService,serviceName} from './services.mjs'

// The model sees the CRM's latest facts, not technical IDs, keys or a synthetic script.
export const fields=['empresa','cidade','data','participantes','cargo','objetivo','duracao',
  'orcamento','origem','local','publico','horario','inicioEvento','duracaoEvento','duracaoSegunda','canal']
const sounds={incluir:'Cotar sonorização da Apito',dispensar:'Sem sonorização da Apito',local:'Som fornecido pelo local ou pelo cliente'}
export const soundChoices=['manter','esclarecer',...Object.keys(sounds)]

export function clean(value){
  return typeof value==='string'?value.normalize('NFKC').replace(/[\p{C}\s]+/gu,' ')
    .replace(/\b(?:sk-|Bearer\s+)[A-Za-z0-9_.-]{10,}/gi,'[sigiloso]')
    .replace(/\b(?:senha|token|chave de api|api key)\b\s*(?:[=:]|[ée])?\s*\S+/gi,'[sigiloso]')
    .replace(/\b[\w.+-]+@[\w.-]+\.\w+\b/g,'[email]')
    .replace(/(?:\+?\d[\s().-]*){10,}/g,'[número] ').trim():''
}
export function publicFacts(profile){
  const entries=[...fields,'segundaAtracao','contratacao','evento','servico','infraestrutura','pedidoServico']
    .map(k=>[k,clean(Number.isFinite(profile[k])?String(profile[k]):profile[k]).slice(0,100)]).filter(([,v])=>v)
  return Object.fromEntries(entries)
}

export function mergeFacts(previous,decision){
  // Only explicit deltas can change previously collected fields.
  const saved=decision.outroEvento?{}:previous
  const profile={...publicFacts(saved),nome:previous.nome||'',iniciado:true}
  if(['empresarial','particular','esclarecer'].includes(decision.contratacao)){
    profile.contratacao=decision.contratacao
  }
  if(saved.quoteJourney)profile.quoteJourney=saved.quoteJourney
  if(saved.sentQuote)profile.sentQuote=saved.sentQuote
  if(saved.pauseQuote)profile.pauseQuote=true
  if(saved.canal?.includes('@'))profile.canal=saved.canal
  for(const {campo,valor} of decision.alteracoes){
    if(!fields.includes(campo))continue
    const value=clean(valor)
    if(value.length>100 || /\[(sigiloso|número|email)\]|[<>{}]/.test(value))continue
    if(value)profile[campo]=value
    else delete profile[campo]
  }
  // Keep the attraction duration usable by the event scheduler for legacy profiles.
  if(profile.duracao)profile.duracao=profile.duracao.replace(/^(\d+\s*minutos?) (?:reservad[oa]s?|destinad[oa]s?) (?:para|à) .+$/iu,'$1')
  const occasion=decision.ocasiao==='manter'?profile.evento:decision.ocasiao
  Object.assign(profile,classifyEvent(occasion))
  if(serviceName(decision.selecao)){
    profile.servico=displayService(decision.selecao)
    delete profile.pedidoServico
  }else if(['recusado','fora_catalogo','esclarecer'].includes(decision.selecao)){
    delete profile.servico
    profile.pedidoServico=clean(decision.pedidoServico).slice(0,90)
  }
  if(decision.segundaAtracao==='nenhuma'){
    delete profile.segundaAtracao
    delete profile.duracaoSegunda
  }else if(decision.segundaAtracao==='esclarecer'||serviceName(decision.segundaAtracao)){
    profile.segundaAtracao=decision.segundaAtracao
  }
  if(Object.hasOwn(sounds,decision.som))profile.infraestrutura=sounds[decision.som]
  if(decision.som==='esclarecer')delete profile.infraestrutura
  if(decision.proposta==='pausar')profile.pauseQuote=true
  if(decision.retomarProposta)delete profile.pauseQuote
  return profile
}
