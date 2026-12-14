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

test('unifica JIDs hospedados e comuns, sem tratar o LID como telefone', () => {
  const incoming = (remoteJid, remoteJidAlt) =>
    toMessage({...packet, key: {...packet.key, remoteJid, remoteJidAlt}}, options);
  const plain = toMessage(packet, options);
  assert.deepEqual(incoming('5521999991234:3@hosted'), plain);
  assert.deepEqual(incoming('123456789:4@hosted.lid', '5521999991234@hosted'), plain);
  const lid = incoming('123456789:4@hosted.lid');
  assert.equal(lid.chatId, '123456789@lid');
  assert.equal(lid.phone, '');
  assert.equal(accountIdOf('5511999990042:2@hosted'), accountId);
  assert.equal(accountIdOf('123456789:2@hosted.lid'), '123456789@lid');
  assert.equal(incoming('123456789@g.us', '5521999991234@hosted'), null);
});

test('desembrulha texto, áudio e documento sem alterar identidade ou data', () => {
  const device = message => ({deviceSentMessage: {message}});
  const temporary = message => ({ephemeralMessage: {message}});
  const decode = message => toMessage({...packet, message}, options);
  const text = {extendedTextMessage: {text: 'Mensagem teste'}};
  assert.deepEqual(decode(temporary(device(text))), decode(packet.message));
  const audio = {audioMessage: {
    mimetype: 'audio/ogg; codecs=opus', mediaKey: Buffer.alloc(32, 7),
    directPath: '/v/t62/voice.enc', fileLength: 19
  }};
  const voice = decode(device(temporary(audio)));
  assert.equal(voice.kind, 'audio');
  assert.equal(voice.audioSource.mimeType, 'audio/ogg');
  assert.deepEqual(voice, decode(audio));
  const doc = {documentMessage: {caption: 'Proposta'}};
  const wrapped = temporary({documentWithCaptionMessage: {message: device(doc)}});
  assert.deepEqual(decode(wrapped), decode(doc));
  assert.equal(decode(wrapped).text, 'Proposta');
  assert.equal(toMessage({...packet, message: wrapped, messageTimestamp: sentAt - 1}, options), null);
  assert.equal(toMessage({...packet, message: wrapped, messageTimestamp: Date.now()/1000 + 3600}, options), null);
});

test('não registra conteúdo de visualização única, protocolo ou envelopes vazios', () => {
  const cyclic = {};
  cyclic.ephemeralMessage = {message: cyclic};
  for (const content of [
    null, {}, cyclic, {deviceSentMessage: {}}, {conversation: ' '},
    {extendedTextMessage: {text: ''}}, {protocolMessage: {editedMessage: packet.message}},
    {viewOnceMessage: {message: packet.message}}, {viewOnceMessageV2: {message: packet.message}},
    {viewOnceMessageV2Extension: {message: packet.message}},
    {audioMessage: {viewOnce: true}}, {imageMessage: {viewOnce: true, caption: 'Privado'}}
  ]) {
    const message = {ephemeralMessage: {message: content}};
    assert.equal(toMessage({...packet, message}, options), null);
  }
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
