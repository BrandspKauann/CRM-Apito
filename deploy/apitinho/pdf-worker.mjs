import {createServer} from 'node:http'
import {existsSync} from 'node:fs'
import {readFile,rm} from 'node:fs/promises'
import {networkInterfaces} from 'node:os'
import {printV9} from './v9.mjs'

// No browser in the assistant container. Refuse to run alongside secrets,
// on the application network, as root or with elevated capabilities.
const status=await readFile('/proc/self/status','utf8')
if(process.getuid()!==1000 || existsSync('/run/secrets') ||
   Object.values(networkInterfaces()).flat().some(addr=>!addr.internal) ||
   !/^CapEff:\s+0+$/m.test(status) || !/^NoNewPrivs:\s+1$/m.test(status)) {
  throw Error('O renderizador V9 exige o serviço PDF isolado.')
}
process.umask(0o077)
const socket='/run/apito-pdf/v9.sock'
await rm(socket,{force:true})
let busy=false
const server=createServer(async(req,res)=>{
  const end=code=>res.writeHead(code).end()
  if(req.method==='GET' && req.url==='/health')return end(204)
  if(req.method!=='POST'||req.url!=='/v9'||req.headers['content-type']!=='application/json')return end(404)
  if(busy)return end(503)
  busy=true
  try{
    let body=''
    req.setEncoding('utf8')
    for await(const chunk of req){
      body+=chunk
      if(body.length>16384)return end(413)
    }
    const {profile,items,id}=JSON.parse(body)
    if(!profile||typeof id!=='string'||!Array.isArray(items)||items.length<1||items.length>3||
       items.some(item=>typeof item?.name!=='string'||!Number.isSafeInteger(item.cents)||item.cents<=0))return end(400)
    const pdf=await printV9(profile,items,id,true)
    res.writeHead(200,{'Content-Type':'application/pdf','Content-Length':pdf.length}).end(pdf)
  }catch(error){
    console.error('Falha ao gerar PDF V9.',error.code||error.name)
    end(500)
  }finally{busy=false}
})
server.requestTimeout=10000
server.listen(socket)
