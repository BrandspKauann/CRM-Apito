import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openAuth } from './auth.mjs';
import { accountIdOf, toMessage } from './messages.mjs';

const accountId = accountIdOf('5511999990042:2@s.whatsapp.net');
const sentAt = 1700000000;
const options = { accountId, captureSince: sentAt * 1000 };
const packet = {
  key: { id: 'A.1', remoteJid: '123456789@lid', remoteJidAlt: '5521999991234@s.whatsapp.net', fromMe: false },
  pushName: 'Contato teste',
  message: { conversation: 'Mensagem teste' },
  messageTimestamp: sentAt
};

test('normaliza a conversa pelo telefone quando disponível nos dois sentidos', () => {
  const inbound = toMessage(packet, options);
  assert.deepEqual(inbound, {
    accountId: '5511999990042', chatId: '5521999991234@s.whatsapp.net', messageId: 'A.1',
    phone: '5521999991234', name: 'Contato teste', direction: 'inbound',
    sentAt: new Date(sentAt * 1000).toISOString(), kind: 'text', text: 'Mensagem teste'
  });
  const outbound = toMessage({
    ...packet,
    key: { id: 'A.2', remoteJid: packet.key.remoteJidAlt, remoteJidAlt: packet.key.remoteJid, fromMe: true },
    message: { deviceSentMessage: { message: { imageMessage: { caption: 'Legenda' } } } }
  }, options);
  assert.equal(outbound.chatId, inbound.chatId);
  assert.equal(outbound.direction, 'outbound');
  assert.equal(outbound.name, '');
  assert.equal(outbound.kind, 'image');
  assert.equal(outbound.text, 'Legenda');
  const lidOnly = toMessage({...packet, key: {...packet.key, remoteJidAlt: undefined}},options);
  assert.equal(lidOnly.chatId,'123456789@lid');
  assert.equal(lidOnly.phone,'');
  assert.equal(toMessage(packet, { ...options, historical: true }).historical, true);
});

test('ignora histórico anterior ao vínculo, grupos, status e eventos sem conteúdo', () => {
  assert.equal(toMessage(packet, { ...options, captureSince: sentAt * 1000 + 1 }), null);
  for (const remoteJid of ['123456789@g.us', 'status@broadcast', '123456789@newsletter']) {
    assert.equal(toMessage({ ...packet, key: { ...packet.key, remoteJid } }, options), null);
  }
  assert.equal(toMessage({ ...packet, message: { protocolMessage: {} } }, options), null);
  assert.equal(toMessage({ ...packet, key: { ...packet.key, id: 'inválido' } }, options), null);
});

test('preserva credenciais e fila sem duplicação após reabrir o armazenamento', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'apito-whatsapp-test-'));
  const database = join(directory, 'test.sqlite');
  const message = toMessage(packet, options);
  let auth;
  try {
    auth = openAuth(database);
    auth.setSessionStart(options.captureSince);
    auth.saveCreds({ me: { id: accountId } });
    await auth.state.keys.set({ session: { example: Buffer.from('chave de teste') } });
    assert.equal(auth.enqueue([message, message]), true);
    auth.close();
    auth = undefined;

    auth = openAuth(database);
    assert.equal(auth.sessionStart(), options.captureSince);
    assert.equal(auth.state.creds.me.id, accountId);
    assert.deepEqual((await auth.state.keys.get('session', ['example'])).example, Buffer.from('chave de teste'));
    const [item] = auth.queued();
    assert.deepEqual(item.message, message);
    assert.equal(auth.queued().length, 1);
    const audio = { mimeType: 'audio/ogg', data: Buffer.from('Áudio de teste') };
    auth.updateQueued(item.seq, { ...message, kind: 'audio', audio });
    auth.close();
    auth = openAuth(database);
    assert.deepEqual(auth.queued()[0].message.audio, audio);
    auth.reset();
    assert.equal(auth.state.creds.me, undefined);
    auth.complete(item.seq);
    assert.equal(auth.queued().length, 0);
  } finally {
    auth?.close();
    rmSync(database, { force: true });
    rmdirSync(directory);
  }
});
