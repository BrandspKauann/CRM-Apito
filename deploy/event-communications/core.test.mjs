import test from 'node:test';
import assert from 'node:assert/strict';
import {handleJob,replyText,validJob} from './core.mjs';
const id=7,base={id,kind:'group',payload:{staffingEventId:3,subject:'Evento Casamento 9 de agosto'}};
test('grupo criado uma vez e salva link antes de concluir',async()=>{
 const states=[],calls=[],done=[];
 const group={create:async(...x)=>{calls.push(x);return '123456789@g.us';},link:async()=>'https://chat.whatsapp.com/abcdefghijk'};
 assert.equal(await handleJob(base,{group,participants:['5511999999999'],setState:async(...x)=>states.push(x),recordGroup:async(...x)=>done.push(x)}),'sent');
 assert.deepEqual(calls,[[base.payload.subject,['5511999999999']]]);assert.equal(states[0][1],'link_pending');assert.equal(done.length,1);
});
test('queda depois da criação não repete grupo, e erro de POST fica desconhecido',async()=>{
 const states=[];let calls=0;
 const env={group:{create:async()=>{calls++;throw Error('timeout')},link:async()=>{throw Error('offline')}},setState:async(...x)=>states.push(x),recordGroup:async()=>{}};
 assert.equal(await handleJob(base,env),'unknown');assert.equal(calls,1);
 assert.equal(await handleJob({...base,group_jid:'123456789@g.us'},env),'link_pending');assert.equal(calls,1);
});
test('SMTP incerto não é reenviado e payload inválido não envia',async()=>{
 const states=[];let count=0;const env={setState:async(_,s)=>states.push(s),emailSend:async()=>{count++;throw Error('timeout')}};
 const job={id,kind:'email',payload:{to:'p@example.org',subject:'Convite',text:'Oi',assignmentId:1,kind:'notice'}};
 assert.equal(await handleJob(job,env),'unknown');assert.equal(count,1);
 assert.equal(await handleJob({...job,payload:{...job.payload,to:'invalido'}},env),'failed');assert.equal(count,1);
});
test('remove citação de resposta sem remover primeira linha',()=>{
 assert.equal(replyText('Confirmo\n\nEm segunda escreveu:\n> texto antigo'),'Confirmo');
 assert.equal(validJob({...base,payload:{...base.payload,staffingEventId:-1}}),false);
});
