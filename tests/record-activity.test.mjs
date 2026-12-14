import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {handleRecordActivity, normalizeLeadOriginOverride} from '../record-activity.mjs';

async function request(url,query,method='GET') {
  let response;
  const handled = await handleRecordActivity({url,method},{},{
    query,
    json:(_res,status,body) => { response={status,body}; },
  });
  return handled ? response : null;
}
const notQueried = () => assert.fail('A requisição inválida não deve consultar o banco');
const fixtureAuth = {
  CRM_ADMIN_USER:'fixture',
  CRM_ADMIN_PASSWORD:'senha-ficticia-de-teste',
  CRM_SESSION_SECRET:'segredo-ficticio-para-historico-comercial',
  CRM_ENCRYPTION_KEY:'f'.repeat(64),
};

test('exige sessão antes de retornar histórico comercial', async () => {
  const config = fixtureAuth;
  const previous = Object.fromEntries(Object.keys(config).map(key => [key,process.env[key]]));
  Object.assign(process.env,config);
  try {
    const {handler} = await import('../server.mjs');
    let result;
    const response = {
      writeHead(status,headers) { result = {status,headers}; return this; },
      end(value) { result.body = JSON.parse(value); },
    };
    await handler({method:'GET',url:'/api/record-activity/deals/1',headers:{}},response);
    assert.equal(result.status,401);
    assert.deepEqual(result.body,{error:'Acesso não autorizado'});
  } finally {
    for (const [key,value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key]=value;
    }
  }
});

test('valida a rota, o método, o identificador e o cursor antes da consulta', async () => {
  assert.equal(await request('/api/crm',notQueried),null);
  assert.equal((await request('/api/record-activity/deals/1',notQueried,'POST')).status,405);
  for (const path of ['deals/2147483648','people/1','contacts/0','deals/01','deals/1?before=invalido',
    'deals/1?before=invalido&before=outro']) {
    assert.equal((await request('/api/record-activity/'+path,notQueried)).status,400);
  }
  const malformedDay = Buffer.from(JSON.stringify(['2026-09-31T09:15:16.123001Z','task:3'])).toString('base64url');
  assert.equal((await request('/api/record-activity/deals/1?before='+malformedDay,notQueried)).status,400);
});

test('aceita origem declarada e limpeza sem converter números, controles ou objetos', () => {
  assert.equal(normalizeLeadOriginOverride('  Indicação  '),'Indicação');
  assert.equal(normalizeLeadOriginOverride('  '),null);
  assert.equal(normalizeLeadOriginOverride(''),null);
  assert.equal(normalizeLeadOriginOverride(null),null);
  assert.equal(normalizeLeadOriginOverride('x'.repeat(100)),'x'.repeat(100));
  for (const value of [undefined,99,{},['Site'],'Site\nKommo','Site\u202e','x'.repeat(101)]) {
    assert.equal(normalizeLeadOriginOverride(value),undefined);
  }
});

test('distingue ficha inexistente de uma ficha com histórico vazio', async () => {
  assert.equal((await request('/api/record-activity/deals/9',async () => ({rows:[]}))).status,404);
  const {body} = await request('/api/record-activity/deals/7',async (_sql,args) => {
    assert.deepEqual(args,[7,null,null,11]);
    return {rows:[{origin_override:null,source:null,event_id:null}]};
  });
  assert.deepEqual(body,{origin:null,capturedOrigin:null,items:[],next:null});
});

const pgLiteModule = process.env.CRM_TEST_PGLITE_MODULE || process.env.LEAD_NOTIFICATION_TEST_PGLITE_MODULE;
test('bloqueia alterações de etapa, funil e novas tarefas de oportunidades legadas sem vínculo', {
  skip: !pgLiteModule && 'Defina CRM_TEST_PGLITE_MODULE para usar PostgreSQL isolado.',
}, async t => {
  const {PGlite} = await import(pathToFileURL(pgLiteModule));
  const fixture = await PGlite.create();
  const config = {...fixtureAuth,DATABASE_URL:'postgresql://fixture@localhost/fixture',CRM_VPS_CONNECTION:''};
  const previous = Object.fromEntries(Object.keys(config).map(key => [key,process.env[key]]));
  Object.assign(process.env,config);

  async function run(sql,params) {
    if (params === undefined) return (await fixture.exec(sql)).at(-1);
    const result = await fixture.query(sql,params);
    return {...result,rowCount:result.rows.length};
  }
  t.mock.method(Pool.prototype,'query',run);
  t.mock.method(Pool.prototype,'connect',async () => ({query:run,release() {}}));
  const {handler} = await import('../server.mjs');
  const {closeDatabase} = await import('../db.mjs');
  const session = Buffer.from(JSON.stringify({user:fixtureAuth.CRM_ADMIN_USER,expires:Date.now()+60_000})).toString('base64url');
  const mac = createHmac('sha256',fixtureAuth.CRM_SESSION_SECRET).update(session).digest('base64url');
  async function api(method,url,body) {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]),{
      method,url,headers:{'content-type':'application/json',cookie:'crm_apito_session='+session+'.'+mac},
    });
    let response;
    await handler(req,{
      writeHead(status) { response={status}; return this; },
      end(value) { response.body=JSON.parse(value); },
    });
    return response;
  }
  try {
    await fixture.exec(`
      CREATE SCHEMA crm;
      CREATE SCHEMA brain;
      SET search_path TO crm,brain,public;
      CREATE TABLE brain.companies(id integer PRIMARY KEY,name text);
      CREATE TABLE brain.contacts(id integer PRIMARY KEY,name text,email text,merged_into integer);
      CREATE TABLE crm.deals(id integer PRIMARY KEY,name text NOT NULL,stage text NOT NULL,
        contact integer REFERENCES brain.contacts(id), company integer REFERENCES brain.companies(id));
      INSERT INTO brain.companies VALUES (1);
      INSERT INTO crm.deals VALUES (11,'Sem vínculo','Prospecção',NULL,NULL),(12,'Ligada à empresa','Prospecção',NULL,1);
    `);
    await fixture.exec(await readFile(new URL('../migrations/008_commercial_workspace.sql',import.meta.url),'utf8'));
    for (const path of ['019_crm_accounts.sql','025_task_reminders.sql','026_task_outcome.sql','043_voice_tasks.sql']) {
      await fixture.exec(await readFile(new URL('../migrations/'+path,import.meta.url),'utf8'));
    }
    const migration = await readFile(new URL('../migrations/024_deal_requires_link.sql',import.meta.url),'utf8');
    await fixture.exec(migration);
    await fixture.exec(migration);
    await assert.rejects(fixture.query("UPDATE deals SET name='Mutação sem vínculo' WHERE id=11"),{code:'23514'});
    await assert.rejects(fixture.query("INSERT INTO deals(id,name,stage) VALUES (13,'Novo sem vínculo','Prospecção')"),{code:'23514'});
    const missingLink = {status:409,body:{error:'Vincule a oportunidade a um contato ou a uma empresa.'}};
    const tasks = '/api/commercial-workspace/tasks';
    const task = {title:'Preparar apresentação',kind:'task',responsible:'Equipe de teste',due_on:'2026-12-10'};
    assert.deepEqual(await api('PATCH','/api/deals/11',{stage:'Proposta'}),missingLink);
    assert.equal((await api('PATCH','/api/deals/99',{stage:'Proposta'})).status,404);
    assert.deepEqual(await api('PATCH','/api/deals/12',{stage:'Proposta'}),{status:200,body:{id:12,stage:'Proposta'}});
    assert.deepEqual(await api('PUT','/api/commercial-workspace/deals/11/pipeline',{pipeline_id:1}),missingLink);
    assert.equal((await api('PUT','/api/commercial-workspace/deals/12/pipeline',{pipeline_id:1})).status,200);
    assert.deepEqual(await api('POST',tasks,{...task,deal_id:11}),missingLink);
    const linkedTask = await api('POST',tasks,{...task,deal_id:12});
    assert.equal(linkedTask.status,201);
    assert.deepEqual(await api('PATCH',tasks+'/'+linkedTask.body.id,{...task,deal_id:11}),missingLink);
    assert.equal((await api('POST',tasks,{...task,company_id:1})).status,201);
    assert.deepEqual((await fixture.query('SELECT stage FROM deals WHERE id=11')).rows,[{stage:'Prospecção'}]);
    await fixture.query('UPDATE deals SET company=1 WHERE id=11');
    assert.equal((await api('PATCH','/api/deals/11',{stage:'Proposta'})).status,200);
    assert.equal((await api('POST',tasks,{...task,deal_id:11})).status,201);
    const linkedBoard = tasks+'/board?date=2026-12-10';
    const initialBoard = await api('GET',linkedBoard,{});
    assert.equal(initialBoard.status,200);
    assert.deepEqual(Object.keys(initialBoard.body.columns),['overdue','today','scheduled','undated','completed','not_done']);
    assert.equal(initialBoard.body.columns.today.total,3);
    assert.ok(initialBoard.body.columns.today.items.every(item=>item.due_on==='2026-12-10' && item.status==='pending'));
    assert.equal((await api('GET',tasks+'/board?date=2026-02-30',{})).status,400);
    assert.equal((await api('GET',linkedBoard+'&offset=24',{})).status,400);
    const taskPath = tasks+'/'+linkedTask.body.id;
    assert.equal((await api('PATCH',taskPath,{status:null})).status,400);
    assert.equal((await api('PATCH',taskPath,{status:'not_done',reason:'x'.repeat(501)})).status,400);
    const cancelled = await api('PATCH',taskPath,{status:'not_done',reason:'  Cliente cancelou  '});
    assert.equal(cancelled.body.status,'not_done');
    assert.equal(cancelled.body.not_done_reason,'Cliente cancelou');
    assert.ok(cancelled.body.completed_at);
    const outcome = (await api('GET',linkedBoard,{})).body.columns;
    assert.equal(outcome.not_done.items[0].id,linkedTask.body.id);
    assert.equal(outcome.today.total,2);
    assert.equal((await api('GET',tasks,{})).body.items.length,2);
    assert.equal((await api('GET',taskPath,{})).body.not_done_reason,'Cliente cancelou');
    const reopened = await api('PATCH',taskPath,{status:'pending'});
    assert.deepEqual(reopened.body,{id:linkedTask.body.id,completed_at:null,not_done_reason:null,status:'pending'});
    const done = await api('PATCH',taskPath,{status:'completed'});
    assert.equal(done.body.status,'completed');
    assert.equal(done.body.not_done_reason,null);
    const otherDay = (await api('GET',tasks+'/board?date=2026-12-11',{})).body.columns;
    assert.equal(otherDay.completed.total,1);
    assert.equal(otherDay.overdue.total,2);
    assert.equal(otherDay.today.total,0);
    await fixture.query(`INSERT INTO crm.commercial_tasks(title,kind,responsible,due_on,created_by)
      SELECT 'Agendada '||number,'task','teste',date '2026-12-11'+number,'teste'
      FROM generate_series(1,26) AS number`);
    const undatedTask=await api('POST',tasks,{...task,deal_id:12,due_on:null,reminder_time:''});
    assert.equal(undatedTask.status,201);
    const undated=(await api('GET',linkedBoard,{})).body.columns.undated;
    assert.equal(undated.total,1);
    assert.equal(undated.items[0].due_on,null);
    const first = (await api('GET',linkedBoard,{})).body.columns.scheduled;
    const last = (await api('GET',linkedBoard+'&column=scheduled&offset='+first.next,{})).body.columns;
    assert.equal(first.total,26);
    assert.equal(first.items.length,24);
    assert.deepEqual(Object.keys(last),['scheduled']);
    assert.equal(last.scheduled.items.length,2);
    assert.equal(last.scheduled.next,null);
    assert.equal(last.scheduled.total,26);
    assert.equal(new Set([...first.items,...last.scheduled.items].map(item=>item.id)).size,26);
  } finally {
    await closeDatabase();
    await fixture.close();
    for (const [key,value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key]=value;
    }
  }
});

test('reúne eventos persistidos do vínculo correto e pagina incluindo frações de milissegundo', {
  skip: !pgLiteModule && 'Defina CRM_TEST_PGLITE_MODULE para usar PostgreSQL isolado.',
}, async () => {
  const {PGlite} = await import(pathToFileURL(pgLiteModule));
  const db = await PGlite.create();
  try {
    await db.exec(`
      CREATE SCHEMA crm;
      CREATE SCHEMA brain;
      CREATE TABLE brain.companies(id integer PRIMARY KEY);
      CREATE TABLE brain.contacts(id integer PRIMARY KEY,company integer REFERENCES brain.companies(id));
      CREATE TABLE crm.deals(id integer PRIMARY KEY,name text NOT NULL,stage text NOT NULL,
        contact integer REFERENCES brain.contacts(id), company integer REFERENCES brain.companies(id));
    `);
    for (const path of ['008_commercial_workspace.sql','009_deal_stage_history.sql','023_record_activity.sql','026_task_outcome.sql']) {
      await db.exec(await readFile(new URL('../migrations/'+path,import.meta.url),'utf8'));
    }
    await db.exec(`
      ALTER TABLE crm.commercial_inbox ADD COLUMN IF NOT EXISTS attribution jsonb DEFAULT '{}';
      CREATE TABLE crm.whatsapp_conversations(id int,contact_id int,chat_id text);
      CREATE TABLE crm.whatsapp_messages(id int,conversation_id int,direction text,kind text,sent_at timestamptz,text text);
      CREATE SCHEMA kommo_import;
      CREATE TABLE kommo_import.records(account_id bigint,kind text,source_id text,payload jsonb);
      INSERT INTO brain.companies VALUES (1),(2),(3);
      INSERT INTO brain.contacts VALUES (101,1),(102,2);
      INSERT INTO crm.deals(id,name,stage,contact,company) VALUES
        (11,'Reunião comercial','Em contato',101,1),
        (12,'Encontro','Prospecção',101,NULL),
        (13,'Externo','Proposta',102,2),
        (14,'Vínculo direto','Proposta',101,2);
      DELETE FROM crm.deal_stage_history;
      INSERT INTO crm.deal_stage_history(deal_id,stage,created,occurred_at) VALUES
        (11,'Prospecção',true,'2026-11-20 10:00:00+00'),
        (11,'Em contato',false,'2026-11-20 10:00:01+00'),
        (12,'Prospecção',true,'2026-11-20 10:30:00+00'),
        (13,'Proposta',true,'2026-11-20 10:30:00+00'),
        (14,'Proposta',true,'2026-11-20 10:50:00+00');
      INSERT INTO crm.commercial_inbox(title,source,status,created_by,created_at,converted_deal_id)
        VALUES ('Pedido','form','converted','teste','2026-11-20 09:59:00+00',11);
      INSERT INTO crm.commercial_tasks(title,kind,responsible,due_on,deal_id,contact_id,company_id,
        created_by,created_at,completed_at)
        VALUES ('Retornar','followup','teste','2026-11-21',11,101,1,'teste',
          '2026-11-20 11:00:00.000001+00','2026-11-20 11:01:00+00');
      INSERT INTO crm.commercial_tasks(title,kind,responsible,due_on,deal_id,
        created_by,created_at)
        SELECT 'Tarefa '||n,'task','teste','2026-11-21',11,'teste','2026-11-20 11:00:00+00'::timestamptz
          + n * interval '1 microsecond' FROM generate_series(2,12) n;
      INSERT INTO crm.commercial_profile_notes(contact_id,company_id,note,created_by,created_at)
        VALUES (101,NULL,'Nota do contato','teste','2026-11-20 14:00:00+00'),
          (NULL,1,'Nota da empresa','teste','2026-11-20 14:00:00+00'),
          (102,NULL,'Nota sem vínculo','teste','2026-11-20 14:00:00+00');
      UPDATE crm.deals SET lead_origin_override='Indicação direta' WHERE id=11;
    `);
    const query = db.query.bind(db);
    const list = async path => {
      const items = [];
      let next;
      let body;
      for (let pages=0;pages<3;pages++) {
        const response = await request('/api/record-activity/'+path+(next?'?before='+next:''),query);
        assert.equal(response.status,200);
        body=response.body;
        items.push(...body.items);
        next=body.next;
        if (!next) break;
      }
      assert.equal(next,null);
      assert.equal(new Set(items.map(item => item.id)).size,items.length);
      return {...body,items};
    };
    const deal = await list('deals/11');
    assert.equal(deal.origin,'Indicação direta');
    assert.equal(deal.capturedOrigin,'Formulário do site');
    assert.equal(deal.items.length,16);
    assert.deepEqual(deal.items.slice(0,3).map(item => item.text),
      ['Tarefa concluída: Retornar','Tarefa adicionada: Tarefa 12','Tarefa adicionada: Tarefa 11']);
    assert.ok(deal.items.some(item => item.text === 'Lead recebido pelo formulário do site'));
    assert.ok(deal.items.some(item => item.text === 'Etapa alterada para Em negociação'));

    const contact = await list('contacts/101');
    assert.ok(contact.items.some(item => item.text === 'Nota adicionada: Nota do contato'));
    assert.ok(contact.items.some(item => item.text.includes('Vínculo direto')));
    assert.ok(!contact.items.some(item => item.text.includes('Nota da empresa')));
    const company = await list('companies/1');
    assert.ok(company.items.some(item => item.text === 'Nota adicionada: Nota da empresa'));
    assert.ok(company.items.some(item => item.text.includes('Encontro')));
    assert.ok(!company.items.some(item => item.text.includes('Externo') || item.text.includes('Vínculo direto')));
    assert.deepEqual((await list('companies/3')).items,[]);

    await db.query('UPDATE crm.deals SET lead_origin_override=NULL WHERE id=$1',[11]);
    assert.equal((await list('deals/11')).origin,'Formulário do site');
  } finally {
    await db.close();
  }
});
