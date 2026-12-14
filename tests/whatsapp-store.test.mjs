import assert from 'node:assert/strict';
import test from 'node:test';
import {getWhatsAppConversation,ingestWhatsAppMessage,listWhatsAppConversations} from '../whatsapp-store.mjs';
import {getWhatsAppSupportGroupText,queueWhatsAppSupportGroupText,queueWhatsAppText} from '../whatsapp-outbox.mjs';
import {handleWhatsApp} from '../whatsapp-api.mjs';

const packet = {
  accountId:'5500000000001',chatId:'5511999900001@s.whatsapp.net',messageId:'TEST-1',
  phone:'5511999900001',name:'Contato de teste',direction:'inbound',
  sentAt:'2026-12-01T14:00:00.000Z',kind:'text',text:'Mensagem de teste'
};

function mockTransaction({duplicate=false, matches=[]}={}) {
  const writes = [];
  const transaction = operation => operation({query:async (sql,values)=>{
    if (sql.includes('INSERT INTO crm.whatsapp_conversations')) {
      assert.deepEqual(values.slice(0,2),[packet.accountId,packet.chatId]);
      return {rows:[{id:1,phone:packet.phone,name:packet.name,contact_id:null}]};
    }
    if (sql.includes('INSERT INTO crm.whatsapp_messages')) return {rowCount:duplicate ? 0 : 1};
    if (sql.includes('FROM brain.contact_phones')) {
      assert.deepEqual(values,['5511999900001']);
      return {rows:matches};
    }
    writes.push({sql,values});
    return {rowCount:1,rows:[]};
  }});
  return {transaction,writes};
}

test('associa o número nacional somente quando o contato é único',async()=>{
  const single = mockTransaction({matches:[{id:31}]});
  await ingestWhatsAppMessage(single.transaction,packet);
  assert.equal(single.writes.length,1);
  assert.equal(single.writes[0].values[2],31);

  const ambiguous = mockTransaction({matches:[{id:31},{id:32}]});
  await ingestWhatsAppMessage(ambiguous.transaction,packet);
  assert.equal(ambiguous.writes[0].values[2],null);
  assert.match(ambiguous.writes[1].sql,/commercial_inbox/);
  assert.match(ambiguous.writes[1].sql,/ON CONFLICT \(source,source_ref\) DO NOTHING/);
});

test('duplicatas, mensagens enviadas e histórico dispensam nova entrada',async()=>{
  const repeated = mockTransaction({duplicate:true});
  assert.deepEqual(await ingestWhatsAppMessage(repeated.transaction,packet),{inserted:false,conversationId:1});
  assert.deepEqual(repeated.writes,[]);
  for (const changes of [{direction:'outbound'},{historical:true}]) {
    const reconciled = mockTransaction();
    assert.equal((await ingestWhatsAppMessage(reconciled.transaction,{...packet,...changes})).inserted,true);
    assert.equal(reconciled.writes.length,1);
  }
  await assert.rejects(ingestWhatsAppMessage(repeated.transaction,{...packet,chatId:'120000000@g.us'}),TypeError);
});

test('cursor preserva data e identificador em conversas e mensagens',async()=>{
  const row = {id:8,lastMessageAt:new Date(packet.sentAt)};
  const old = {id:7,lastMessageAt:new Date(packet.sentAt)};
  const first = await listWhatsAppConversations(async()=>({rows:[row,old]}),{limit:1});
  assert.deepEqual(first.items,[row]);
  await listWhatsAppConversations(async (sql,values)=>{
    assert.deepEqual(values,[packet.sentAt,8,2]);
    return {rows:[old]};
  },{limit:1,before:first.nextCursor});
  const olderMessage = await getWhatsAppConversation(async (sql,values)=>{
    if (sql.includes('crm.whatsapp_conversations')) return {rows:[row]};
    assert.deepEqual(values,[8,packet.sentAt,8,2]);
    return {rows:[]};
  },8,{limit:1,before:first.nextCursor});
  assert.equal(olderMessage.nextCursor,null);
  await assert.rejects(listWhatsAppConversations(async()=>assert.fail(),{before:'invalid'}),RangeError);
});

test('conversa mostra origem rastreada e alternativa WhatsApp',async()=>{
  const fetchConversation = row => getWhatsAppConversation(async sql =>
    sql.includes('FROM crm.whatsapp_conversations w') ? {rows:[row]} : {rows:[]}, 4);
  const traced=await fetchConversation({source:'form', attribution:{utm_source:'google',utm_medium:'cpc',utm_campaign:'teste'}});
  assert.equal(traced.conversation.originLabel,'Google Ads');
  assert.equal(traced.conversation.campaign,'teste');
  const direct=await fetchConversation({source:'whatsapp', attribution:{}});
  assert.equal(direct.conversation.originLabel,'Mensagem no WhatsApp');
});

test('um áudio entregue de novo completa uma mensagem já registrada',async()=>{
  const duplicated = mockTransaction({duplicate:true});
  const audio = {mimeType:'audio/ogg; codecs=opus',data:Buffer.from('OggS')};
  assert.deepEqual(await ingestWhatsAppMessage(duplicated.transaction,{...packet,kind:'audio',audio}),
    {inserted:false,conversationId:1});
  assert.match(duplicated.writes[0].sql,/INSERT INTO crm.whatsapp_audio/);
  assert.deepEqual(duplicated.writes[0].values,[1,packet.messageId,'audio/ogg',audio.data]);
});

test('áudio da conversa aceita reprodução parcial e recusa intervalo impossível',async()=>{
  const url = '/api/whatsapp/conversations/7/messages/13/audio';
  const query = async (sql,params) => {
    assert.deepEqual(params,[7,13]);
    return {rows:[{mimeType:'audio/ogg',content:Buffer.from('OggS')} ]};
  };
  const response = {
    writeHead(status,headers) { this.status = status; this.headers = headers; return this; },
    end(data) { this.data = data; }
  };
  await handleWhatsApp({url,method:'GET',headers:{range:'bytes=0-1'}},response,{query});
  assert.equal(response.status,206);
  assert.equal(response.headers['Cache-Control'],'private, no-store');
  assert.equal(response.headers['Content-Range'],'bytes 0-1/4');
  assert.equal(response.data.toString(),'Og');
  await handleWhatsApp({url,method:'GET',headers:{range:'bytes=4-'}},response,{query});
  assert.equal(response.status,416);
  assert.equal(response.headers['Content-Range'],'bytes */4');
});

test('envio ao grupo reaproveita o pedido e fica separado das conversas individuais',async()=>{
  const request = {requestId:'c012f741-965e-4e03-a864-9baf5e7f54b8', author:'admin', text:'Teste'};
  const item = {id:1, text:request.text, status:'queued'};
  let previous;
  let inserts = 0;
  const query = async (sql, values) => {
    if (sql.includes('SELECT connected_account_id')) return {rows:[{accountId:packet.accountId}]};
    if (sql.includes('INSERT INTO crm.whatsapp_conversations')) {
      assert.deepEqual(values,[packet.accountId,'group:central-support']);
      return {rows:[]};
    }
    if (sql.includes('SELECT id FROM crm.whatsapp_conversations WHERE account_id=')) {
      return {rows:[{id:23}]};
    }
    if (sql.includes('INSERT INTO crm.whatsapp_outbox')) {
      assert.deepEqual(values,[request.requestId,23,request.text,request.author]);
      inserts++;
      previous = {...item, conversation_id:23, author:request.author, chatId:'group:central-support'};
      return {rows:[item]};
    }
    if (sql.includes('AND author=$2')) {
      assert.equal(values[2],'group:central-support');
      return {rows:values[1] === request.author ? [item] : []};
    }
    return {rows:previous ? [previous] : []};
  };
  const transaction = operation => operation({query});
  assert.deepEqual(await queueWhatsAppSupportGroupText(transaction,request),item);
  assert.deepEqual(await queueWhatsAppSupportGroupText(transaction,request),item);
  await assert.rejects(queueWhatsAppText(transaction,23,request),{status:409});
  await assert.rejects(queueWhatsAppSupportGroupText(transaction,{...request,text:'Outro'}),{status:409});
  assert.deepEqual(await getWhatsAppSupportGroupText(query,request),item);
  assert.equal(await getWhatsAppSupportGroupText(query,{...request,author:'outra conta'}),null);
  assert.equal(inserts,1);
});

test('atendimento preserva respostas e campanha filtra comunicados aceitos',async()=>{
  for (const view of ['inbox','campaign','all']) {
    await listWhatsAppConversations(async sql=>{
      assert.equal(sql.includes("x.direction='inbound'"),view==='inbox');
      assert.equal(sql.includes("o.status='accepted'"),view!=='all');
      return {rows:[]};
    },{view});
  }
  await assert.rejects(listWhatsAppConversations(async()=>assert.fail(),{view:'unknown'}),RangeError);
});
