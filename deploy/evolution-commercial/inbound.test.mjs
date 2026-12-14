import test from 'node:test';
import assert from 'node:assert/strict';
import {createInbound} from './inbound.mjs';

function fixture(){
 const seen=new Set(),queries=[];
 const transaction=async fn=>fn({query:async(sql,args)=>{
  queries.push({sql,args});
  if(sql.includes('INSERT INTO crm.whatsapp_conversations'))return {rows:[{id:3,phone:'',name:'',contact_manually_linked:false}],rowCount:1};
  if(sql.includes('INSERT INTO crm.whatsapp_messages')){const fresh=!seen.has(args[1]);seen.add(args[1]);return {rows:fresh?[{id:4}]:[],rowCount:Number(fresh)};}
  return {rows:[],rowCount:0};
 }});
 return {queries,transaction};
}
const row=(id='one')=>({key:{id,remoteJid:'5511999999999@s.whatsapp.net',fromMe:false},messageTimestamp:Math.floor(Date.now()/1000),message:{conversation:'Olá'},pushName:'Pessoa'});
test('recebe textos idempotentes, vínculo LID e mensagem enviada',async()=>{
 const f=fixture();const api=createInbound({...f,accountId:'5511900000002',captureSince:0,downloadMedia:async()=>null});
 assert.equal((await api.processEvent({event:'messages.upsert',data:row()}))[0].inserted,true);
 assert.equal((await api.processRecords([row()]))[0].inserted,false);
 const r=row('two');r.key.remoteJid='123456789@lid';r.key.remoteJidAlt='5511888888888@s.whatsapp.net';r.key.fromMe=true;
 await api.processRecords([r]);const p=f.queries.find(q=>q.sql.includes('INSERT INTO crm.whatsapp_messages')&&q.args[1]==='two');assert.equal(p.args[2],'outbound');
 assert.ok(f.queries.some(q=>q.sql.includes('INSERT INTO crm.whatsapp_conversations')&&q.args[1]==='5511888888888@s.whatsapp.net'));
});
test('ignora grupos, eventos alheios, conteúdo temporário e histórico anterior',async()=>{
 const f=fixture();const api=createInbound({...f,accountId:'5511900000002',captureSince:Date.now()-5000,downloadMedia:async()=>null});
 const group=row();group.key.remoteJid='123456789@g.us';const old=row();old.messageTimestamp=1;const view=row();view.message={viewOnceMessage:{message:{conversation:'segredo'}}};
 assert.deepEqual(await api.processEvent({event:'connection.update',data:row()}),[]);
 assert.ok((await api.processRecords([group,old,view])).every(x=>x.ignored));assert.equal(f.queries.length,0);
});
test('grava áudio e não marca mídia indisponível como processada',async()=>{
 const f=fixture();const r=row('audio');r.message={audioMessage:{mimetype:'audio/ogg'}};
 const api=createInbound({...f,accountId:'5511900000002',captureSince:0,downloadMedia:async()=>({mimeType:'audio/ogg',data:Buffer.from('data')})});
 await api.processRecords([r]);assert.ok(f.queries.some(q=>q.sql.includes('INSERT INTO crm.whatsapp_audio')));
 const f2=fixture();const failed=createInbound({...f2,accountId:'5511900000002',captureSince:0,downloadMedia:async()=>null});
 await assert.rejects(()=>failed.processRecords([r]));assert.equal(f2.queries.length,0);
});
