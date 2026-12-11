import assert from 'node:assert/strict';
import test from 'node:test';
import {authorizedAudio,evolution} from '../deploy/support-voice/evolution.mjs';

const now=Math.floor(Date.now()/1000);
const source={groupId:'123@g.us',accountId:'uuid-support',senderJid:'123456789@s.whatsapp.net',senderLid:'12345@lid',enabledFrom:new Date((now-60)*1000).toISOString()};
const row={instanceId:source.accountId,key:{id:'AB-1',remoteJid:source.groupId,participant:source.senderLid,participantAlt:source.senderJid,fromMe:false},messageType:'audioMessage',messageTimestamp:now,message:{audioMessage:{mimetype:'audio/ogg; codecs=opus'}}};
test('reconhece o remetente do grupo pela chave do provedor, sem usar o nome de perfil',()=>{
 assert.equal(authorizedAudio({...row,pushName:'Outro nome'},source).id,'AB-1');
 for(const invalid of [{...row,instanceId:'outra'},{...row,messageTimestamp:now-61},{...row,messageTimestamp:now+180},{...row,messageType:'imageMessage'},
   ...[{isForwarded:true},{forwardingScore:2}].map(contextInfo=>({...row,message:{audioMessage:{...row.message.audioMessage,contextInfo}}})),
   ...[{fromMe:true},{remoteJid:'outra'},{participant:'outro@lid'},{participantAlt:'999@s.whatsapp.net'}].map(fields=>({...row,pushName:'Anselmo',key:{...row.key,...fields}}))]){
   assert.equal(authorizedAudio(invalid,source),null);
 }
});
test('uma sessão fechada nunca dispara novo QR ou tentativa de pareamento',async()=>{
 const calls=[];const provider=evolution('unit-test',async(url,opts)=>{calls.push([url,opts.method]);return Response.json({instance:{instanceName:'central-suporte-apito',state:'close'}})});
 assert.equal(await provider.online(),false);assert.equal(calls.length,1);assert.equal(calls[0][1],'GET');
});
test('consulta de áudio restringe grupo, tipo e página, rejeitando resposta ilimitada',async()=>{
 let args;const provider=evolution('unit-test',async(url,opts)=>{args=[url,JSON.parse(opts.body)];return Response.json({messages:{records:[row],pages:1,currentPage:1}})});
 assert.equal((await provider.page(source.groupId,1)).records.length,1);
 assert.deepEqual(args[1].where,{key:{remoteJid:source.groupId},messageType:'audioMessage'});
});
