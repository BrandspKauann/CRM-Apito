import {classifyEvent} from './event-types.mjs'
// Short replies refer to the question actually delivered, not the next empty CRM field.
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
const followUps = {
  evento: 'Qual é a ocasião, por exemplo, um casamento ou uma convenção?',
  servico: 'Você procura música ao vivo, uma palestra ou uma atividade em grupo?',
  cidade: 'Qual é o município do evento?',
  data: 'Tem alguma previsão, mesmo que seja só o mês?',
  participantes: 'Qual é a estimativa de público?',
  local: 'Qual é o nome do espaço, se já tiverem escolhido?',
  horario: 'Por volta de que horas seria?',
  duracao: 'Tem uma estimativa em minutos ou horas?',
  infraestrutura: 'A Apito deve levar o equipamento de som?',
  empresa: 'Qual é o nome da empresa?',
  canal: 'Qual e-mail você prefere usar para receber a proposta?'
}
const legacy = {
  duracao:'Quanto tempo você quer que dure?',
  infraestrutura: 'O local já tem som ou você quer incluir a sonorização na proposta?',
  empresa: 'A contratação é particular ou para qual empresa?',
  canal: 'Posso usar este WhatsApp para a proposta ou você prefere indicar um e-mail?'
}
const labels = {
  evento:'a ocasião',servico:'a atividade',cidade:'a cidade',data:'a data',participantes:'o público estimado',
  local:'o local',horario:'o horário',duracao:'a duração',infraestrutura:'o som',empresa:'quem contrata',canal:'o canal de envio'
}
const fieldKeys=Object.keys(questions)
function knownOccasion(p){
  return !!classifyEvent(p.evento).evento
}
export function needsCompany(p){
  const {evento,tipoEvento}=classifyEvent(p.evento)
  const event=fold(evento)
  const product=fold(p.servico||'')
  if(!product || !evento)return false
  if(['Festa','Debutante','Casamento'].includes(tipoEvento))return false
  if(['Corporativo','Dinâmica / Team Building','Treinamentos'].includes(tipoEvento))return true
  return /\b(?:team building|trein|treinamento|corporativ[oa]|empresarial|lideranca|integracao de equipes?)\b/.test(product) || event==='workshop de lideranca'
}
export function unanswered(profile) {
  return fieldKeys.filter(k => (k!=='empresa'||needsCompany(profile)) && (k==='evento' ? !knownOccasion(profile) : !profile[k]))
}
export function previousTurn(history, profile) {
  const last = history.findLast(x=>x.role==='assistant')?.text?.trim() || ''
  for (const [kind,set] of [['direct',questions],['clarify',followUps],['legacy',legacy]]) {
    for (const [field,text] of Object.entries(set)) {
      if(last.endsWith(text)) return {field,kind}
    }
  }
  // Never attach an isolated yes/no to an unsent question or a different topic.
  return {field:fieldKeys.includes(profile?.pendente) ? profile.pendente : '',kind:'context'}
}

const soundText={
  incluir:'Cotar sonorização da Apito',
  dispensar:'Sem sonorização da Apito',
  local:'Som fornecido pelo local ou pelo cliente'
}
const positive=/^(?:sim|s|isso|isso mesmo|pode|claro|com certeza|pode ser|quero|pode incluir|inclui|por favor|pode sim|sim pode|sim quero)(?: sim| por favor)?$/
const negative=/^(?:n|nao|negativo|nao quero|nao precisa|dispenso|sem necessidade)(?: obrigado| obrigada| por favor)?$/
const undecided=/^(?:ainda )?(?:nao sei|nao sabemos|nao defini|nao definimos|indefinido|a definir|a confirmar|vou ver|depois eu vejo|prefiro nao informar|nao tenho certeza)(?: ainda)?$/
const bring=/^(?:sim |por favor )?(?:pode[m]? |quero que |preciso que )?(?:voces |vcs |a apito )?(?:traz|leva|trazer|levar|tragam|levem|trazem|levam|traga|leve)(?: o| a)?(?: som| equipamento| sonorizacao)?(?: de voces| de vcs| da apito| seu| seus)?(?: sim| mesmo| por favor)?$/
const existing=/^(?:(?:a gente|o local|o espaco|o salao|a casa|nos|eu) )?(?:ja )?(?:tem|temos|tenho|possui)(?: o| meu| seu)?(?: proprio)?(?: som| sonorizacao| equipamento)(?: proprio| propria| la)?$/
const companyLabel=/^(?:empresa|pj|pessoa juridica|corporativo|e uma empresa|uma empresa|para uma empresa)$/
const personalLabel=/^(?:pf|pessoa fisica|particular|e particular|em meu nome|pra mim|para mim|no meu nome|sou pessoa fisica|eu mesmo|eu mesma)$/
const viaWhats=/^(?:por |pelo |n?este |esse |nesse |no |pode ser (?:por |no |pelo )?)?(?:whatsapp|whats|zap|aqui|aqui mesmo|esse numero|este numero|nesse numero|neste numero|mesmo numero)(?: mesmo| sim)?$/
const mail=/\b[\w.+-]+@[\w.-]+\.\w+\b/
const fold=s=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()

// Interpret only bounded answers with evidence in the client's current batch.
// No value in this function can approve, send or change a recipient.
export function resolveTurn({turn,profile,prior,result,messages,incoming}) {
  const field=turn.field
  const raw=incoming.join(' ').trim()
  const text=fold(raw)
  const question=raw.includes('?')
  const direct=turn.kind==='direct'
  const yes=!question && positive.test(text)
  const no=!question && negative.test(text)
  const short=yes||no||undecided.test(text)
  const changedKeys=fieldKeys.filter(k=>profile[k] && profile[k]!==prior[k])
  if(short && !result.outroEvento) {
    for(const k of changedKeys)profile[k]=prior[k]||''
  }
  if(field && undecided.test(text) && !question) return {defer:true,handled:true}
  const aboutSound=field==='infraestrutura'
  const evidence=result.dados.infraestrutura?.trim()
  const supported=evidence && evidence.length<=90 && incoming.some(m=>m.toLowerCase().includes(evidence.toLowerCase()))
  let sound=''
  if (!question && aboutSound && turn.kind!=='context') {
    if (/^(?:(?:o local|o salao|la) )?nao (?:tem|temos|tenho)(?: som| sonorizacao)?$/.test(text)) {
      profile.infraestrutura=prior.infraestrutura||''
      return {handled:true}
    }
    if (bring.test(text) || /^(?:o )?(?:de vcs|de voces|da apito|o de vcs|o de voces|o da apito|com som|inclui o som)$/.test(text)) sound='incluir'
    else if (existing.test(text) || /^(?:ja tem|tem sim|ja temos|o nosso|o meu|nosso|do local)$/.test(text)) sound='local'
    else if ((direct || turn.kind==='clarify') && (yes||no)) sound=yes?'incluir':'dispensar'
    else if (turn.kind==='legacy' && (yes||no)) return {handled:true}
  }
  // Free-form paraphrases must have an explicit, verifiable phrase in this turn.
  if (!sound && supported && Object.hasOwn(soundText,result.som) && !short &&
      (aboutSound || /\b(som|sonorizacao|audio|caixas de som)\b/.test(text)) &&
      (!question || !raw.endsWith('?') || /\b(quero|preciso|ja temos|ja tem)\b/.test(text))) sound=result.som
  if (sound) {
    profile.infraestrutura=soundText[sound]
    return {handled:true,sound}
  }
  if (!result.outroEvento && (aboutSound || profile.infraestrutura!==prior.infraestrutura)) {
    if (question || result.som==='ambiguo' || result.som==='nao_mencionado' || /^(?:nao tem|nao temos|nao sei|sim|nao|tem|pode ser)$/.test(text))
      profile.infraestrutura=prior.infraestrutura||''
  }
  if (field==='empresa' && !question) {
    if (turn.kind==='clarify' && (yes||no)) {profile.empresa='';return {handled:true,defer:true}}
    if ((yes && direct)||personalLabel.test(text)) {profile.empresa='Pessoa física';return {handled:true}}
    if ((no && direct)||companyLabel.test(text)) {profile.empresa='';return {handled:true}}
  }
  if (field==='canal' && !question) {
    const email=messages.join(' ').match(mail)?.[0]
    if(email && email.length<=90) {profile.canal=email;return {handled:true}}
    if (viaWhats.test(text)||(yes && direct)) {profile.canal='WhatsApp';return {handled:true}}
    if (no || /^(?:por )?e ?mail$/.test(text)) {profile.canal='';return {handled:true}}
  }
  if (field && short && turn.kind!=='context') return {handled:true}
  return {handled:false}
}

export function planQuestion(profile,turn,prior,{defer=false}={}) {
  const empty=unanswered(profile)
  const deferred=new Set(empty.filter(k=>prior.adiados?.includes(k)))
  const same=turn.field && empty.includes(turn.field)
  if (same && (defer || turn.kind==='clarify')) deferred.add(turn.field)
  const next=empty.find(k=>!deferred.has(k))
  profile.adiados=Array.from(deferred)
  profile.pendente=next||''
  if(!next) {
    if(!empty.length)return null
    return 'Deixo em aberto '+empty.map(k=>labels[k]).join(', ')+'. Quando tiver esses dados, pode me passar por aqui.'
  }
  const retry=next===turn.field && turn.kind!=='context'
  return retry?followUps[next]:questions[next]
}
