import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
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

test('exige sessão antes de retornar histórico comercial', async () => {
  const config = {
    CRM_ADMIN_USER:'fixture',
    CRM_ADMIN_PASSWORD:'senha-ficticia-de-teste',
    CRM_SESSION_SECRET:'segredo-ficticio-para-historico-comercial',
    CRM_ENCRYPTION_KEY:'f'.repeat(64),
  };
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
    for (const path of ['008_commercial_workspace.sql','009_deal_stage_history.sql','023_record_activity.sql']) {
      await db.exec(await readFile(new URL('../migrations/'+path,import.meta.url),'utf8'));
    }
    await db.exec(`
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
