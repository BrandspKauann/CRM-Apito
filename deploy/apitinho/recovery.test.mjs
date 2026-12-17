import test from 'node:test'
import assert from 'node:assert/strict'
import {clearOptOut,generate,segments,textForWhatsApp} from './ai.mjs'
import {modelRetryDelay} from './model.mjs'
import {nextBatch} from './batch.mjs'

test('descadastro inequívoco não se confunde com mudança na composição',()=>{
  for(const text of ['STOP','SAIR','Retire meu número','Não quero mais receber mensagens','Pare de enviar avisos','Me tira da lista, por favor!']){
    assert.equal(clearOptOut(text),true,text)
  }
  for(const text of ['Tira da lista o DJ','Pode remover o DJ da lista?','Retire da lista','Pare de enviar orçamentos até eu confirmar a data']){
    assert.equal(clearOptOut(text),false,text)
  }
})

test('pergunta final preservada no limite do banco, sem quebrar emojis',()=>{
  const question='Qual é a cidade do evento? 😊'
  const result=textForWhatsApp('Podemos ajustar o formato. '.repeat(24)+question)
  assert.ok([...result].length<=360)
  assert.ok(segments(result).at(-1).endsWith(question))
  assert.equal(textForWhatsApp('😊'.repeat(360)),'😊'.repeat(360))
})

test('áudio indisponível pelo prazo não segura o texto nem dispensa os 10 segundos finais',()=>{
  const start=Date.now()
  const rows=[
    {id:'1',fresh:true,kind:'audio',sent_at:new Date(start),transcript:null},
    {id:'2',fresh:true,kind:'text',sent_at:new Date(start+2000),text:'Em Santos'}
  ]
  let batch=nextBatch(rows,null,start)
  assert.equal(batch.hasPendingAudio,true)
  rows[0].transcript='unavailable'
  batch=nextBatch(rows,batch,start+90_000)
  assert.equal(batch.ready,false)
  batch=nextBatch(rows,batch,start+100_000)
  assert.ok(batch.ready && batch.unreadableAudio)
  assert.deepEqual(batch.messages,['Em Santos'])
})

test('uma falha transitória permite nova tentativa antes da gravação, salvo lote obsoleto',async t=>{
  const calls=t.mock.method(globalThis,'fetch',async()=>Response.json({},{status:503}))
  const waits=[]
  const options={apiKey:'fixture',messages:['Queria uma palestra'],waitForRetry:async ms=>waits.push(ms)}
  await assert.rejects(generate(options),{code:'http_503'})
  assert.equal(calls.mock.callCount(),2)
  assert.deepEqual(waits,[10_000])
  assert.equal(await generate({...options,isCurrent:async()=>false}),null)
  assert.equal(calls.mock.callCount(),3)
  assert.equal(modelRetryDelay({code:'http_429',quota:true}),0)
  assert.equal(modelRetryDelay({code:'http_429',retryAfterMs:120_000}),0)
  assert.equal(modelRetryDelay({code:'http_401'}),0)
  assert.equal(modelRetryDelay({name:'TimeoutError'}),0)
  assert.equal(modelRetryDelay({code:'no_decision'}),0)
})
