import assert from 'node:assert/strict';
import {createECDH, createHash, randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {handleTaskReminders, resolveTaskAssignee} from '../task-reminders.mjs';

const pgLiteModule = process.env.CRM_TEST_PGLITE_MODULE;
const base = '/api/task-reminders';
const receiver = 'responsavel@example.test';
const other = 'outro@example.test';
const digest = 'a'.repeat(64);
const recipient = user => createHash('sha256').update(user).digest('hex');

test('somente o responsável recebe, lê e valida o lembrete, e sair revoga a inscrição', {
  skip: !pgLiteModule && 'Defina CRM_TEST_PGLITE_MODULE para usar PostgreSQL isolado.',
}, async () => {
  const {PGlite} = await import(pathToFileURL(pgLiteModule));
  const db = await PGlite.create();
  try {
    await db.exec(`CREATE SCHEMA crm; CREATE SCHEMA brain;
      CREATE ROLE brain_crm; CREATE ROLE crm_automation_worker;
      CREATE TABLE crm.deals(id int PRIMARY KEY);
      CREATE TABLE brain.contacts(id int PRIMARY KEY); CREATE TABLE brain.companies(id int PRIMARY KEY);`);
    for (const path of ['008_commercial_workspace.sql','019_crm_accounts.sql','025_task_reminders.sql','025_task_reminders.sql']) {
      await db.exec(await readFile(new URL('../migrations/'+path,import.meta.url),'utf8'));
    }
    const query = async (sql, values) => {
      const result = await db.query(sql, values);
      return {...result, rowCount: result.affectedRows ?? result.rows.length};
    };
    const testKey = createECDH('prime256v1');
    testKey.generateKeys();
    const publicKey = testKey.getPublicKey().toString('base64url');
    const subscription = {endpoint:'https://fcm.googleapis.com/fcm/send/teste-local',
      keys:{p256dh:publicKey,auth:randomBytes(16).toString('base64url')}};

    async function request(user, path = '', method = 'GET', body, headers = {}) {
      let result;
      const handled = await handleTaskReminders({url:base+path,method,headers:{
        'content-type':'application/json','x-crm-reminder-user':encodeURIComponent(user),...headers,
      }},{},{
        query,json:(_res,status,value) => {result={status,body:value};},
        sameOrigin:() => true, readJson:async () => body,
        username:() => user, sessionDigest:() => digest, legacyUsers:['Kauann'], publicKey,
      });
      assert.equal(handled,true);
      return result;
    }
    await query(`INSERT INTO crm_auth.accounts(email,name,password_hash,two_factor)
      VALUES ($1,'Pessoa Responsável',repeat('x',40),false)`,[receiver]);
    const assignees = await request(receiver,'/assignees');
    assert.deepEqual(assignees.body.items,[{username:receiver,name:'Pessoa Responsável'},{username:'Kauann',name:'Kauann'}]);
    assert.equal((await resolveTaskAssignee(query,['Kauann'],'kauann')).username,'Kauann');
    assert.equal(await resolveTaskAssignee(query,['Kauann'],'Pessoa Responsável'),null);
    await query(`INSERT INTO crm_auth.sessions(digest,username,expires_at)
      VALUES ($1,$2,now()+interval '1 day')`,[digest,receiver]);
    const seed = `INSERT INTO crm.commercial_tasks(title,kind,responsible,due_on,assignee_username,reminder_time,created_by,completed_at)
      SELECT title,'task','Nome em comum',local::date,owner,local::time,'autor',finalizado
      FROM (VALUES ('Para mim',$1::text,interval '-2 minutes',null::timestamptz),
        ('Para outro',$2::text,interval '-2 minutes',null::timestamptz),
        ('Ainda não venceu',$1::text,interval '1 hour',null::timestamptz),
        ('Já concluída',$1::text,interval '-2 minutes',now()),
        ('Sem vínculo',null::text,interval '-2 minutes',null::timestamptz)) AS inputs(title,owner,shift,finalizado)
      CROSS JOIN LATERAL (SELECT (now()+shift) AT TIME ZONE 'America/Sao_Paulo' AS local) AS scheduled`;
    await query(seed,[receiver,other]);
    const myList = await request(receiver);
    const otherList = await request(other);
    assert.deepEqual(myList.body.items.map(row => row.title), ['Para mim']);
    assert.deepEqual(otherList.body.items.map(row => row.title), ['Para outro']);
    assert.equal(myList.body.unreadCount,1);
    assert.equal((await request(null)).status,401);

    const item = myList.body.items[0];
    const body = {id:item.id,remind_at:new Date(item.remind_at).toISOString()};
    const url = '/'+item.id+'?at='+encodeURIComponent(body.remind_at)+'&recipient=';
    assert.equal((await request(other,url+recipient(receiver))).status,404);
    assert.equal((await request(other,url+recipient(other))).status,404);
    assert.equal((await request(receiver,url+recipient(receiver))).status,200);
    await request(other,'/read','POST',body);
    assert.equal((await request(receiver)).body.unreadCount,1);
    await request(receiver,'/read','POST',body);
    assert.equal((await request(receiver)).body.unreadCount,0);
    assert.equal((await request(receiver,'/subscription','PUT',subscription,{'sec-fetch-site':'cross-site'})).status,403);
    assert.equal((await request(other,'/subscription','PUT',subscription,{'x-crm-reminder-user':encodeURIComponent(receiver)})).status,409);
    assert.equal((await request(other,'/subscription','PUT',subscription)).status,401);
    assert.equal((await request(receiver,'/subscription','PUT',subscription)).status,200);
    assert.equal((await request(receiver,'/subscription','PUT',subscription)).status,200);
    await request(other,'/subscription','DELETE',{endpoint:subscription.endpoint});
    const active = 'SELECT username FROM crm.task_push_subscriptions';
    assert.deepEqual((await query(active)).rows,[{username:receiver}]);

    await query('UPDATE crm.commercial_tasks SET assignee_username=$2 WHERE id=$1',[item.id,other]);
    assert.equal((await request(receiver,url+recipient(receiver))).status,404);
    assert.equal((await request(other,url+recipient(receiver))).status,404);
    await query('DELETE FROM crm_auth.sessions WHERE digest=$1',[digest]);
    assert.deepEqual((await query(active)).rows,[]);
  } finally {
    await db.close();
  }
});
