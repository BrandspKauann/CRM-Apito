// Strings from old WhatsApp histories. Fixtures only, never copied to the worker.
export const formatMenu = 'Quero acertar o formato com você! Está pensando em Batucada, Grupo de Samba, Banda Completa, Palestra ou Dinâmica com bateria?'
export const questions = {
  evento: 'Que tipo de evento você está planejando?',
  servico: 'Prefere uma dinâmica com bateria, uma palestra ou um show de samba?',
  cidade: 'Me conta, em qual cidade vai ser?',
  data: 'Já têm uma data em mente?',
  participantes: 'Quantas pessoas vão participar, mais ou menos?',
  local: 'Vocês já escolheram o lugar ou ainda estão procurando?',
  horario: 'E que horas vocês pensam em começar?',
  duracao: 'Quanto tempo vocês têm na programação?',
  infraestrutura: 'Quer incluir o som da Apito no orçamento?',
  empresa: 'A contratação é como pessoa física?',
  canal: 'Posso usar este WhatsApp para a proposta?'
}

import {planAttachment} from './quote.mjs'
// Project the attachment alongside the result for old callers. No generated questions.
export function coach(result){
  const attachment=planAttachment(result)
  return attachment?{...result,...attachment,reply:attachment.caption}:result
}
const normalize = s=>String(s||'').toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/[^a-z0-9]+/g,' ').trim()
const byCity = f=>/^v\d+$|^local-(?:guarulhos-|premium)/.test(f.id)
// Only admit numbers with a unit supported by the selected evidence.
// Conversions such as 120 min -> 2h are safe. A headcount cannot substantiate a duration.
function quantities(line) {
  const cleaned=normalize(line.replace(/(\d)\.(?=\d{3}\b)/g,'$1'))
  const out=[]
  for (const m of cleaned.matchAll(/\d+/g)){
    const suffix=cleaned.slice(m.index+m[0].length).replace(/^\s*(?:(?:a|ou|e|ate)\s+\d+\s*)?/,'')
    const value=+m[0]
    const hours=suffix.match(/^(?:h(?:oras?)?)\s*(\d{2})?\b/)
    if(hours)out.push('minutes:'+(60*value+Number(hours[1]||0)))
    else if(/^\b(?:minutos?|min)\b/.test(suffix))out.push('minutes:'+value)
    else if(/^(?:pessoas|participantes|convidados|colaboradores)\b/.test(suffix))out.push('people:'+value)
    else if(/^(?:integrantes|profissionais|instrutores|ritmistas|facilitadores|musicos)\b/.test(suffix))out.push('team:'+value)
    else if(/^naipes\b/.test(suffix))out.push('sections:'+value)
    else if(!/\d+h$/.test(cleaned.slice(0,m.index)))out.push('unknown:'+value)
  }
  return out
}
export function grounded(draft,ids,context,profile){
  if(!draft||draft.length>320 || !Array.isArray(ids) || !ids.length || /[?!<>@%$€£]|(?:https?:|www\.|\d{5,}|\d[,:]\d)/i.test(draft)) return false
  const cited=context.relevant.filter(f=>ids.includes(f.id))
  if(!cited.length || ids.some(id=>!cited.some(f=>f.id===id)))return false
  const v=normalize(draft)
  if(/\b(?:mil|reais|valor|custo|desconto|preco|tarifa|investimento|crm|banco de dados|planilha|orcamentos anteriores|contratos anteriores|meeventos|nunca fizemos|obrigatorio|minimo (?:e de|de|e \d)|maximo (?:e de|de|e \d)|no minimo|no maximo|sem limite|pelo menos|ja esta|sempre fazemos|fechado|com certeza)\b/.test(v))return false
  if(context.location && context.main==='dinamica' && !/percussao|bateria|instrumentos/.test(v))return false
  if(context.location && context.venues.length && (!cited.some(byCity)||!/(confer|consult|verific|checar|confirm|avali)/.test(v)))return false
  if(/\b(?:um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|vinte|trinta|sessenta|noventa) (?:horas?|minutos?|pessoas|integrantes)\b/.test(v))return false
  if(context.location && (/\b(?:por conta|responsabilidade|cabe ao|nao indicamos|nao recomendamos|nao escolhemos|nao podemos|nao fazemos|contratante|por sua conta)\b/.test(v)))return false
  if(context.location && /hotel|marriott|pullman|intercity|royal palm|resort/.test(v) && !cited.some(byCity))return false
  if(context.location && /guarulhos/.test(context.city) && Number(profile.participantes)>450 && /marriott/.test(v))return false
  if(context.location && /guarulhos/.test(context.city) && Number(profile.participantes)>650 && /pullman/.test(v))return false
  if(context.duration && context.main==='dinamica' && /^(nao ha|nao existe|nao temos|nao tenho)|minimo e maximo unico/.test(v))return false
  if(context.duration && !/\d|horas?|minutos?|tempo|duracao|intervalo|depende/.test(v))return false
  if(/\b(?:minimo|maximo)\b/.test(v) && !/(nao (?:ha|existe|temos|tenho)|precis|a confirmar|depende)/.test(v))return false
  if(cited.some(f=>/^(agenda|crm)-/.test(f.id)) && !/referencia|exemplo|programacao|historico/.test(v))return false
  const supported=new Set(cited.flatMap(f=>quantities(f.fact)))
  const count=normalize(profile.participantes).match(/\d+/)?.[0]
  if(count)supported.add('people:'+Number(count))
  return quantities(draft).every(n=>!n.startsWith('unknown')&&supported.has(n))
}
