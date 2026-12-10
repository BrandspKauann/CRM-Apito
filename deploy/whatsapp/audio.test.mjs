import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createHmac } from 'node:crypto';
import { getMediaKeys } from '@whiskeysockets/baileys';
import { maxWhatsAppAudioBytes } from '../../whatsapp-audio.mjs';
import { audioSourceOf, downloadAudio } from './audio.mjs';

const metadata = {
  mimetype: 'audio/ogg; codecs=opus',
  mediaKey: Buffer.alloc(32, 7),
  directPath: '/v/t62/voice.enc?test=1',
  url: 'https://a.whatsapp.net/not-a-delivery-address',
  fileLength: 19
};

test('valida origem, tipo e tamanho do áudio antes de tentar o download', () => {
  const source = audioSourceOf(metadata);
  assert.equal(source.mimeType, 'audio/ogg');
  assert.equal(source.url, 'https://mmg.whatsapp.net/v/t62/voice.enc?test=1');
  assert.equal(audioSourceOf({ ...metadata, mimetype: 'text/html' }), null);
  assert.equal(audioSourceOf({ ...metadata, mediaKey: Buffer.alloc(16) }), null);
  assert.equal(audioSourceOf({ ...metadata, fileLength: maxWhatsAppAudioBytes + 1 }), null);
  assert.equal(audioSourceOf({ ...metadata, viewOnce: true }), null);
  assert.equal(audioSourceOf({ ...metadata, directPath: null, url: 'https://mmg.whatsapp.net.invalid/audio' }), null);
});

test('autentica e decifra o áudio sem permitir redirecionamento', async () => {
  const data = Buffer.from('amostra de audio');
  const { cipherKey, iv, macKey } = await getMediaKeys(metadata.mediaKey, 'audio');
  const cipher = createCipheriv('aes-256-cbc', cipherKey, iv);
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
  const mac = createHmac('sha256', macKey).update(iv).update(encrypted).digest().subarray(0, 10);
  const content = Buffer.concat([encrypted, mac]);
  const source = audioSourceOf(metadata);
  const received = await downloadAudio(source, {
    fetchMedia: async (url, options) => {
      assert.equal(url, source.url);
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal instanceof AbortSignal);
      return new Response(content);
    }
  });
  assert.deepEqual(received, { mimeType: 'audio/ogg', data });
  content[0] ^= 1;
  assert.equal(await downloadAudio(source, { fetchMedia: async () => new Response(content) }), null);
});

test('cancela uma resposta que ultrapassa o limite durante a leitura', async () => {
  let canceled = false;
  const source = audioSourceOf(metadata);
  const body = new ReadableStream({
    start(controller) { controller.enqueue(Buffer.alloc(maxWhatsAppAudioBytes + 27)); },
    cancel() { canceled = true; }
  });
  assert.equal(await downloadAudio(source, { fetchMedia: async () => new Response(body) }), null);
  assert.equal(canceled, true);
});
