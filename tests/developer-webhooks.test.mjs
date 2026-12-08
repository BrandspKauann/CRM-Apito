import assert from 'node:assert/strict';
import {test} from 'node:test';
import {openDestinationAuthorization,sealDestinationAuthorization,signWebhook,webhookSecret} from '../developer-contract.mjs';
import {parseWebhookDestination,resolveWebhookDestination} from '../developer-webhook-transport.mjs';
import {processWebhookDelivery} from '../developer-webhook-worker.mjs';

const master=Buffer.alloc(32,3);

test('assina a entrega e protege a autorização do destino com vínculo ao cadastro',()=>{
  const secret=webhookSecret(master,'outgoing','webhook-1');
  assert.notEqual(secret,webhookSecret(master,'incoming','webhook-1'));
  assert.notEqual(signWebhook(secret,'100','delivery','{"a":1}'),signWebhook(secret,'100','different','{"a":1}'));
  assert.notEqual(signWebhook(secret,'100','delivery','{"a":1}'),signWebhook(secret,'100','delivery','{"a": 1}'));
  const sealed=sealDestinationAuthorization(master,'webhook-1','example-authorization');
  assert.equal(openDestinationAuthorization(master,'webhook-1',sealed),'example-authorization');
  assert.throws(()=>openDestinationAuthorization(master,'webhook-2',sealed));
});

test('só aceita HTTPS sem credenciais e endereços públicos resolvidos',async()=>{
  assert.throws(()=>parseWebhookDestination('http://example.com/event'),{code:'invalid_destination'});
  assert.throws(()=>parseWebhookDestination('https://example.com:8443/event'),{code:'invalid_destination'});
  assert.throws(()=>parseWebhookDestination('https://user:pass@example.com/event'),{code:'invalid_destination'});
  const lookupAddress=async()=>[{address:'93.184.216.34'}];
  assert.equal((await resolveWebhookDestination('https://example.com/event',{lookupAddress})).address,'93.184.216.34');
  await assert.rejects(resolveWebhookDestination('https://example.com/event',{lookupAddress:async()=>[
    {address:'93.184.216.34'},{address:'192.168.10.20'},
  ]}),{code:'non_public_destination'});
});

test('registra 2xx, reprograma falhas e encerra a quinta tentativa',async()=>{
  const writes=[];
  const query=async(_sql,values)=>{writes.push(values);};
  const delivery={id:'delivery',subscription_id:'webhook',lease_id:'lease',attempts:1,
    url:'https://example.com/event',payload:{event:'task.completed'}};
  await processWebhookDelivery(query,master,delivery,async(url,body,headers)=>{
    assert.equal(url,delivery.url);
    assert.equal(headers.signature,signWebhook(webhookSecret(master,'outgoing','webhook'),headers.timestamp,'delivery',body));
    return 204;
  });
  await processWebhookDelivery(query,master,delivery,async()=>301);
  await processWebhookDelivery(query,master,{...delivery,attempts:5},async()=>500);
  assert.deepEqual(writes,[
    ['delivery','lease','delivered',204,null,60],
    ['delivery','lease','pending',301,'http_301',60],
    ['delivery','lease','failed',500,'http_500',0],
  ]);
});
