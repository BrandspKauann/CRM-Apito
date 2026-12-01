import test from 'node:test';
import assert from 'node:assert/strict';
import { createWhatsAppSender } from './outbound.mjs';

const providerId = '3EB0ABC123';
const job = {id:12,accountId:'5511999990001',chatId:'5511999990002@s.whatsapp.net',text:'Mensagem de teste'};

test('envia para a conversa e só repete a confirmação após falha do banco', async () => {
  const sends = [];
  const endings = [];
  const socket = {sendMessage: async (...args) => {
    sends.push(args);
    return {key:{id:providerId}};
  }};
  let claims = 0;
  const sendNext = createWhatsAppSender({
    connection: () => ({socket, accountId:job.accountId}),
    claim: async id => {
      assert.equal(id,job.accountId);
      return claims++ === 0 ? job : null;
    },
    finish: async (...args) => {
      endings.push(args);
      if (endings.length === 1) throw Error('Banco indisponível');
    },
    messageId: () => providerId
  });

  await assert.rejects(sendNext(),/Banco indisponível/);
  await sendNext();
  assert.deepEqual(sends,[[job.chatId,{text:job.text,linkPreview:null},{messageId:providerId}]]);
  assert.deepEqual(endings,[[job.id,'accepted',providerId],[job.id,'accepted',providerId]]);
  assert.equal(claims,1);
});

test('impede envio para grupo, conta diferente ou sessão substituída', async () => {
  const socket = {sendMessage: () => assert.fail('Não deveria enviar')};
  for (const [row,replacement] of [
    [{...job, chatId:'5511999990002@g.us'},socket],
    [{...job, accountId:'5521999990001'},socket],
    [job,{...socket}]
  ]) {
    let first = true;
    const sendNext = createWhatsAppSender({
      connection: () => {
        const current = first ? socket : replacement;
        first = false;
        return {socket:current,accountId:job.accountId};
      },
      claim: async () => row,
      finish: async (...args) => assert.deepEqual(args,[job.id,'failed',null]),
      messageId: () => providerId
    });
    await sendNext();
  }
});

test('marca falha de transporte como envio incerto', async () => {
  const socket = {sendMessage: async () => { throw Error('Socket encerrado'); }};
  const sendNext = createWhatsAppSender({
    connection: () => ({socket,accountId:job.accountId}),
    claim: async () => job,
    finish: async (...args) => assert.deepEqual(args,[job.id,'unknown',providerId]),
    messageId: () => providerId
  });
  await sendNext();
});
