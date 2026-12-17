import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises'
import {execFile} from 'node:child_process'
import {request} from 'node:http'
import {promisify} from 'node:util'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {proposalTitle} from './event-types.mjs'
import {schedule,durationMinutes} from './event-plan.mjs'
const template=await readFile(new URL('./v9.html',import.meta.url),'utf8')
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const money=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
const images=JSON.parse(await readFile(new URL('./v9-assets.json',import.meta.url),'utf8'))
// Public-facing scope only. Based on reviewed 2026 formations, without costs.
const offerings={
 'Grupo de Samba':['Grupo de Samba','Voz, cavaquinho, violão, pandeiro e surdo ou tantã dão o ritmo da roda. O grupo alterna o canto dos músicos com refrões que os convidados podem acompanhar.','9 profissionais','Cantor, cavaquinista, violonista, dois percussionistas, produtor, técnico de som e luz, responsável pelas redes sociais e motorista.'],
 'Sonorização':['Sonorização','O sistema distribui o som para a plateia e permite que os artistas se ouçam no palco. A equipe faz a passagem de som antes do início.','3 profissionais','Técnico de som, assistente de palco e motorista.'],
 'Trein. Dinâmica':['Dinâmica / Team Building','O grupo se divide em naipes, aprende os instrumentos e monta uma bateria de escola de samba. A reflexão final conecta o ensaio ao trabalho em equipe.','Equipe de facilitação','Mestre de bateria, palestrante, instrutores, produção e apoio técnico. Inclui instrumentos para a vivência.'],
 'Trein. Dinâmica +':['Dinâmica / Team Building +','Os participantes formam uma bateria de escola de samba e apresentam o resultado com mestre-sala e porta-bandeira.','Equipe de facilitação','Mestre de bateria, palestrante, instrutores e produção. Inclui instrumentos e pavilhão personalizado.'],
 'Trein. Palestra':['Palestra com Música','Anselmo Xavier relaciona o trabalho de uma escola de samba a situações de liderança, comunicação e colaboração.','Equipe de facilitação','Palestrante, mestre de bateria, instrutores e equipe de produção.'],
 'Batucada':['Batucada','A batida dos tambores se junta ao cavaquinho e à voz do intérprete em uma apresentação de samba ao vivo.','Formação prevista','Intérprete, cavaquinho, ritmistas e equipe de produção.'],
 'Mini Passistas':['Mini Passistas','A dança das passistas acompanha os ritmos do samba em uma apresentação de formato compacto.','Formação prevista','Ritmistas, intérprete, cavaquinho e produção. Formação das passistas a confirmar.'],
 'Folião':['Folião','A bateria acompanha o canto do intérprete e a apresentação do casal de passistas.','Formação prevista','Intérprete, cavaquinho, ritmistas, passistas e produção.'],
 'Passistas':['Passistas','Coreografias de samba ao som da bateria, com interação entre os artistas e os convidados.','Formação prevista','Passistas, ritmistas, intérprete, cavaquinho e produção.'],
 'Estandarte':['Estandarte','A entrada do mestre-sala e da porta-bandeira apresenta o pavilhão ao som da bateria.','Formação prevista','Casal de mestre-sala e porta-bandeira, passistas, ritmistas, intérprete, cavaquinho e produção.'],
 'Banda de Samba':['Banda de Samba','A banda combina a voz do cantor com cordas, baixo e percussão para levar o samba à pista.','Formação prevista','Voz, baixo, violão, pandeiro, percussão, surdo ou tantã, bateria e cavaquinho.'],
 'Chorinho':['Chorinho','Flauta, bandolim e cordas dividem as melodias do choro brasileiro com a marcação do pandeiro.','Formação prevista','Violão, cavaquinho, flauta, bandolim e pandeiro, com equipe de apoio.'],
 'Banda Reduzida':['Banda Reduzida','Repertório ao vivo adaptado ao perfil do público e ao espaço disponível para a apresentação.','Formação prevista','Vozes, guitarra, teclado, baixo, bateria, direção musical e produção.'],
 'Banda Completa':['Banda Completa','A banda alterna vozes e arranjos de metais para acompanhar os diferentes momentos da festa.','Formação prevista','Vozes, metais, guitarra, baixo, teclado, bateria, percussão e direção musical.'],
 'Acústico':['Acústico','Uma apresentação de voz e violão com repertório escolhido para o clima do encontro.','Formação prevista','Cantor, violonista, direção musical, produção e apoio técnico.'],
 'Quarteto':['Quarteto','Show ao vivo com uma formação compacta e repertório alinhado à programação.','Formação prevista','Voz e instrumentistas com apoio de produção e equipe técnica.'],
 'Banda Marcial':['Banda Marcial','Os metais apresentam a melodia enquanto a percussão marca o andamento da apresentação.','Formação prevista','Trombone, saxofone, trompete, bumbo e caixa, com apoio de produção.'],
 'Animadores de Pista':['Animadores de Pista','Os dançarinos apresentam passos simples e convidam o público a acompanhar a coreografia.','Formação prevista','Quatro dançarinos e equipe de produção.']
}
function offer(name){
 return offerings[name]||[name,'Serviço previsto para a programação do evento.','Produção','A composição da equipe será confirmada com a produção.']
}
function pretty(name){return offer(name)[0]}
function dayInBrazil(){
 return new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo'}).format(new Date())
}
function offset(day,amount){
 const m=String(day).match(/^(\d\d?)[/.\-](\d\d?)[/.\-](20\d\d)$/)
 if(!m)return ''
 const date=new Date(Date.UTC(+m[3],+m[2]-1,+m[1]))
 if(date.getUTCDate()!==+m[1]||date.getUTCMonth()!==+m[2]-1)return ''
 date.setUTCDate(date.getUTCDate()+amount)
 return date.toLocaleDateString('pt-BR',{timeZone:'UTC'})
}
const tag=(name,value)=>'<'+name+'>'+esc(value)+'</'+name+'>'
const fact=(label,value,description)=>'<div class="fact">'+tag('small',label)+tag('b',value||'A confirmar')+(description?tag('small',description):'')+'</div>'
const people=value=>/^\d+$/.test(value)?value+(String(value)==='1'?' pessoa':' pessoas'):value
function card(item,p){
 const [,description,team,formation]=offer(item.name)
 const sound=item.name==='Sonorização'
 const duration=sound?'Produção técnica':item.name===p.segundaAtracao?p.duracaoSegunda:p.duracao
 return '<article class="option">'+tag('h3',pretty(item.name))+tag('strong',duration||'Duração a confirmar')+
 tag('p',description)+tag('strong',team)+tag('p',formation)+
 '<div class="price">'+money(item.cents)+'</div>'+tag('small','Incluído na proposta')+'</article>'
}
// Um único documento para todos os formatos e ocasiões. Preencher somente os
// dados da proposta. O portfólio institucional e as imagens ficam no V9.
export function v9Html(p,items,id,issued=dayInBrazil()){
 const event=proposalTitle(p)
 const {startsAt,endsAt}=schedule(p)
 const attractions=items.filter(item=>item.name!=='Sonorização')
 if(!startsAt||!endsAt||attractions.length>2||Boolean(p.segundaAtracao)!==(attractions.length===2)||
   (p.segundaAtracao&&attractions[1]?.name!==p.segundaAtracao))throw Error('Programação incompleta para o PDF')
 const total=items.reduce((n,i)=>n+i.cents,0),deposit=Math.round(total*.4)
 const day=startsAt.slice(0,10).split('-').reverse().join('/')
 const date=offset(day,-10)
 const due=date?'Saldo até '+date+' (10 dias antes do evento)':'Saldo até 10 dias antes do evento'
 const first=p.nome?.trim().split(/\s+/)[0]
 const client=p.nome||p.empresa||'Contato do WhatsApp'
 const services=new Intl.ListFormat('pt-BR').format(items.map(i=>pretty(i.name)))
 const intro=(first?esc(first)+', conheça':'Conheça')+' nossa proposta de '+esc(services)+' para '+esc(people(p.participantes)||'os seus convidados')+(p.cidade?' em '+esc(p.cidade):'')+'.'
 const fields=[
  fact('Cliente',client,p.empresa&&p.empresa!==client?p.empresa:''),
   fact('Data',day,event),
  fact('Participantes',people(p.participantes)),
  fact('Local e Endereço',p.local||p.cidade,p.local?p.cidade:''),
   fact('Horário',startsAt.slice(11)+' às '+endsAt.slice(11)+(startsAt.slice(0,10)!==endsAt.slice(0,10)?' do dia seguinte':''),durationMinutes(p.duracaoEvento||p.duracao)+' minutos'),
  fact('Vendedora','Ana Rosa','Apito de Mestre')
 ]
 const sound=items.some(i=>i.name==='Sonorização')
 const tech=sound?'A sonorização está incluída. A configuração de referência prevê mesa digital, caixas de som, microfones e pedestais. A produção confirma a quantidade e a disposição dos equipamentos após avaliar o espaço.':
 p.infraestrutura==='Som fornecido pelo local ou pelo cliente'?'A sonorização será fornecida pelo local ou pelo contratante. A equipe da Apito alinhará os requisitos técnicos com o responsável.':'O valor não inclui sonorização. A estrutura de áudio poderá ser orçada à parte.'
 const wa='https://wa.me/5511978426658?text='
 const data={
  ...images,id:esc(id),issued:esc(issued),valid:esc(offset(issued,15)),intro,
  facts:fields.join(''),service:esc(services),
   size:items.length===3?'trio':'standard',
   options:items.map(i=>card(i,p)).join(''),
  technical:tag('p',tech)+tag('p','O contratante disponibiliza o espaço e os pontos de energia. Os acessos e a área de apoio serão combinados com a produção.'),
  items:items.map(i=>'<tr>'+tag('td',pretty(i.name))+tag('td',money(i.cents))+'</tr>').join(''),
  total:money(total),deposit:money(deposit),balance:money(total-deposit),balanceLabel:esc(due),
  hire:wa+encodeURIComponent('ACEITO A PROPOSTA '+id),
  contact:wa+encodeURIComponent('Olá, Ana Rosa! Gostaria de conversar sobre a proposta '+id+'.')
 }
 return template.replace(/\{\{(\w+)\}\}/g,(_,key)=>{
   if(!Object.hasOwn(data,key))throw Error('Campo ausente na proposta V9')
   return data[key]
 })
}
const maxPdf=2_000_000
function checkedPdf(buf) {
 if(buf.length<500 || buf.length>maxPdf || buf.toString('ascii',0,5)!=='%PDF-')throw Error('PDF V9 inválido ou acima do limite')
 return buf
}
export function renderV9(p,items,id){
 const socketPath=process.env.APITINHO_PDF_SOCKET
 if(!socketPath)return printV9(p,items,id)
 // Send only the fields on the proposal, never chat history, credentials or HTML.
 const keys=['nome','empresa','evento','participantes','data','horario','duracao','cidade','local','infraestrutura',
   'inicioEvento','duracaoEvento','segundaAtracao','duracaoSegunda']
 const body=JSON.stringify({profile:Object.fromEntries(keys.map(k=>[k,p[k]])),items:items.map(({name,cents})=>({name,cents})),id})
 return new Promise((resolve,reject)=>{
   const req=request({socketPath,method:'POST',path:'/v9',agent:false,headers:{'Content-Type':'application/json'}},res=>{
     if(res.statusCode!==200){res.resume();reject(Error('Falha no renderizador V9: '+res.statusCode));return}
     const chunks=[]
     let size=0
     res.on('error',reject)
     res.on('data',chunk=>{
       size+=chunk.length
       if(size>maxPdf)res.destroy(Error('PDF acima do limite'))
       else chunks.push(chunk)
     })
     res.on('end',()=>{
       try{resolve(checkedPdf(Buffer.concat(chunks)))}catch(err){reject(err)}
     })
   })
   req.setTimeout(36000,()=>req.destroy(Error('Tempo limite do PDF V9')))
   req.on('error',reject)
   req.end(body)
 })
}
export async function printV9(p,items,id,isolated=false){
 const dir=await mkdtemp(join(tmpdir(),'apito-v9-'))
 try{
 const src=join(dir,'v9.html'),dest=join(dir,'v9.pdf')
 const html=v9Html(p,items,id)
 await writeFile(src,html)
 const bin=process.env.CHROME_BIN||(process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':'chromium')
 const args=['--headless=new','--disable-gpu','--disable-background-networking','--disable-extensions','--no-first-run','--no-pdf-header-footer','--user-data-dir='+join(dir,'profile'),'--print-to-pdf='+dest,pathToFileURL(src).href]
 // Only the networkless, credential-free worker uses Docker as its sandbox.
 if(isolated)args.unshift('--no-sandbox')
 const env=isolated?{PATH:process.env.PATH,LANG:'C.UTF-8',HOME:dir,TMPDIR:dir,XDG_CONFIG_HOME:dir,XDG_CACHE_HOME:dir,XDG_RUNTIME_DIR:dir}:process.env
 async function print(){
   await promisify(execFile)(bin,args,{env,timeout:30000,windowsHide:true})
   return readFile(dest)
 }
 return checkedPdf(await print())
 }finally{await rm(dir,{recursive:true,force:true,maxRetries:5})}
}
