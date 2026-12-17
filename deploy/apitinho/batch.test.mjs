import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nextBatch,decision} from './batch.mjs';
import {handleWhatsApp} from '../../whatsapp-api.mjs';

const start=Date.parse('2026-01-10T15:00:00Z');
const at=(sec)=>start+sec*1000;
const msg=(id,props={})=>({id,direction:'inbound',fresh:true,sent_at:new Date(start),kind:'text',text:'Trecho '+id,...props});

test('usa histórico como contexto e espera dez segundos depois da última entrada',()=>{
  const rows=[msg(1,{fresh:false,direction:'outbound'})];
  assert.equal(nextBatch(rows,null,start),null);
  rows.push(msg(2));
  let batch=nextBatch(rows,null,start);
  rows.push(msg(3));
  batch=nextBatch(rows,batch,at(7));
  assert.equal(nextBatch(rows,batch,at(16)).ready,false);
  assert.equal(nextBatch(rows,batch,at(17)).ready,true);
  assert.deepEqual(batch.history,[{role:'assistant',text:'Trecho 1'}]);
  assert.deepEqual(batch.messages,['Trecho 2','Trecho 3']);
  assert.equal(nextBatch(rows,batch,at(301)),null);
});

test('fecha lote em 45s e não pula áudio ainda em transcrição',()=>{
  const rows=[msg(1)];
  let batch=nextBatch(rows,null,start);
  for(let sec=8;sec<=40;sec+=8) {
    rows.push(msg(sec));
    batch=nextBatch(rows,batch,at(sec));
    assert.equal(batch.ready,false);
  }
  assert.equal(nextBatch(rows,batch,at(45)).ready,true);
  const audio=msg(99,{kind:'audio',text:null,transcript:'pending'});
  rows.push(audio);
  batch=nextBatch(rows,batch,at(44));
  assert.equal(nextBatch(rows,batch,at(50)).ready,false);
  audio.transcript='done'; audio.text='Áudio';
  batch=nextBatch(rows,batch,at(52));
  assert.equal(nextBatch(rows,batch,at(61)).ready,false);
  assert.equal(nextBatch(rows,batch,at(62)).ready,true);
  assert.equal(batch.messages.at(-1),'Áudio');
});

test('não inventa transcrição e pausa após transferência ou descadastro',()=>{
  const batch=nextBatch([msg(4,{kind:'audio',text:null,transcript:'unavailable'})],null,start);
  assert.equal(batch.unreadable,true);
  assert.deepEqual(batch.messages,[]);
  assert.equal(decision({optOut:true,handoff:true}),'blocked');
  assert.equal(decision({handoff:true,intent:'qualificado'}),'qualified');
  assert.equal(decision({handoff:true,intent:'humano'}),'human');
  assert.equal(decision({intent:'duvida'}),'ai');
});

async function route(body,origin=true,method='POST'){
  const calls=[];
  const query=async (sql,params)=>{ calls.push({sql,params});return {rows:[{mode:'test',enabled:false}]}; };
  const res={};
  await handleWhatsApp({method,url:'/api/whatsapp/apitinho',headers:{'content-type':'application/json'}},res,{
    query,transaction:fn=>fn({query}),sameOrigin:()=>origin,username:()=>'Operador',
    readJson:async()=>body,json:(_,status,data)=>Object.assign(res,{status,data})
  });
  return {...res,calls};
}
test('API não aceita modo público nem alteração de destinatário',async()=>{
  for(const body of [{action:'public'},{action:'resume',phone:'outro'},null,{enabled:true}]){
    const r=await route(body);
    assert.equal(r.status,400); assert.equal(r.calls.length,0);
  }
  assert.equal((await route({action:'resume'},false)).status,403);
  assert.equal((await route(null,true,'DELETE')).status,405);
});

test('API lê somente o estado de teste e identifica autor dos comandos',async()=>{
  const r=await route(null,true,'GET');
  assert.equal(r.status,200);assert.equal(r.data.mode,'test');
  for(const action of ['stop','resume','takeover','block','return']){
    const result=await route({action});
    assert.equal(result.status,200);
    assert.deepEqual(result.calls[0].params,[action,'Operador']);
  }
});
