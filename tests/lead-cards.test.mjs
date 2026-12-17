import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import {leadPresentation} from '../lead-presentation.mjs';
import {archiveDealSql,dealCardsSql,dealCard,inboxCards} from '../lead-cards.mjs';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

test('a origem da campanha e o canal coexistem sem atribuição paga presumida',()=>{
  assert.equal(leadPresentation({source:'whatsapp'}).originLabel,'Mensagem no WhatsApp');
  assert.equal(leadPresentation({source:'kommo',attribution:{channel:'whatsapp',source:'WhatsApp'}}).originLabel,'Mensagem no WhatsApp');
  assert.equal(leadPresentation({source:'kommo',attribution:{channel:'chat'}}).originLabel,'Chat');
  assert.equal(leadPresentation({source:'form'}).originLabel,'Formulário do site');
  const row=dealCard({source:'whatsapp',phone:'11912341234',attribution:{utm_source:'google',utm_medium:'cpc',utm_campaign:'Equipe',gclid:'test123'}});
  assert.equal(row.originLabel,'Google Ads');
  assert.equal(row.channelLabel,'Mensagem no WhatsApp');
  assert.equal(row.campaign,'Equipe');
  assert.equal(row.attribution,undefined);
  assert.equal(leadPresentation({...row,attribution:{utm_source:'instagram',utm_medium:'paid_social'}}).originLabel,'Meta Ads');
  const manual=leadPresentation({source:'form',lead_origin_override:'Indicação',attribution:{utm_source:'google',utm_medium:'organic'}});
  assert.equal(manual.capturedOrigin,'Google orgânico');
  assert.equal(manual.originLabel,'Indicação');
});

test('a entrada mostra dados encontrados e os horários reais, sem expor IDs de clique', async()=>{
  const query=async()=>({rows:[{pos:0,email:'teste@example.test',messages:[
    {text:'Mensagem recebida no WhatsApp · Kommo',occurredAt:'2026-12-10T10:20:00Z'}
  ]}]});
  const [row]=await inboxCards(query,[{source:'kommo',source_ref:'2:lead:1',created_at:'2026-12-10T10:00:00Z',
    phone:'11912341234',attribution:{channel:'whatsapp',received_at:'2026-12-10T09:40:00Z',gclid:'dont-expose'}}]);
  assert.equal(row.email,'teste@example.test');
  assert.equal(row.phone,'11912341234');
  assert.equal(row.history.length,2);
  assert.equal(row.history[1].occurredAt,'2026-12-10T09:40:00.000Z');
  assert.doesNotMatch(JSON.stringify(row),/dont-expose/);
});

test('a revisão exibe cadastros que compartilham o mesmo método, agrupados, inclusive os secundários', async()=>{
  const code=await readFile(new URL('../public/contact-methods.js',import.meta.url),'utf8');
  const api=vm.runInNewContext(code+'\nContactMethods');
  const rows=[
    {id:2,phone:'[11] 91234-5678',email:'pessoa@example.test',phones:['+5511912345678']},
    {id:3,phone:'11912340123',phones:['0055 11 912345678'],emails:['PESSOA@example.test']},
    {id:4,phone:'11912340000',email:''},
    {id:5,phone:'',email:''},
  ];
  const phones=api.shared(rows,'phone');
  assert.deepEqual([...phones.keys()],[2,3]);
  assert.equal(phones.get(2).count,2);
  assert.deepEqual([...api.shared(rows,'email').keys()],[2,3]);
  assert.equal(api.shared(rows.slice(0,1),'phone').size,0);
});

const modulePath=process.env.CRM_TEST_PGLITE_MODULE;
test('excluir no Kanban preserva vínculos e registra uma única remoção por oportunidade em qualquer etapa', {skip:!modulePath}, async t=>{
  const {PGlite}=await import(pathToFileURL(modulePath));
  const db=await PGlite.create();
  t.after(()=>db.close());
  await db.exec(`
    CREATE SCHEMA crm;
    CREATE SCHEMA brain;
    CREATE ROLE brain_crm;
    CREATE TABLE brain.contacts(id int PRIMARY KEY,phone text,email text);
    CREATE TABLE brain.companies(id int PRIMARY KEY);
    CREATE TABLE crm.deals(id int PRIMARY KEY,stage text,contact int REFERENCES brain.contacts,company int REFERENCES brain.companies);
    CREATE TABLE crm.deal_proposals(deal_id int REFERENCES crm.deals);
    CREATE TABLE crm.deal_event_links(deal_id int REFERENCES crm.deals);
    CREATE TABLE crm.commercial_inbox(id int,source text,source_ref text,attribution jsonb,email text,phone text,created_at timestamptz,converted_deal_id int);
    CREATE TABLE crm.whatsapp_conversations(id int,chat_id text,contact_id int);
    INSERT INTO brain.contacts(id) VALUES (1);
    INSERT INTO brain.companies VALUES (1);
    INSERT INTO crm.deals SELECT i,s,1,1 FROM unnest(ARRAY['Prospecção','Em contato','Proposta','Perdido','Ganho','Clientes','Finalizado sem desfecho','Orçamento aprovado','Proposta']) WITH ORDINALITY AS a(s,i);
    INSERT INTO crm.deal_proposals VALUES (5);
    INSERT INTO crm.deal_event_links VALUES (5);
    GRANT USAGE ON SCHEMA brain,crm TO brain_crm;
    GRANT SELECT ON ALL TABLES IN SCHEMA brain,crm TO brain_crm;
    GRANT UPDATE ON crm.deals TO brain_crm;
  `);
  await db.exec(await readFile(new URL('../migrations/058_deal_archives.sql',import.meta.url),'utf8'));
  await db.exec('SET ROLE brain_crm');
  for(let id=1;id<=8;id++) assert.equal((await db.query(archiveDealSql,[id,'operador'])).rows[0].id,id);
  await db.query(archiveDealSql,[5,'outro']);
  assert.deepEqual((await db.query(dealCardsSql)).rows.map(d=>d.id),[9]);
  assert.equal((await db.query(archiveDealSql,[404,'operador'])).rows.length,0);
  assert.deepEqual((await db.query(`SELECT a.stage,a.archived_by FROM crm.deal_archives a JOIN crm.deals d ON d.id=a.deal_id
    JOIN brain.contacts p ON p.id=d.contact JOIN brain.companies c ON c.id=d.company
    JOIN crm.deal_proposals pr ON pr.deal_id=d.id JOIN crm.deal_event_links e ON e.deal_id=d.id`)).rows,
    [{stage:'Ganho',archived_by:'operador'}]);
  await assert.rejects(db.exec('DELETE FROM crm.deal_archives'),{code:'42501'});
});

test('índice do Brain impede duplicações, protege métodos adicionais e não associa telefone compartilhado', {skip:!modulePath},async t=>{
  const {PGlite}=await import(pathToFileURL(modulePath));
  const db=await PGlite.create();
  t.after(()=>db.close());
  await db.exec(`
    CREATE ROLE brain_crm; CREATE ROLE brain_owner; CREATE ROLE crm_web_vps; CREATE ROLE apito_whatsapp;
    CREATE SCHEMA brain; CREATE SCHEMA crm;
    CREATE TABLE brain.contacts(id serial PRIMARY KEY,name text,email text,phone text);
    INSERT INTO brain.contacts(name,phone) VALUES('Um','11912345678'),('Dois','+55 11 91234-5678');
    CREATE TABLE crm.commercial_inbox(id serial PRIMARY KEY,source text,attribution jsonb,converted_deal_id integer);
    CREATE TABLE crm.whatsapp_conversations(id serial PRIMARY KEY,chat_id text,phone text,contact_id integer,contact_manually_linked boolean DEFAULT false);
  `);
  const sql=await readFile(new URL('../migrations/050_contact_identity.sql',import.meta.url),'utf8');
  await db.exec('BEGIN;'+sql+'COMMIT;');
  await db.exec(`INSERT INTO brain.contacts(name,email,phone,phones,emails)
    VALUES('Três','principal@example.test','(11) 91234-0001',ARRAY['5511912340001','[11] 91234-0002'],ARRAY['outro@example.test']);
    INSERT INTO crm.whatsapp_conversations(chat_id,phone) VALUES('um','5511912345678'),('dois','5511912340002');`);
  assert.deepEqual((await db.query('SELECT contact_id FROM crm.whatsapp_conversations ORDER BY id')).rows,[{contact_id:null},{contact_id:3}]);
  assert.equal((await db.query('SELECT count(*) n FROM brain.contact_identities WHERE contact_id=3')).rows[0].n,4);
  for (const [phone,email] of [['0055 11 91234-0002',''],['11912345678',''],['',' OUTRO@EXAMPLE.TEST ']]) {
    await assert.rejects(db.query('INSERT INTO brain.contacts(phone,email) VALUES($1,$2)',[phone,email]),{code:'23505'});
  }
  await db.exec("UPDATE brain.contacts SET name='Editado' WHERE id=1;UPDATE brain.contacts SET phone='11912340003' WHERE id=3;");
  assert.equal((await db.query("SELECT count(*) n FROM brain.contact_phones WHERE key='5511912340002'")).rows[0].n,1);
});
