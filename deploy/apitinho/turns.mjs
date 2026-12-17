import {classifyEvent} from './event-types.mjs'
export function needsCompany(p){
  return classifyEvent(p.evento).tipoEvento!=='Casamento'
}

// Used exclusively for the attachment. A field already supplied may still
// need clarification. No list here controls the next conversational turn.
export const quoteFields=['evento','servico','empresa','data','cidade','participantes','local','horario','duracao','infraestrutura']
export function unanswered(p){
  return quoteFields.filter(k=>(k!=='empresa'||(p.evento&&needsCompany(p)))&&!p[k])
}
