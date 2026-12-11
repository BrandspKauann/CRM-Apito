import test from 'node:test';
import assert from 'node:assert/strict';
import { transcribeAudio } from './transcription.mjs';

const audio = {content: Buffer.from('OggS fake audio bytes'), mimeType:'audio/ogg'};
const response = value => new Response(JSON.stringify(value), {
  headers:{'content-type':'application/json'}
});

test('envia o áudio bruto para a API privada sem seguir redirecionamentos', async () => {
  const result = await transcribeAudio(audio, {
    endpoint:'http://whisper:8080/transcribe',
    timeoutMs:1_000,
    fetchImpl:async (url, options) => {
      assert.equal(String(url),'http://whisper:8080/transcribe');
      assert.equal(options.method,'POST');
      assert.equal(options.redirect,'error');
      assert.equal(new Headers(options.headers).get('content-type'),'audio/ogg');
      assert.deepEqual(Buffer.from(options.body),audio.content);
      assert.ok(options.signal instanceof AbortSignal);
      return response({text:'  Olá, posso confirmar o evento? \n'});
    }
  });
  assert.equal(result,'Olá, posso confirmar o evento?');
});

test('aceita silêncio quando o motor retorna uma transcrição vazia', async () => {
  const result = await transcribeAudio(audio, {fetchImpl:async () => response({text:' \n '})});
  assert.equal(result,'');
});

test('rejeita entradas inválidas antes de chamar o transcritor', async () => {
  for (const invalid of [
    {...audio, mimeType:'text/plain'},
    {...audio, content:Buffer.alloc(0)},
    {...audio, content:Buffer.alloc(4 * 1024 * 1024 + 1)}
  ]) {
    let sent = 0;
    await assert.rejects(() => transcribeAudio(invalid, {
      fetchImpl:async () => {
        sent++;
        return response({text:'Não deveria enviar'});
      }
    }));
    assert.equal(sent,0);
  }
});

test('classifica HTTP 400, 413, 415 e 422 como falhas permanentes', async () => {
  for (const status of [400,413,415,422]) {
    await assert.rejects(() => transcribeAudio(audio, {
      fetchImpl:async () => new Response('',{status})
    }), error => error.permanent === true);
  }
});

test('sinaliza indisponibilidade temporária sem marcar o áudio como inválido', async () => {
  for (const fetchImpl of [
    async () => new Response('',{status:429}),
    async () => new Response('',{status:503}),
    async () => { throw new Error('connection interrupted'); },
    async () => new Response('no JSON'),
    async () => response({text:123})
  ]) {
    await assert.rejects(() => transcribeAudio(audio,{fetchImpl}), error => error.permanent !== true);
  }
});

test('normaliza português sem guardar NUL e limita o texto de uma resposta grande', async () => {
  const untrusted = ' Oi\u0000, confirmac\u0327a\u0303o. ' + 'x'.repeat(17000);
  const result = await transcribeAudio(audio,{fetchImpl:async () => response({text:untrusted})});
  assert.ok(result.startsWith('Oi, confirmação.'));
  assert.equal(result.includes(String.fromCharCode(0)),false);
  assert.equal(result.length,16000);
});

test('cancela a API local se o processo pedir interrupção', async () => {
  const shutdown = new AbortController();
  const reason = new Error('shutdown');
  const pending = transcribeAudio(audio,{
    signal:shutdown.signal,
    fetchImpl:async (_url, {signal}) => new Promise((_resolve,reject) => {
      signal.addEventListener('abort',() => reject(signal.reason),{once:true});
    })
  });
  shutdown.abort(reason);
  await assert.rejects(pending,error => error === reason);
});
