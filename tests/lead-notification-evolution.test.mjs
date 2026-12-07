import assert from 'node:assert/strict';
import test from 'node:test';
import {createLeadNotificationTransport} from '../lead-notification-evolution.mjs';

const origin = 'https://evolution.apitodemestre.com.br';
const instance = 'central-suporte-apito';
const instanceToken = 'token-ficticio-de-teste';
const groupId = '120363000000000001@g.us';
const otherId = '120363000000000002@g.us';
const statePath = '/instance/connectionState/' + instance;
const groupPath = '/group/fetchAllGroups/' + instance + '?getParticipants=false';
const sendPath = '/message/sendText/' + instance;
const matchingGroup = {subject: 'Central Suporte - Apito', id: groupId};
const receipt = {key: {remoteJid: groupId, id: 'TEST123', fromMe: true}, status: 'PENDING'};

function setup({state = 'open', groups = [matchingGroup], onSend = () => Response.json(receipt, {status: 201})} = {}) {
  const calls = [];
  const transport = createLeadNotificationTransport({
    instanceToken,
    groupId,
    fetchImpl: async (url, options) => {
      assert.equal(new URL(url).origin, origin);
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.apikey, instanceToken);
      const route = url.slice(origin.length);
      calls.push({route, options});
      if (route === statePath) {
        return Response.json({instance: {state, instanceName: instance}});
      }
      if (route === groupPath) return Response.json(groups);
      assert.equal(route, sendPath);
      return onSend();
    },
  });
  return {transport, calls};
}

test('valida a instância e encaminha apenas ao grupo fixado, com recibo do provedor', async () => {
  const {transport, calls} = setup();
  assert.equal(await transport.check(), true);
  assert.deepEqual(calls.map(({route}) => route), [statePath, groupPath]);
  assert.deepEqual(await transport.send('Aviso de teste local'), {state: 'accepted', messageId: 'TEST123'});
  assert.deepEqual(calls.slice(2).map(({route}) => route), [statePath, groupPath, sendPath]);
  assert.deepEqual(calls.map(({options}) => options.method), ['GET', 'GET', 'GET', 'GET', 'POST']);
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), {
    number: groupId, text: 'Aviso de teste local', linkPreview: false,
  });
});

test('adianta a validação de conexão e não envia se JID ou título do grupo divergirem', async () => {
  for (const config of [
    {state: 'close'},
    {groups: []},
    {groups: [{...matchingGroup, id: otherId}]},
    {groups: [{...matchingGroup, subject: 'Nome novo'}]},
    {groups: [matchingGroup, {...matchingGroup, id: otherId}]},
  ]) {
    const {transport, calls} = setup(config);
    assert.deepEqual(await transport.send('Aviso de teste local'), {state: 'deferred'});
    assert.equal(calls.some(({options}) => options.method === 'POST'), false);
  }
});

test('uma resposta ambígua após POST deixa estado desconhecido sem repetir envio', async () => {
  for (const onSend of [
    () => {throw new TypeError('timeout simulado');},
    () => new Response('{}', {status: 504}),
    () => Response.json({...receipt, key: {...receipt.key, remoteJid: otherId}}, {status: 201}),
    () => Response.json({...receipt, status: 'ERROR'}, {status: 201}),
    () => Response.json(receipt, {status: 201, headers: {'content-length': '65537'}}),
  ]) {
    const {transport, calls} = setup({onSend});
    assert.deepEqual(await transport.send('Aviso de teste local'), {state: 'unknown'});
    assert.equal(calls.filter(({options}) => options.method === 'POST').length, 1);
  }
});

test('distingue recusas de credencial e valida mensagem e grupo antes do envio', async () => {
  assert.throws(() => createLeadNotificationTransport({instanceToken, groupId: '5511999999999'}), TypeError);
  assert.throws(() => createLeadNotificationTransport({instanceToken: 'com\r\nquebra', groupId}), TypeError);
  const {transport, calls} = setup({onSend: () => new Response('', {status: 401})});
  assert.deepEqual(await transport.send(' '), {state: 'rejected'});
  assert.deepEqual(await transport.send('á'.repeat(2_049)), {state: 'rejected'});
  assert.equal(calls.length, 0);
  assert.deepEqual(await transport.send('Aviso de teste local'), {state: 'rejected'});
  assert.equal(calls.filter(({options}) => options.method === 'POST').length, 1);
});
