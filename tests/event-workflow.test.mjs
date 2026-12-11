import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import {confirmEventSale,readEventWorkflow,handleEventWorkflow} from '../event-workflow.mjs';
import {handleEventTravel} from '../event-travel.mjs';
import {handleNfse} from '../nfse.mjs';
import {handleEventProposals} from '../event-proposals.mjs';
import {eventReadSql} from '../operations.mjs';

test('confirmação requer JSON da própria origem e ação explícita',async()=>{
  const res={};
  let lastStatus;
  const ctx={sameOrigin:()=>false,username:()=>'user',readJson:async()=>({confirm:false}),json:(_,code)=>{lastStatus=code;}};
  const req={url:'/api/event-workflow/1/confirm',method:'POST',headers:{'content-type':'application/json'}};
  assert.equal(await handleEventWorkflow(req,res,ctx),true);
  assert.equal(lastStatus,403);
  ctx.sameOrigin=()=>true;
  await handleEventWorkflow(req,res,ctx);
  assert.equal(lastStatus,400);
});

const pgModule=process.env.CRM_TEST_PGLITE_MODULE;
test('confirma transacionalmente com reserva parcial, escala e saldo financeiro sem duplicar o preço', {
  skip:!pgModule && 'Defina CRM_TEST_PGLITE_MODULE para validar com PostgreSQL isolado.',
},async()=>{
  const {PGlite}=await import(pathToFileURL(pgModule));
  const db=await PGlite.create();
  try {
    await db.exec(`CREATE ROLE brain_crm; CREATE SCHEMA crm; CREATE SCHEMA brain; CREATE SCHEMA crm_auth; CREATE TABLE crm_auth.sessions(digest text PRIMARY KEY); CREATE TABLE crm.whatsapp_outbox(id bigint PRIMARY KEY,status text,updated_at timestamptz); GRANT USAGE ON SCHEMA brain,crm TO brain_crm;
      CREATE TABLE brain.companies(id int primary key,name text);
      CREATE TABLE brain.contacts(id int primary key,name text,company int,email text DEFAULT '',phone text DEFAULT '');
      CREATE TABLE crm.deals(id int primary key,stage text,amount float8,contact int,company int);`);
    for (const migration of ['004_event_staffing.sql','007_event_operations.sql','008_commercial_workspace.sql','020_nfse_drafts.sql','021_nfse_issuance.sql','025_task_reminders.sql','027_inventory_movement_edits.sql','039_event_workflow.sql','040_event_travel_and_fiscal.sql','041_event_proposals.sql','042_event_proposal_followup.sql']) {
      await db.exec(await readFile(new URL('../migrations/'+migration,import.meta.url),'utf8'));
    }
    await db.exec(`INSERT INTO brain.companies VALUES (1,'Cliente');
      INSERT INTO crm.whatsapp_outbox(id,status,updated_at) VALUES(42,'accepted',now()-interval '3 days');
      INSERT INTO brain.contacts(id,name,company) VALUES (1,'Contato',1);
      INSERT INTO crm.deals VALUES (1,'Prospecção',900,1,1);
      INSERT INTO crm.operation_venues(name,city) VALUES ('Espaço','Campinas');
      INSERT INTO crm.operation_events(name,venue_id,deal_id,status,proposal_price,tax_percent,commission_percent,starts_at,ends_at)
      VALUES ('Convenção',1,1,'quoted',1000,6,5,'2027-01-10T10:00:00Z','2027-01-10T18:00:00Z');
      INSERT INTO crm.operation_inventory(name,quantity,reserved) VALUES ('Caixa',1,1);
      INSERT INTO crm.operation_items(event_id,name,quantity,unit_cost,unit_price,inventory_id) VALUES (1,'Caixa',2,80,150,1);
      INSERT INTO crm.operation_movements(inventory_id,event_id,kind,quantity,request_id)
      VALUES (1,1,'reserve',1,'00000000-0000-4000-8000-000000000001');
      INSERT INTO crm.operation_expenses(event_id,kind,status,description,amount) VALUES (1,'revenue','realized','Sinal',100),(1,'expense','planned','Hospedagem',40);`);
    await db.exec(`GRANT SELECT ON crm.whatsapp_outbox,brain.contacts,brain.companies TO brain_crm;
      GRANT SELECT,UPDATE ON crm.deals TO brain_crm;
      GRANT SELECT,INSERT,UPDATE ON crm.staffing_roles,crm.staffing_events TO brain_crm;
      GRANT USAGE,SELECT ON SEQUENCE crm.staffing_roles_id_seq,crm.staffing_events_id_seq TO brain_crm;
      SET ROLE brain_crm;`);
    const adapt=client=>async(sql,params)=>{
      const result=await client.query(sql,params);
      return {...result,rowCount:result.affectedRows||result.rows.length};
    };
    async function request(handler,url,method,body,actor='contato@apitodemestre.com.br'){
      let response;
      const req={url,method,headers:{'content-type':'application/json'}};
      const deps={query:adapt(db),transaction:fn=>db.transaction(c=>fn({query:adapt(c)})),readJson:async()=>body,
        sameOrigin:()=>true,username:()=>actor,authenticatedUsername:()=>actor,json:(_,status,data)=>{response={status,data};}};
      assert.equal(await handler(req,{},deps),true);
      return response;
    }
    const travel={city:'Campinas',km:1,night:0,meal:0,uplift:0,distance:10,nights:0,meals:0,fees:0};
    const rates=await request(handleEventTravel,'/api/event-travel/rates','PUT',travel);
    assert.equal(rates.status,200);
    for(let pass=0;pass<2;pass++) assert.equal((await request(handleEventTravel,'/api/event-travel/1','PUT',travel)).status,200);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM crm.operation_items WHERE travel_kind IS NOT NULL")).rows[0].n,1);
    const proposal=await request(handleEventProposals,'/api/event-proposals/1','POST',{requestId:'11111111-1111-4111-8111-111111111111',contactId:1,validUntil:'2099-12-01',scope:'Equipe e produção',conditions:'Prazo combinado.'});
    assert.equal(proposal.status,201);
    await db.query("INSERT INTO crm.event_proposal_deliveries(request_id,proposal_id,channel,destination,author,status,outbox_id) VALUES('22222222-1111-4111-8111-111111111111',$1,'whatsapp','fixture','teste','queued',42)",[proposal.data.id]);
    const sync=async()=>Number((await db.query('SELECT crm.sync_event_proposal_activity() AS changed')).rows[0].changed);
    assert.equal(await sync(),2);
    assert.equal(await sync(),0);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM crm.commercial_tasks WHERE title LIKE 'Acompanhar proposta%'")).rows[0].n,1);
    assert.equal((await db.query('SELECT stage FROM crm.deals')).rows[0].stage,'Proposta');
    assert.equal((await request(handleEventProposals,'/api/event-proposals/1/'+proposal.data.id+'/decision','POST',{decision:'changes'})).status,200);
    await sync();
    assert.equal((await db.query('SELECT stage FROM crm.deals')).rows[0].stage,'Em contato');
    const newVersion=await request(handleEventProposals,'/api/event-proposals/1','POST',{requestId:'33333333-1111-4111-8111-111111111111',contactId:1,validUntil:'2099-12-01',scope:'Escopo revisado.'});
    assert.equal(newVersion.status,201);
    const decision=await request(handleEventProposals,'/api/event-proposals/1/'+newVersion.data.id+'/decision','POST',{decision:'approved'});
    assert.equal(decision.status,200);
    const run=async(price=1000)=>db.transaction(client=>confirmEventSale(async(sql,params)=>{
      const r=await client.query(sql,params);
      return {...r,rowCount:r.affectedRows||r.rows.length};
    },1,price,'Kauann',{roles:[{name:'Motorista',capacity:1}],dueOn:'2027-01-08'}));
    await assert.rejects(run(990),{status:409});
    await db.query('UPDATE crm.operation_events SET proposal_price=1050 WHERE id=1');
    await assert.rejects(run(1050),/difere da proposta aprovada/);
    await db.query('UPDATE crm.operation_events SET proposal_price=1000 WHERE id=1');
    await assert.rejects(run(),{status:409});
    assert.equal((await db.query('SELECT stage FROM crm.deals')).rows[0].stage,'Em contato');
    assert.equal((await db.query('SELECT * FROM crm.staffing_events')).rows.length,0);
    await db.query('UPDATE crm.operation_inventory SET quantity=3');
    const confirmed=await run();
    assert.equal(confirmed.reservedItems,1);
    assert.equal(confirmed.confirmedBy,'Kauann');
    assert.deepEqual(await run(),confirmed);
    assert.equal((await db.query('SELECT stage FROM crm.deals')).rows[0].stage,'Ganho');
    assert.equal((await db.query('SELECT reserved FROM crm.operation_inventory')).rows[0].reserved,'2.000');
    assert.equal((await db.query('SELECT capacity FROM crm.staffing_roles')).rows[0].capacity,1);
    const projections=await db.query('SELECT kind,amount FROM crm.operation_expenses WHERE sale_forecast ORDER BY kind');
    assert.deepEqual(projections.rows,[{kind:'expense',amount:'280.00'},{kind:'revenue',amount:'900.00'}]);
    await db.query("UPDATE crm.operation_expenses SET status='realized' WHERE description='Hospedagem'");
    const budget=(await db.query(eventReadSql)).rows[0];
    assert.equal(budget.actual_cost,'40.00');
    assert.equal(budget.estimated_cost,'210.00');
    const data=await readEventWorkflow(db.query.bind(db),1);
    assert.deepEqual(data.fiscal,{customerName:'Cliente',serviceMunicipality:'Campinas',description:'Convenção',amountCents:100000,competence:'2027-01-10'});
    const fiscalDraft={...data.fiscal,customerTaxId:'12345678901',eventId:1};
    assert.equal((await request(handleNfse,'/api/nfse','POST',fiscalDraft,'sem-fiscal@example.test')).status,403);
    const nfse=await request(handleNfse,'/api/nfse','POST',fiscalDraft);
    assert.equal(nfse.status,201);
    assert.equal(nfse.data.draft.eventId,1);
    assert.equal(nfse.data.draft.amountCents,100000);
    assert.equal((await db.query('SELECT count(*)::int AS total FROM crm.operation_events')).rows[0].total,1);
    assert.equal((await request(handleEventWorkflow,'/api/event-workflow/1/complete','POST',{confirm:true})).status,409);
    await db.query(`INSERT INTO crm.operation_movements(inventory_id,event_id,kind,quantity,request_id)
      VALUES (1,1,'consume',2,'11111111-1111-4111-8111-222222222222')`);
    for (let pass=0;pass<2;pass++) {
      const closed=await request(handleEventWorkflow,'/api/event-workflow/1/complete','POST',{confirm:true});
      assert.equal(closed.status,200);
      assert.equal(closed.data.status,'completed');
    }
  } finally {await db.close();}
});
