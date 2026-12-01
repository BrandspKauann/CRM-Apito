import assert from 'node:assert/strict';
import test from 'node:test';
import {getWhatsAppConversation,ingestWhatsAppMessage,listWhatsAppConversations} from '../whatsapp-store.mjs';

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
    if (sql.includes('FROM brain.contacts')) {
      assert.deepEqual(values,[['5511999900001','005511999900001','11999900001']]);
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
