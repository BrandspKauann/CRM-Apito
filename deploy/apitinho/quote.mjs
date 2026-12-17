import {validCompany} from './event-types.mjs'
import {serviceName} from './services.mjs'
import {createHash} from 'node:crypto'
import {renderV9} from './v9.mjs'
import {durationMinutes,schedule} from './event-plan.mjs'
import {unanswered,needsCompany} from './turns.mjs'
const norm=s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9+]+/g,' ').trim()
// This module can prepare a document or decline to attach one. It does not
// select a conversational topic and never supplies a sentence to the client.
function companyReady(p){
  if(!needsCompany(p))return true
  return validCompany(p.empresa)
}
export function reviewAttachment(result){
  const p=result.profile
  const {action,caption}=result.dialogue||{}
  if(!['gerar','reenviar'].includes(action)||result.optOut||result.handoff||p.pauseQuote||!caption)return {reason:'envio_indisponivel'}
  if(/@|mail/i.test(p.canal||''))return {reason:'canal_diferente'}
  const missing=unanswered(p)
  if(missing.length)return {reason:'dados_pendentes',missing}
  if(!companyReady(p))return {reason:'empresa_pendente'}
  const name=serviceName(p.servico)
  if(!name)return {reason:'servico_sem_preco'}
  const sound=p.infraestrutura==='Cotar sonorização da Apito'
  if(!sound&&!['Sem sonorização da Apito','Som fornecido pelo local ou pelo cliente'].includes(p.infraestrutura))return {reason:'som_pendente'}
  const extra=p.segundaAtracao?serviceName(p.segundaAtracao):''
  if(p.segundaAtracao&&(!extra||extra===name||extra==='Sonorização'||name==='Sonorização'))return {reason:'revisar_composicao'}
  const mainMinutes=durationMinutes(p.duracao),extraMinutes=durationMinutes(p.duracaoSegunda)
  if(extra&&(!extraMinutes||!durationMinutes(p.duracaoEvento)||durationMinutes(p.duracaoEvento)<mainMinutes+extraMinutes))return {reason:'conferir_duracao_das_atracoes'}
  const window=schedule(p)
  if(!mainMinutes||!window.startsAt||!window.endsAt)return {reason:'conferir_horarios'}
  if(!/^[1-9]\d{0,6}(?: (?:pessoas|convidados|participantes))?$/i.test(String(p.participantes).trim()))return {reason:'conferir_participantes'}
  if(extra&&['Batucada','Folião','Estandarte','Passistas'].includes(extra)&&extraMinutes>60)return {reason:'duracao_incompativel',maximoMinutos:60}
  // A standard catalogue price must not silently cover a longer performance.
  if(['Batucada','Folião','Estandarte','Passistas'].includes(name)){
    const minutes=durationMinutes(p.duracao)
    if(!minutes||minutes>60)return {reason:'duracao_incompativel',maximoMinutos:60}
  }
  const items=[name,...(extra?[extra]:[]),...(sound&&name!=='Sonorização'?['Sonorização']:[])].map(name=>({name}))
  return {attachment:{items,caption,action,previousSignature:p.sentQuote,profile:{...p,...(extra?{segundaAtracao:extra}:{}),canal:'WhatsApp'}}}
}

function signature(p,items,legacy=false){
  const keys=['evento','cidade','data','participantes','local','horario','duracao','infraestrutura','empresa']
  if(p.segundaAtracao)keys.push('duracaoSegunda','inicioEvento','duracaoEvento')
  const values=[items.map(({name,cents})=>({name,cents})),...keys.map(k=>norm(p[k])),norm('WhatsApp'),norm(p.objetivo)]
  if(!legacy&&!p.segundaAtracao&&(p.inicioEvento||p.duracaoEvento))values.push(schedule(p))
  return createHash('sha256').update(JSON.stringify(values)).digest('hex')
}
// O catálogo identifica os serviços. Somente o modelo do banco define a venda.
export function finalizeQuote(attachment,pricing,calculateProduction,originalItems=null){
  const {profile,action,previousSignature}=attachment
  const fail=code=>{throw Object.assign(new Error(code),{code})}
  const reuse=action==='reenviar'&&Array.isArray(originalItems)
  if(reuse&&originalItems.length!==attachment.items.length)fail('conferir_reenvio')
  const items=attachment.items.map(({name},i)=>{
    if(reuse){
      const prior=originalItems[i]
      const cents=prior.cents??Math.round(Number(prior.unitPrice)*100)
      if(prior.name!==name||!Number.isSafeInteger(cents)||cents<=0)fail('conferir_reenvio')
      return {name,cents}
    }
    const matches=pricing.filter(entry=>entry.model?.name===name&&entry.model.source==='upper')
    const model=matches[0]?.model
    if(matches.length!==1||model.review||!model.lines?.length)fail('revisar_composicao')
    const {planned}=calculateProduction(model)
    const cents=Math.round(planned.fullPrice*100)
    if(!planned.complete||!Number.isSafeInteger(cents)||cents<=0)fail('preco_indisponivel')
    const modelVersion=createHash('sha256').update(JSON.stringify(model)).digest('hex')
    return {name,cents,modelVersion}
  })
  let sentQuote=signature(profile,items)
  if(action==='reenviar'&&previousSignature&&sentQuote!==previousSignature){
    if(!reuse||signature(profile,items,true)!==previousSignature)fail('conferir_reenvio')
    sentQuote=previousSignature
  }
  if(sentQuote===previousSignature&&action!=='reenviar')fail('versao_ja_registrada')
  return {...attachment,items,profile:{...profile,sentQuote}}
}

export function planAttachment(result){
  return reviewAttachment(result).attachment||null
}

export function proposalCaption(caption,id){
  const steps='Para aprovar, toque em “Aceitar pelo WhatsApp” no PDF e envie a mensagem. Se o botão não abrir, responda ACEITO aqui. Para pedir ajustes, responda ALTERAÇÃO.'
  const intro=String(caption||'').trim()
  const suffix='\n\n'+steps+' Se tiver mais de uma proposta, inclua o código '+id+'.'
  return (intro&&Array.from(intro+suffix).length<=360?intro:'Aqui está sua proposta '+id+' 😊')+suffix
}

export async function quotePdf(p,items,id){
 if(!companyReady(p))throw Error('Informe o nome da empresa contratante')
 return renderV9(p,items,id)
}
