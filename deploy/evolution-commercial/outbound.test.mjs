import test from 'node:test';
import assert from 'node:assert/strict';
import { createOutbound } from './outbound.mjs';

const accountId = '5511000000001';
const chatId = '5511000000002@s.whatsapp.net';
const job = {id:14,conversationId:7,accountId,chatId,text:'Pedido de informação'};
const groupJob = {...job,chatId:'group:central-support'};
const group = {id:'120363123456780000@g.us',subject:'Central Suporte - Apito'};
const ack = (remoteJid=chatId) => ({key:{remoteJid,fromMe:true,id:'3EB0TEST'},status:'PENDING'});

function fixture({row=job, respond=async () => ack(), connected=async () => true, sqlFailure=false}={}) {
  const posts = [], endings = [], checks = [];
  let claims = 0;
  const worker = createOutbound({
    accountId,connected:async () => {checks.push(await connected());return checks.at(-1);},
    request:async (...args) => {posts.push(args);return respond(...args);},
    async query(sql,args) {
      if (sql.includes('SKIP LOCKED')) {
        assert.deepEqual(args,[accountId]);
        return {rows:claims++ === 0 && row ? [row] : []};
      }
      assert.match(sql,/ON CONFLICT \(conversation_id,provider_id\) DO NOTHING/);
      assert.doesNotMatch(sql,/INSERT INTO crm\.whatsapp_conversations/);
      endings.push(args);
      if (sqlFailure && endings.length===1) throw Error('Banco temporariamente indisponível');
      return {rows:[]};
    }
  });
  return {...worker,posts,endings,checks,claims:() => claims};
}

test('coalesce chamadas simultâneas e regrava só o recibo após erro no banco', async () => {
  const f = fixture({sqlFailure:true});
  const first = f.sendNext();
  assert.equal(first,f.sendNext());
  await assert.rejects(first,/Banco temporariamente/);
  const result = await f.sendNext();
  assert.deepEqual(result,{status:'accepted',path:'/message/sendText/{instance}',httpStatus:null});
  assert.deepEqual(f.posts,[[result.path,{number:chatId,text:job.text,linkPreview:false}]]);
  assert.deepEqual(f.endings,[[14,'accepted','3EB0TEST'],[14,'accepted','3EB0TEST']]);
  assert.equal(f.claims(),1);
  assert.deepEqual(f.checks,[true,true]);
});

test('envia documento por base64 com nome, tipo e legenda, inclusive sem texto', async () => {
  for (const text of ['Proposta','']) {
    const row = {...job,text,documentContent:Buffer.from('PDF'),documentName:'Evento.pdf',documentMimeType:'application/pdf'};
    const f = fixture({row});
    await f.sendNext();
    assert.deepEqual(f.posts,[['/message/sendMedia/{instance}',{
      number:chatId,mediatype:'document',mimetype:'application/pdf',fileName:'Evento.pdf',
      media:'UERG',...(text ? {caption:text} : {})
    }]]);
    assert.deepEqual(f.endings,[[14,'accepted','3EB0TEST']]);
  }
});

test('falha antes do POST se arquivo inválido, rota não autorizada ou conta divergente', async () => {
  for (const row of [{...job,accountId:'5511000000003'}, {...job,chatId:group.id}, {...job,chatId:'status@broadcast'},
    {...job,text:' '}, {...job,documentName:'sem-arquivo.pdf'},
    {...job,documentContent:Buffer.from('X'),documentName:'../relatorio.pdf',documentMimeType:'application/pdf'},
    {...groupJob,documentContent:Buffer.from('X'),documentName:'relatorio.pdf',documentMimeType:'application/pdf'}]) {
    const f = fixture({row});
    await f.sendNext();
    assert.deepEqual(f.posts,[]);
    assert.deepEqual(f.endings,[[14,'failed',null]]);
  }
});

test('aguarda conexão antes da reserva e revalida a titularidade antes do envio', async () => {
  const offline = fixture({connected:async () => false});
  assert.equal(await offline.sendNext(),null);
  assert.equal(offline.claims(),0);
  for (const row of [job,groupJob]) {
    let checks = 0;
    const changed = fixture({row,connected:async () => ++checks===1,respond:async () => [group]});
    await changed.sendNext();
    assert.equal(changed.posts.filter(([,payload]) => payload).length,0);
    assert.deepEqual(changed.endings,[[14,'failed',null]]);
  }
});

test('grupo comercial só aceita o nome exato e um único identificador de grupo', async () => {
  for (const groups of [[],[group,group],[{...group,subject:group.subject+'!'}],[{...group,id:chatId}]]) {
    const f = fixture({row:groupJob,respond:async () => groups});
    await f.sendNext();
    assert.deepEqual(f.posts,[['/group/fetchAllGroups/{instance}?getParticipants=false']]);
    assert.deepEqual(f.endings,[[14,'failed',null]]);
  }
  const f = fixture({row:groupJob,respond:async (_,body) => body ? ack(group.id) : [group]});
  await f.sendNext();
  assert.deepEqual(f.posts.at(-1),['/message/sendText/{instance}',{number:group.id,text:job.text,linkPreview:false}]);
  assert.deepEqual(f.endings,[[14,'accepted','3EB0TEST']]);
});

test('resposta com LID e JID alternativo da conversa não duplica o envio', async () => {
  const f = fixture({respond:async () => ({key:{...ack('123456789@lid').key,remoteJidAlt:chatId}})});
  await f.sendNext();
  assert.deepEqual(f.endings,[[14,'accepted','3EB0TEST']]);
});

test('resposta ambígua, erro HTTP ou confirmação de outro número nunca provoca reenvio', async () => {
  for (const [response,status,http] of [
    [new Error('timeout'),'unknown',null], [null,'unknown',null], [{status:502},'unknown',502],
    [Object.assign(Error('gateway'),{status:504}),'unknown',504],
    [{status:403},'failed',403], [Object.assign(Error('unauthorized'),{status:401}),'failed',401],
    [ack('5511000000003@s.whatsapp.net'),'unknown',null],
    [{key:{...ack().key,fromMe:false}},'unknown',null], [{key:{...ack().key,id:'!'}},'unknown',null]
  ]) {
    const f = fixture({respond:async () => {if (response instanceof Error) throw response;return response;}});
    const result = await f.sendNext();
    assert.equal(result.httpStatus,http);
    assert.equal(result.status,status);
    assert.equal(await f.sendNext(),null);
    assert.deepEqual(f.endings,[[14,status,null]]);
    assert.equal(f.posts.length,1);
  }
});

test('foto usa a rota da sessão comercial e reaproveita a validação e o cache existentes', async t => {
  const image = Buffer.from([255,216,255,1,255,217]);
  const profilePictureUrl = 'https://pps.whatsapp.net/foto.jpg';
  const download = t.mock.method(globalThis,'fetch',async () => new Response(image,{headers:{'content-type':'image/jpeg'}}));
  for (const [url,wuid,expected] of [[profilePictureUrl,chatId,image],['https://example.org/externo',chatId,null],
    [null,chatId,null],[profilePictureUrl,'5511000000003@s.whatsapp.net',undefined]]) {
    const saved = [], calls = [];
    const f = createOutbound({
      accountId, connected:async () => true,
      async request(...args) {calls.push(args);return {profilePictureUrl:url,wuid};},
      async query(sql,args) {
        if (sql.includes('WITH candidate')) {
          assert.deepEqual(args,[accountId]);
          return {rows:[{id:7,chatId,requestedAt:'hoje'}]};
        }
        assert.match(sql,/UPDATE crm\.whatsapp_profile_photos/);
        saved.push(args);
      }
    });
    await f.photoNext();
    assert.deepEqual(calls,[['/chat/fetchProfilePictureUrl/{instance}',{number:chatId}]]);
    assert.deepEqual(saved,expected === undefined ? [] : [[7,'hoje',expected,expected ? 'image/jpeg' : null,accountId]]);
  }
  assert.equal(download.mock.callCount(),1);
  assert.equal(download.mock.calls[0].arguments[0].href,profilePictureUrl);
});
