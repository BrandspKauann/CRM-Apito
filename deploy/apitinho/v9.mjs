import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises'
import {execFile} from 'node:child_process'
import {request} from 'node:http'
import {promisify} from 'node:util'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {proposalTitle} from './event-types.mjs'
const template=await readFile(new URL('./v9.html',import.meta.url),'utf8')
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const money=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
export function v9Html(p,items,id){
 const training=/din[aâ]mica|team building/i.test(items[0].name)
 const total=items.reduce((n,i)=>n+i.cents,0),deposit=Math.round(total*.4)
 const client=esc(p.nome||p.empresa||'Contato do WhatsApp')
 const fields=[['Cliente',p.nome],['Contratante',p.empresa],['Evento',proposalTitle(p)],['Participantes',p.participantes],['Data',p.data],['Início',p.horario],['Duração',p.duracao],['Cidade',p.cidade],['Espaço',p.local],['Infraestrutura',p.infraestrutura]]
 const label=i=>esc(i.name.replace('Trein. ','Treinamento • '))
 const data={id:esc(id),code:encodeURIComponent(id),date:new Date().toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'}),client,
 title:training?'Uma equipe.<br>Um só ritmo.':label(items[0]),
 intro:(p.nome?esc(p.nome.split(' ')[0])+', ':'')+(training?'nesta dinâmica, cada participante aprende a tocar uma parte da bateria. O desafio da equipe é ouvir os colegas e construir um ritmo em conjunto.':'conheça a proposta que preparamos para o seu evento. Confira a programação, os serviços e as condições de contratação.'),
 facts:fields.filter(([,v])=>v).map(([k,v])=>'<div class="fact"><small>'+k+'</small><b>'+esc(v)+'</b></div>').join(''),
 scope:items.map((i,j)=>'<h3>'+label(i)+'</h3><p>'+(j===0?esc([p.participantes,p.duracao,p.cidade].filter(Boolean).join(' • ')):/sonor/i.test(i.name)?'Estrutura de áudio a dimensionar conforme o espaço e o público.':'Serviço complementar')+'</p>').join(''),
 items:items.map(i=>'<tr><td>'+label(i)+'</td><td>'+money(i.cents)+'</td></tr>').join(''),
 total:money(total),deposit:money(deposit),balance:money(total-deposit)}
 return (training?template:template.replace(/<!--training-->[\s\S]*?<!--end-->/g,'')).replace(/\{\{(\w+)\}\}/g,(_,key)=>data[key])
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
 const keys=['nome','empresa','evento','participantes','data','horario','duracao','cidade','local','infraestrutura']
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
 let pdf=await print()
 // Algumas versões do Chrome gravam duas cópias da foto de capa no PDF.
 if(pdf.length>maxPdf){
   const photos=new Set()
   const compact=html.replace(/<img\b[^>]*src="(data:image\/[^"]+)"[^>]*>/gi,(tag,data)=>{
     if(photos.has(data))return ''
     photos.add(data)
     return tag
   })
   if(compact!==html){
     await rm(dest)
     await writeFile(src,compact)
     pdf=await print()
   }
 }
 return checkedPdf(pdf)
 }finally{await rm(dir,{recursive:true,force:true,maxRetries:5})}
}
