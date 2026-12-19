import {createHmac,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {queueWebsiteLeadNotification, runWebsiteLeadNotification} from '../website-lead-notifications.mjs';
import {handleWebsiteLeads} from '../website-leads.mjs';

const entry = {source_ref:'site:reference-for-synthetic-lead',created_at:new Date('2026-12-07T15:03:00Z')};
const lead = {
  id:1, dealId:21, name:'Pessoa sintética', phone:'5511990000000', service:'Dinâmica fictícia',
  attendees:'20 a 50', attendance:'São Paulo',
  attribution:{
    utm_source:'google', utm_medium:'cpc', utm_campaign:'dinamica', utm_content:'grupo-1',
    utm_term:'evento', referrer_host:'www.google.com.br', click_signals:['gclid'],
  },
  origin:{source:'Google Ads',medium:'cpc'},
};

test('inclui os dados do formulário e o rastreamento, sem novas linhas ou marcas invisíveis inseridas por visitantes', async () => {
  let message;
  const query = async (sql, parameters) => {
    if (sql.includes('converted_deal_id=$2')) {
      assert.deepEqual(parameters,[1,21]);
      return {rows:[entry]};
    }
    [ , message ] = parameters;
    return {rows:[{lead_id:1}]};
  };
  assert.equal(await queueWebsiteLeadNotification(query,{...lead,name:'Pessoa sintética\ntexto\u202E adicional'}), true);
  const lines = message.split('\n');
  for (const line of [
    'Nome: Pessoa sintética texto  adicional','WhatsApp: 5511990000000','Serviço: Dinâmica fictícia',
    'Número de pessoas: 20 a 50','Atendimento: São Paulo','Origem: Google Ads','Canal: cpc',
    'Origem UTM: google','Meio UTM: cpc','Campanha UTM: dinamica','Conteúdo UTM: grupo-1','Termo UTM: evento',
    'Site de origem: www.google.com.br','Sinais de anúncio ou referência: gclid',
    'Formulário: https://apitodemestre.com.br/contato/','Referência: site:reference-for-synthetic-lead',
    'Oportunidade no CRM: #21','https://crm-apito.vercel.app/#origem-dos-leads',
  ]) {
    assert.ok(lines.includes(line), line);
  }
  assert.match(message,/Recebido em: 07\/12\/2026,? 12:03 \(horário de Brasília\)/);
  await queueWebsiteLeadNotification(query,{...lead,attribution:{},origin:undefined});
  assert.match(message,/Formulário do site/);
  assert.doesNotMatch(message,/\bUTM:/);
});

test('só enfileira entradas convertidas do formulário vinculadas à oportunidade', async () => {
  let queries = 0;
  const query = async sql => {
    queries++;
    assert.match(sql,/converted_deal_id=\$2 AND source='form' AND source_ref LIKE 'site:%'/);
    return {rows:[]};
  };
  assert.equal(await queueWebsiteLeadNotification(query,lead), false);
  assert.equal(queries, 1);
});

const pgLiteModule = process.env.LEAD_NOTIFICATION_TEST_PGLITE_MODULE;
test('o formulário continua ativo com avisos desativados, e um reenvio gera uma única notificação', {
  skip: !pgLiteModule && 'Defina LEAD_NOTIFICATION_TEST_PGLITE_MODULE para testar o formulário em PostgreSQL isolado.',
}, async () => {
  const {PGlite} = await import(pathToFileURL(pgLiteModule));
  const db = await PGlite.create();
  const saved = Object.fromEntries(['CRM_WEBSITE_LEAD_TOKEN','CRM_LEAD_WHATSAPP_ENABLED','APITO_SITE_LEADS_TOKEN']
    .map(key => [key,process.env[key]]));
  try {
    const senderToken = 'token-sintetico-para-testes-em-memoria';
    process.env.CRM_WEBSITE_LEAD_TOKEN = senderToken;
    process.env.CRM_LEAD_WHATSAPP_ENABLED = 'false';
    await db.exec(`
      CREATE SCHEMA crm;
      CREATE SCHEMA brain;
      CREATE TABLE crm.commercial_pipelines (id integer, stages jsonb, is_main boolean);
      INSERT INTO crm.commercial_pipelines VALUES (1, '[{"key":"entrada"}]', true);
      CREATE TABLE crm.commercial_inbox (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, title text, source text,
        source_ref text, contact_name text, email text, phone text, notes text, created_by text, attribution jsonb,
        created_at timestamptz NOT NULL DEFAULT clock_timestamp(), status text, converted_deal_id integer,
        UNIQUE(source, source_ref)
      );
      CREATE TABLE brain.companies (id integer PRIMARY KEY, name text);
      INSERT INTO brain.companies VALUES(44,'Empresa teste');
      CREATE TABLE brain.contacts (id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text, email text,
        phone text, company integer);
      CREATE FUNCTION brain.phone_key(raw text) RETURNS text LANGUAGE sql AS 'SELECT raw';
      CREATE VIEW brain.contact_identities AS SELECT id AS contact_id,'phone' AS kind, phone AS key FROM brain.contacts;
      CREATE TABLE crm.deals (id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text, contact integer,
        company integer, stage text, amount integer, notes text);
      CREATE TABLE crm.commercial_deal_pipelines (deal_id integer, pipeline_id integer);
    `);
    const register = async reference => {
      const request = {
        method:'POST',url:'/api/website-leads',
        headers:{authorization:'Bearer '+senderToken,'content-type':'application/json'},
      };
      const body = {
        reference,name:'Pessoa sintética',phone:'5511990000000',service:'Serviço fictício',
        company:'Empresa teste',attendance:'Campinas',eventDate:'2027-09-01',message:'Auditório',
        form:'contato',landing:'/shows/',
        attribution:{utm_source:'google',utm_medium:'cpc',utm_id:'789'},
      };
      let response;
      await handleWebsiteLeads(request,{},{
        transaction:db.transaction.bind(db), readJson:async()=>body,
        json:(_res,status,value)=>{response={status,value};},
      });
      return response;
    };

    const first = await register('old-synthetic-form-reference');
    assert.equal(first.status, 201);
    assert.equal(first.value.stage, 'entrada');
    const {rows:[card]}=await db.query('SELECT d.company,d.notes,i.attribution FROM crm.deals d JOIN crm.commercial_inbox i ON d.id=i.converted_deal_id');
    assert.equal(card.company,44);
    assert.match(card.notes,/Campinas.*01\/09\/2027.*Auditório/s);
    assert.deepEqual(card.attribution,{utm_source:'google',utm_medium:'cpc',utm_id:'789',form:'contato',landing:'/shows/'});
    const token=process.env.APITO_SITE_LEADS_TOKEN=randomUUID();
    const signed=async(reference,{alter=false,ago=0}={})=>{
      const time=String(Date.now()-ago);
      const payload={reference,name:'Contato de simulação',phone:'5511990000001'};
      const sig=createHmac('sha256',token).update('v1:website-leads:'+time+':'+JSON.stringify(payload)).digest('hex');
      if(alter)payload.name='Mudou';
      let result;
      await handleWebsiteLeads({method:'POST',url:'/api/website-leads',headers:{
        'x-apito-time':time,'x-apito-signature':sig,'content-type':'application/json'
      }},{setHeader(){}},{
        transaction:db.transaction.bind(db),readJson:async()=>payload,
        json:(_,status)=>{result=status;}
      });
      return result;
    };
    assert.equal(await signed(randomUUID(),{alter:true}),401);
    assert.equal(await signed(randomUUID(),{ago:360000}),401);
    const firstRef=randomUUID();
    assert.equal(await signed(firstRef),201);
    for(let i=0;i<4;i++)assert.equal(await signed(randomUUID()),201);
    assert.equal(await signed(randomUUID()),429);
    assert.equal(await signed(firstRef),200);
    const counts=await db.query('SELECT count(*)::int AS total FROM crm.commercial_inbox WHERE phone=$1',['5511990000001']);
    assert.equal(counts.rows[0].total,5);
    const migration = await readFile(new URL('../migrations/022_website_lead_notifications.sql',import.meta.url),'utf8');
    await db.exec(migration);
    process.env.CRM_LEAD_WHATSAPP_ENABLED = 'true';
    const second = await register('new-synthetic-form-reference');
    assert.equal(second.status, 201);
    assert.equal((await register('new-synthetic-form-reference')).status, 200);
    const {rows:[notice]} = await db.query('SELECT count(*)::integer AS total, min(lead_id) AS id FROM crm.website_lead_notifications');
    assert.deepEqual(notice,{total:1,id:second.value.id});
  } finally {
    for (const [key,value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await db.close();
  }
});

test('a reserva é atômica, o histórico fica fora e tentativas incertas não são repetidas', {
  skip: !pgLiteModule && 'Defina LEAD_NOTIFICATION_TEST_PGLITE_MODULE para testar a migração em PostgreSQL isolado.',
}, async () => {
  const {PGlite} = await import(pathToFileURL(pgLiteModule));
  const db = await PGlite.create();
  try {
    const query = db.query.bind(db);
    await db.exec(`
      CREATE ROLE brain_crm;
      CREATE ROLE crm_automation_worker;
      CREATE ROLE brain_readonly;
      CREATE SCHEMA crm;
      CREATE TABLE crm.commercial_inbox (
        id int PRIMARY KEY, source text, source_ref text, converted_deal_id int, created_at timestamptz
      );
      GRANT USAGE ON SCHEMA crm TO brain_crm, crm_automation_worker, brain_readonly;
      GRANT SELECT ON crm.commercial_inbox TO brain_crm;
      INSERT INTO crm.commercial_inbox VALUES
        (1, 'form', 'site:synthetic-1', 21, '2026-12-07T15:03:00Z'),
        (2, 'form', 'site:synthetic-2', 22, '2026-12-07T15:05:00Z'),
        (3, 'form', 'site:synthetic-3', 23, '2026-12-07T15:07:00Z'),
        (4, 'form', 'site:synthetic-4', 24, '2026-12-07T15:08:00Z'),
        (5, 'form', 'site:old-synthetic', 25, '2026-11-16T15:08:00Z');
    `);
    const migration = await readFile(new URL('../migrations/022_website_lead_notifications.sql',import.meta.url),'utf8');
    await db.exec(migration);
    await db.exec(migration);
    await db.exec('SET ROLE brain_readonly');
    await assert.rejects(query('SELECT * FROM crm.website_lead_notifications'), {code:'42501'});
    await db.exec('SET ROLE brain_crm');
    await assert.rejects(query('SELECT message_text FROM crm.website_lead_notifications'), {code:'42501'});
    assert.equal(await queueWebsiteLeadNotification(query,lead), true);
    assert.equal(await queueWebsiteLeadNotification(query,lead), false);
    await db.exec('SET ROLE crm_automation_worker');

    let started;
    let finish;
    const sending = new Promise(resolve => {started=resolve;});
    const provider = new Promise(resolve => {finish=resolve;});
    const pending = runWebsiteLeadNotification({query,send: async message => {
      assert.match(message,/Pessoa sintética/);
      started();
      return provider;
    }});
    await sending;
    const forbidden = () => assert.fail('Este aviso não deve ser enviado de novo.');
    assert.equal(await runWebsiteLeadNotification({query,send:forbidden}),null);
    finish({state:'accepted',messageId:'MSG0001'});
    assert.deepEqual(await pending,{leadId:1,state:'accepted'});
    assert.equal(await runWebsiteLeadNotification({query,send:forbidden}),null);

    await db.exec('SET ROLE brain_crm');
    for (const id of [2,3,4]) await queueWebsiteLeadNotification(query,{...lead,id,dealId:id+20});
    await db.exec('SET ROLE crm_automation_worker');
    assert.deepEqual(await runWebsiteLeadNotification({query,send: () => {throw Error('Timeout simulado');}}),
      {leadId:2,state:'unknown'});
    assert.deepEqual(await runWebsiteLeadNotification({query,send: () => ({state:'deferred'})}),
      {leadId:3,state:'deferred'});
    await query(`
      UPDATE crm.website_lead_notifications SET state='sending',attempted_at=clock_timestamp() - interval '3 minutes'
      WHERE lead_id=4
    `);
    assert.equal(await runWebsiteLeadNotification({query,send:forbidden}),null);
    await query('UPDATE crm.website_lead_notifications SET available_at=clock_timestamp() WHERE lead_id=3');
    assert.deepEqual(await runWebsiteLeadNotification({query,send: () => ({state:'rejected'})}),
      {leadId:3,state:'rejected'});
    assert.equal(await runWebsiteLeadNotification({query,send:forbidden}),null);

    const {rows} = await query(`
      SELECT lead_id,state,message_text,provider_message_id FROM crm.website_lead_notifications ORDER BY lead_id
    `);
    assert.deepEqual(rows.map(row=>[row.lead_id,row.state,row.message_text,row.provider_message_id]),[
      [1,'accepted',null,'MSG0001'],[2,'unknown',null,null],[3,'rejected',null,null],[4,'unknown',null,null],
    ]);
  } finally {
    await db.close();
  }
});
