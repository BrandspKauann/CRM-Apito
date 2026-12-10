import assert from 'node:assert/strict';
import test from 'node:test';
import { createWhatsAppProfilePhotoWorker, downloadProfilePhoto } from './profile-photos.mjs';

const photoUrl = 'https://pps.whatsapp.net/v/t61/avatar.jpg';
const jpeg = Buffer.from([255, 216, 255, 224, 255, 217]);
const photoResponse = (content = jpeg, type = 'image/jpeg') =>
  new Response(content, { headers: { 'Content-Type': type } });
const request = {
  id: 7,
  chatId: '5511999900001@s.whatsapp.net',
  requestedAt: '2026-12-10 12:01:02.123456+00'
};
const accountId = '5500000000010';

test('baixa somente miniaturas HTTPS permitidas, sem seguir redirecionamentos', async () => {
  for (const rejected of [
    'http://pps.whatsapp.net/avatar.jpg', 'https://pps.whatsapp.net.invalid/avatar.jpg',
    'https://pps.whatsapp.net:8001/avatar.jpg', 'https://conta@pps.whatsapp.net/avatar.jpg',
    'https://www.whatsapp.net/avatar.jpg', 'https://127.0.0.1/avatar.jpg'
  ]) {
    assert.equal(await downloadProfilePhoto(rejected, () => assert.fail('Destino não permitido')), null);
  }
  const photo = await downloadProfilePhoto(photoUrl, async (url, options) => {
    assert.equal(url.href, photoUrl);
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    return photoResponse();
  });
  assert.deepEqual(photo, { mimeType: 'image/jpeg', content: jpeg });
  assert.equal(await downloadProfilePhoto(photoUrl, async () => photoResponse(jpeg, 'image/png')), null);
  assert.equal(await downloadProfilePhoto(photoUrl, async () => photoResponse(Buffer.from('html'))), null);
});

test('interrompe a transferência se ultrapassar 256 KiB', async () => {
  let canceled = false;
  const body = new ReadableStream({
    start(stream) { stream.enqueue(Buffer.alloc(262145)); },
    cancel() { canceled = true; }
  });
  assert.equal(await downloadProfilePhoto(photoUrl, async () => photoResponse(body)), null);
  assert.equal(canceled, true);
});

test('grava o resultado apenas para pedido e número ativo da conversa real', async () => {
  const socket = { async profilePictureUrl(jid, type, timeout) {
    assert.equal(jid, request.chatId);
    assert.equal(type, 'preview');
    assert.equal(timeout, 6000);
    return photoUrl;
  }};
  const result = { mimeType: 'image/jpeg', content: jpeg };
  const queries = [];
  const checkNext = createWhatsAppProfilePhotoWorker({
    connection: () => ({ socket, accountId }),
    query: async (sql, values) => { queries.push({ sql, values }); return { rows: [request] }; },
    download: async url => { assert.equal(url, photoUrl); return result; }
  });
  await checkNext();
  assert.equal(queries.length, 2);
  assert.deepEqual(queries[0].values, [accountId]);
  assert.deepEqual(queries[1].values, [request.id, request.requestedAt, jpeg, 'image/jpeg', accountId]);
  assert.match(queries[1].sql, /c\.connected_account_id=w\.account_id/);
});

test('foto privada usa resultado vazio e troca de sessão descarta acesso anterior', async () => {
  let connection;
  const socket = { async profilePictureUrl() { throw Error('Foto indisponível'); } };
  const queries = [];
  const checkNext = createWhatsAppProfilePhotoWorker({
    connection: () => connection,
    query: async (sql, values) => { queries.push({sql, values}); return { rows: [request] }; },
    download: () => assert.fail('A foto não foi liberada')
  });
  connection = { socket, accountId };
  await checkNext();
  assert.equal(queries.length, 2);
  assert.deepEqual(queries[1].values.slice(2, 4), [null, null]);
  socket.profilePictureUrl = async () => { connection = null; throw Error('Sessão desligada'); };
  await checkNext();
  assert.equal(queries.length, 3);
});
