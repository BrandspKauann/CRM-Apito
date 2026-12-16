import {serviceName,formatMenu} from './services.mjs'
import {createHash} from 'node:crypto'
import prices from './prices.json' with {type:'json'}
import {renderV9} from './v9.mjs'
import {classifyEvent} from './event-types.mjs'
import {questions,unanswered,needsCompany} from './turns.mjs'
const norm=s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9+]+/g,' ').trim()
const labels={evento:'qual é a ocasião',data:'a data',participantes:'quantas pessoas vão participar',cidade:'a cidade',local:'o espaço',horario:'o horário de início',duracao:'a duração',empresa:'o nome da empresa'}
const priority=['evento','empresa','data','participantes','cidade','local','horario','duracao']
function contractor(value){
 const v=norm(value)
 if(/^(?:(?:e |sou |para |pra )?(?:pf|pessoa fisica|particular)|em meu nome|no meu nome)$/.test(v))return 'Pessoa física'
 if(!/[a-z]/.test(v)||/^(?:(?:e |eh |para |pra |a |minha |nossa |uma |da |de |evento |festa |do |um |contratacao |por |via )*(?:empresa|firma|pj|cnpj|pessoa juridica|corporativ[oa]|empresarial|cliente|agencia|companhia)|sim|nao|ok|isso|a definir|nao sei.*|ainda nao.*|a confirmar|indefinido|nao informad[oa]|a combinar|sem nome|depois|nao tenho.*)$/.test(v))return ''
 return value.trim()
}
export function coach(r,history,messages,prior={}){
 const p=r.profile
 if(p)Object.assign(p,classifyEvent(p.evento))
 if(p&&prior?.sentQuote)p.sentQuote=prior.sentQuote
 if(p&&/\b(?:nao (?:quero|envie|mande|preciso)|sem) (?:mais )?(?:de |a |o )?(?:proposta|pdf|orcamento)\b/.test(norm(messages.join(' '))))p.pauseQuote=true
 else if(p&&prior?.pauseQuote&&!/(?:quero|mande|envie|pode mandar|pode enviar).*?(?:proposta|pdf|orcamento)/.test(norm(messages.join(' '))))p.pauseQuote=true
 if(!p||r.optOut||r.intent==='humano'||!['qualificacao','confirmacao','qualificado'].includes(r.intent))return r
 p.empresa=contractor(p.empresa)
 const missing=unanswered(p).filter(k=>k!=='canal')
 const tell=reply=>({...r,reply,handoff:false,intent:'qualificacao'})
 if(p.pauseQuote)return tell('Tudo bem, deixo o envio em pausa. Se quiser retomar, é só pedir a proposta.')
 if(!p.servico){
   if(p.pendente==='servico'&&r.intent==='qualificacao')return r
   return tell('Pra eu imaginar esse momento com você, me conta qual é a ocasião e se prefere um show, uma palestra ou uma dinâmica musical?')
 }
 const recent=history.filter(h=>h.role==='assistant').slice(-3).map(h=>h.text).join(' ')
 const soft=/reclam|urgente|triste|luto|problema|cancel/i.test(messages.join(' '))||/\p{Extended_Pictographic}/u.test(recent)?'':' 😊'
 const ask=(field,reply)=>{p.pendente=field;p.aguardandoConfirmacao=false;return tell(reply)}
 if(missing.length){
   const bundle=priority.filter(k=>missing.includes(k)&&!p.adiados?.includes(k)).slice(0,3)
   if(bundle.length){
     const k=bundle[0]
     const text=new Intl.ListFormat('pt-BR').format(bundle.map(key=>key==='empresa'?'o nome da empresa':labels[key]))
     const intro={evento:'Quero entender o clima que vocês imaginam',data:'Adorei a ideia, vamos planejar juntos',participantes:'Quero pensar em algo que envolva todo mundo',cidade:'Vamos pensar no espaço também',local:'Quero que todo mundo fique à vontade',horario:'Vamos encaixar tudo na programação',duracao:'Falta pouquinho pra montar sua proposta',empresa:'Vamos personalizar a proposta pra vocês'}
     const prefix=recent.includes(intro[k])?'Pode ser uma estimativa também':intro[k]
     const prompt=bundle.length===1?(k==='empresa'?'Qual é o nome da empresa?':questions[k]):'Me conta '+text+'?'
     const lead=prior?.participantes!==p.participantes&&/^\d{1,5}$/.test(p.participantes)&&k==='cidade'?'Já anotei o grupo de '+p.participantes+' pessoas':prefix
     return ask(k,lead+'!'+soft+' '+prompt)
   }
   if(missing.includes('infraestrutura'))return ask('infraestrutura','Só pra eu acertar a parte do áudio com você!'+soft+' '+questions.infraestrutura)
   return tell('Podemos deixar esses detalhes em aberto por enquanto. Quando souber, me conta '+new Intl.ListFormat('pt-BR').format(missing.map(k=>labels[k]))+'?')
 }
 p.aguardandoConfirmacao=false
 if(/@|mail/i.test(p.canal||''))return tell('Tudo bem, deixo o envio pelo WhatsApp em pausa.')
 const name=serviceName(p.servico)
 if(!name||!prices[name]){
   p.pedidoServico=p.servico
   p.servico=''
   if(recent.includes(formatMenu)||prior?.pedidoServico){
     return ask('servico','Anotei o seu pedido. Preciso confirmar o formato antes de fechar o valor.')
   }
   return ask('servico',formatMenu)
 }
 p.canal='WhatsApp'
 if(!['Cotar sonorização da Apito','Sem sonorização da Apito','Som fornecido pelo local ou pelo cliente'].includes(p.infraestrutura)){
   p.infraestrutura=''
   return ask('infraestrutura','Pra deixar o valor certinho, '+questions.infraestrutura.toLowerCase())
 }
 const sound=p.infraestrutura==='Cotar sonorização da Apito'&&name!=='Sonorização'
 const items=[name,...(sound?['Sonorização']:[])].map(n=>({name:n,cents:prices[n].cents}))
 const key=createHash('sha256').update(JSON.stringify([items,...Object.keys(questions).filter(k=>k!=='servico').map(k=>norm(p[k])),norm(p.objetivo)])).digest('hex')
 if(p.sentQuote===key&&!/reenvi|de novo|novamente/.test(norm(messages.join(' '))))return tell('Preparei essa versão pra você. Quer ajustar algum detalhe ou receber o PDF de novo?')
 p.sentQuote=key
 p.pendente=''
 return {...r,items,intent:'qualificado',handoff:false,reply:'Preparei sua proposta com carinho! Segue o PDF com os valores de referência e os detalhes do evento.'}
}

export async function quotePdf(p,items,id){
 if(needsCompany(p)&&!contractor(p.empresa))throw Error('Informe a empresa contratante ou indique contratação particular')
 return renderV9(p,items,id)
}
