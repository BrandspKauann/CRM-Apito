import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'

const bundled=fileURLToPath(new URL('./',import.meta.url))
function read(dir,file,limit){
  const bytes=readFileSync(join(dir,file))
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes).trim()
  if(!text || bytes.length>limit || /(?:sk-(?:proj-)?|Bearer\s+)[a-z0-9_.-]{12,}/i.test(text))
    throw Error('Arquivo de atendimento inválido')
  return text
}
function load(dir){
  const instructions=read(dir,'atendimento.md',12288)
  const articles=read(dir,'conhecimento.md',25600)
  if(!instructions.startsWith('# Apitinho') || instructions.length<300)throw Error('Manual incompleto')
  const documents=articles.split(/^##\s+/m).slice(1).map((part,i)=>{
    const [topic,...lines]=part.trim().split(/\r?\n/)
    const fact=lines.join(' ').trim()
    if(!fact||!topic||topic.length>120||fact.length>1200)throw Error('Ficha inválida')
    return {id:'guia-'+(i+1),topic,fact}
  })
  if(!documents.length)throw Error('Base vazia')
  return {instructions,documents,version:createHash('sha256').update(instructions).update(articles).digest('hex').slice(0,10)}
}
let active=load(bundled)
let warned=false
export function readManual(){
  // A mounted directory permits atomic text updates without rebuilding the image.
  try {
    active=load(process.env.APITINHO_MANUAL || bundled)
    warned=false
  } catch {
    if(!warned) console.warn('Manual inválido, mantida versão '+active.version)
    warned=true
  }
  return active
}
