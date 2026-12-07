import assert from 'node:assert/strict';
import {createECDH, createHash, randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {createTaskPushTransport, runTaskPushWork} from '../task-push-delivery.mjs';
import {normalizeTaskPushEndpoint, normalizeTaskPushSubscription} from '../task-push-target.mjs';

const keyPair = createECDH('prime256v1');
keyPair.setPrivateKey(Buffer.alloc(32,1));
const publicKey = keyPair.getPublicKey().toString('base64url');
const keys = {p256dh:publicKey,auth:randomBytes(16).toString('base64url')};

test('aceita endpoints Web Push conhecidos e chaves válidas', () => {
  for (const endpoint of [
    'https://fcm.googleapis.com/fcm/send/token',
    'https://wns2.example.notify.windows.com/w/?token=opaque%2Fhandle',
    'https://updates.push.services.mozilla.com/wpush/v2/token',
    'https://web.push.apple.com/opaque-token',
  ]) assert.deepEqual(normalizeTaskPushSubscription({endpoint,keys}),{endpoint,keys});
  for (const endpoint of [
    'http://fcm.googleapis.com/fcm/send/token',
    'https://fcm.googleapis.com.attacker.test/fcm/send/token',
    'https://localhost/wpush/v2/token',
    'https://fcm.googleapis.com:444/fcm/send/token',
    'https://user@fcm.googleapis.com/fcm/send/token',
    'https://fcm.googleapis.com/fcm/send/token#fragment',
  ]) assert.equal(normalizeTaskPushEndpoint(endpoint),null);
  assert.equal(normalizeTaskPushSubscription({
    endpoint:'https://fcm.googleapis.com/fcm/send/token',keys:{...keys,p256dh:'not-a-key'},
  }),null);
});

test('envia a notificação com chaves VAPID e impede redirecionamento do serviço Push', async () => {
  const subject = 'mailto:contato@example.test';
  const privateKey = keyPair.getPrivateKey().toString('base64url');
  const endpoint = 'https://fcm.googleapis.com/fcm/send/token';
  const notice = {id:12,remind_at:new Date().toISOString(),recipient:'hash'};
  const topics = new Set();
  let requests = 0;
  const send = createTaskPushTransport({subject,publicKey,privateKey},{
    webPush:{generateRequestDetails(subscription,payload,options) {
      assert.deepEqual(subscription,{endpoint,keys});
      assert.deepEqual(JSON.parse(payload),notice);
      assert.deepEqual(options.vapidDetails,{subject,publicKey,privateKey});
      assert.ok(options.TTL > 0 && options.TTL <= 86_400);
      assert.match(options.topic,/^[a-z0-9_-]{32}$/i);
      topics.add(options.topic);
      return {headers:{},body:Buffer.from('encrypted')};
    }},
    fetcher:async (destination, options) => {
      requests++;
      assert.equal(destination,endpoint);
      assert.equal(options.method,'POST');
      assert.equal(options.redirect,'error');
      return new Response(null,{status:429,headers:{'Retry-After':'42'}});
    },
  });
  for (let index=0; index<2; index++) assert.deepEqual(await send({endpoint,keys},notice),{status:429,retryAfter:'42'});
  assert.equal(topics.size,1);
  assert.deepEqual(await send({endpoint:'https://localhost/wpush/v2/token',keys},notice),{status:400});
  assert.equal(requests,2);
});

const pgLiteModule = process.env.CRM_TEST_PGLITE_MODULE;
test('isola o responsável, ignora sessões vencidas e respeita a resposta do provedor', {
  skip:!pgLiteModule && 'Defina CRM_TEST_PGLITE_MODULE para testar o despachante em PostgreSQL isolado.',
}, async () => {
  const {PGlite} = await import(pathToFileURL(pgLiteModule));
  const db = await PGlite.create();
  const query = db.query.bind(db);
  try {
    await db.exec(`
      CREATE ROLE crm_automation_worker;
      CREATE SCHEMA crm;
      CREATE SCHEMA crm_auth;
      CREATE TABLE crm.commercial_tasks (
        id integer PRIMARY KEY, due_on date NOT NULL, completed_at timestamptz, responsible text, created_by text, created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE crm_auth.sessions (digest text PRIMARY KEY, username text NOT NULL, expires_at timestamptz NOT NULL);
      GRANT USAGE ON SCHEMA crm TO crm_automation_worker;
    `);
    await db.exec(await readFile(new URL('../migrations/025_task_reminders.sql',import.meta.url),'utf8'));
    const {rows:[due]} = await query(`SELECT
        ((statement_timestamp() - interval '2 minutes') AT TIME ZONE 'America/Sao_Paulo')::date AS day,
        ((statement_timestamp() - interval '2 minutes') AT TIME ZONE 'America/Sao_Paulo')::time AS time`);
    await query(`INSERT INTO crm.commercial_tasks(id,due_on,assignee_username,reminder_time,completed_at) VALUES
      (1,$1,'anselmo',$2,NULL),(2,$1,'kauann',$2,NULL),(3,$1,'kauann',$2,now()),(4,$1,'kauann',$2,NULL)`,
    [due.day,due.time]);
    const devices = [
      ['anselmo','first',false],['anselmo','expired',true],['kauann','second',false],['kauann','gone',false],
    ];
    for (const [username,token,expired] of devices) {
      const digest = createHash('sha256').update(token).digest('hex');
      const endpoint = 'https://fcm.googleapis.com/fcm/send/' + token;
      const subscription = JSON.stringify({endpoint,keys});
      await query(`INSERT INTO crm_auth.sessions VALUES ($1,$2,now()+$3::integer*interval '1 hour')`,
        [digest,username,expired ? -1 : 3]);
      await query(`INSERT INTO crm.task_push_subscriptions(username,endpoint,subscription,created_at,expires_at,session_digest)
        SELECT username,$2,$3::jsonb,now()-interval '1 minute',expires_at,digest FROM crm_auth.sessions WHERE digest=$1`,
        [digest,endpoint,subscription]);
    }
    await db.exec('SET ROLE crm_automation_worker');
    const calls = [];
    const send = async ({endpoint}, notice) => {
      const token = endpoint.split('/').at(-1);
      calls.push([token,notice.id]);
      assert.equal(notice.recipient,createHash('sha256').update(token === 'first' ? 'anselmo' : 'kauann').digest('hex'));
      if (token === 'gone') return {status:410};
      if (notice.id === 4) throw Error('resposta ambígua');
      if (notice.id === 2 && calls.filter(([key,id]) => key==='second' && id===2).length === 1) return {status:429};
      return {status:201};
    };
    await runTaskPushWork({query,send});
    assert.deepEqual(calls,[['first',1],['second',2],['gone',2],['second',4]]);
    await query(`UPDATE crm.task_push_deliveries SET next_attempt_at=now() WHERE status='pending'`);
    await runTaskPushWork({query,send});
    await runTaskPushWork({query,send});
    assert.deepEqual(calls.slice(4),[['second',2]]);
    const {rows} = await query('SELECT task_id,status,attempts FROM crm.task_push_deliveries ORDER BY task_id');
    assert.deepEqual(rows,[
      {task_id:1,status:'sent',attempts:1},{task_id:2,status:'sent',attempts:2},{task_id:4,status:'failed',attempts:1},
    ]);
  } finally {
    await db.close();
  }
});
