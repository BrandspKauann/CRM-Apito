import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {setImmediate as tick} from 'node:timers/promises';
import {proto} from '@whiskeysockets/baileys';
import {inboxPump,observeInbox,socketOptions,resumeBatches} from './inbox.mjs';
import {createWhatsAppSender} from './outbound.mjs';
import {openAuth} from './auth.mjs';

const me = {id:'5511900000001:2@s.whatsapp.net'};
const remoteJid = '5511900000002@s.whatsapp.net';
const timestamp = Math.floor(Date.now()/1000);
const key = {remoteJid,fromMe:false,id:'text1'};

test('aguarda o primeiro lote, busca os próximos e para ao completar a sincronização',async()=>{
  let time=0;
  const calls=[];
  const ws=Object.assign(new EventEmitter(),{isOpen:true});
  const socket={ws,ev:new EventEmitter(),sendNode:async node=>calls.push(node)};
  const poll=resumeBatches(socket,{active:()=>true,now:()=>time,count:()=>{}});
  ws.emit('CB:ib,,offline_preview');
  time=4000;
  ws.emit('frame',{tag:'receipt',attrs:{offline:'0'}});
  time=6000;
  await poll();
  assert.equal(calls.length,0);
  time=9000;
  await Promise.all([poll(),poll()]);
  assert.equal(calls.length,1);
  assert.equal(calls[0].content[0].tag,'offline_batch');
  ws.emit('frame',{tag:'message',attrs:{offline:'1'}});
  time=15000;
  await poll();
  assert.equal(calls.length,2);
  ws.emit('CB:ib,,offline');
  time=30000;
  await poll();
  assert.equal(calls.length,2);
  assert.equal(ws.listenerCount('frame'),0);
});

test('sem progresso, no máximo três pedidos e nenhum após fechar a sessão',async()=>{
  let time=0,calls=0;
  const ws=Object.assign(new EventEmitter(),{isOpen:true});
  const socket={ws,ev:new EventEmitter(),sendNode:async()=>{calls++}};
  const poll=resumeBatches(socket,{active:()=>true,now:()=>time,count:()=>{}});
  ws.emit('CB:ib,,offline_preview');
  for (let i=0;i<10;i++) { time+=6000; await poll(); }
  assert.equal(calls,3);
  const next=resumeBatches(socket,{active:()=>true,now:()=>time,count:()=>{}});
  ws.emit('CB:ib,,offline_preview');
  socket.ev.emit('connection.update',{connection:'close'});
  time+=6000;
  await next();
  assert.equal(calls,3);
});
function setup(accept) {
  const calls=[];
  const socket={ev:new EventEmitter(),ws:new EventEmitter(),requestPlaceholderResend:async k=>calls.push(k)};
  let time=timestamp*1000;
  const check=observeInbox(socket,{me:()=>me,active:()=>true,captureSince:time-10000,
    count:()=>{},accept,now:()=>time});
  return {socket,calls,check,advance:()=>{time+=40000;}};
}

test('entrada de texto continua durante envio de campanha e download de áudio',async()=>{
  assert.equal(socketOptions.emitOwnEvents,false);
  const auth=openAuth(':memory:');
  const download=Promise.withResolvers(), outbound=Promise.withResolvers();
  const records=[];
  const pump=inboxPump({auth,stopping:()=>false,count:()=>{},audio:()=>download.promise,
    store:async p=>{records.push(p);return {inserted:true};}});
  const {socket}=setup(batch=>{auth.enqueue(batch);pump.drain();});
  socket.sendMessage=()=>outbound.promise;
  const sends=[];
  const send=createWhatsAppSender({connection:()=>({socket,accountId:'1'}),
    claim:async()=>({id:3,accountId:'1',chatId:remoteJid,text:'campanha'}),
    messageId:()=>'id-campanha',finish:async(...args)=>sends.push(args)});
  const sending=send();
  await tick();
  const audio=proto.Message.create({audioMessage:{mimetype:'audio/ogg; codecs=opus',
    mediaKey:Buffer.alloc(32),directPath:'/file',ptt:true}});
  const voice={key:{...key,id:'voice1'},messageTimestamp:timestamp,message:audio};
  socket.ev.emit('messages.upsert',{type:'notify',messages:[voice]});
  socket.ev.emit('messages.upsert',{type:'notify',messages:[voice,
    {key,messageTimestamp:timestamp,message:{conversation:'ok'}}]});
  await tick();
  assert.deepEqual(records.map(p=>p.kind),['text']);
  assert.equal(sends.length,0);
  download.resolve({mimeType:'audio/ogg',data:Buffer.from('audio')});
  await pump.finish();
  assert.deepEqual(records.map(p=>p.kind),['text','audio']);
  outbound.resolve({key:{id:'id-campanha'}});
  await sending;
  assert.deepEqual(sends,[[3,'accepted','id-campanha']]);
  assert.equal(auth.queued().length,0);
  socket.ev.emit('connection.update',{connection:'close'});
  await tick();
  auth.close();
});

test('solicita recuperação uma vez só para entrada individual sem conteúdo',async()=>{
  const records=[];
  const {socket,calls,advance,check}=setup(batch=>records.push(...batch));
  for(const [id,from] of [['text1',remoteJid],['text2',remoteJid],['group','12345@g.us'],['self',me.id]]) {
    socket.ws.emit('CB:message',{tag:'message',attrs:{from,t:String(timestamp),type:'text',id}});
  }
  socket.ev.emit('messages.upsert',{type:'notify',messages:[
    {key,messageTimestamp:timestamp,message:{conversation:'ok'}},
    {key:{...key,id:'text2'},messageTimestamp:timestamp,messageStubType:2}]});
  await check();
  assert.equal(calls.length,0);
  advance();
  await check();
  advance();
  await check();
  assert.deepEqual(calls.map(k=>k.id),['text2']);
  socket.ev.emit('messages.update',[{key:{...key,id:'text2'},update:{
    messageTimestamp:timestamp,message:{conversation:'ok'}}}]);
  assert.deepEqual(records.map(p=>p.messageId),['text1','text2']);
  socket.ev.emit('connection.update',{connection:'close'});
});

test('falha no banco não impede a gravação da próxima entrada nem perde o original',async()=>{
  const auth=openAuth(':memory:');
  auth.enqueue([{messageId:'a'},{messageId:'b'}]);
  let time=0;
  const writes=[];
  const pump=inboxPump({auth,stopping:()=>false,count:()=>{},now:()=>time,
    store:async p=>{
      if (!time && p.messageId==='a') throw Error('transient');
      writes.push(p.messageId);
      return {inserted:true};
    }});
  pump.drain();
  await pump.finish();
  pump.drain();
  await pump.finish();
  assert.deepEqual(writes,['b']);
  time=9000;
  pump.drain();
  await pump.finish();
  assert.deepEqual(writes,['b','a']);
  await tick();
  auth.close();
});
