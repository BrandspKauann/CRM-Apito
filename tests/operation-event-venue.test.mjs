import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {handleOperations} from '../operations.mjs';

const pgLiteModule=process.env.CRM_TEST_PGLITE_MODULE;

async function request(db,path,body,{method='PATCH',headers={}}={}) {
  const req=Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]),{
    url:'/api/operations'+path,method,headers:{host:'crm.test','content-type':'application/json',...headers}
  });
  let response;
  const res={
    writeHead(status) { response={status}; return this; },
    end(json) { response.body=JSON.parse(json); },
  };
  assert.equal(await handleOperations(req,res,db),true);
  return response;
}

async function createOperationsFixture() {
  const {PGlite}=await import(pathToFileURL(pgLiteModule));
  const database=await PGlite.create();
  try {
    await database.exec(`
      CREATE SCHEMA crm;
      CREATE SCHEMA brain;
      CREATE TABLE crm.deals(id integer PRIMARY KEY);
      CREATE TABLE crm.staffing_events(id integer PRIMARY KEY);
      CREATE TABLE brain.companies(id integer PRIMARY KEY,name text NOT NULL DEFAULT '');
      CREATE TABLE brain.contacts(id integer PRIMARY KEY);
    `);
    await database.exec(await readFile(new URL('../migrations/007_event_operations.sql',import.meta.url),'utf8'));
    return database;
  } catch (error) {
    await database.close();
    throw error;
  }
}

test('o vínculo de local exige PATCH da mesma origem com JSON',async()=>{
  const db={transaction:()=>assert.fail('Uma requisição rejeitada não abre transação.')};
  const path='/events/1/venue';
  const body={venue_id:1,previous_venue_id:null};
  assert.equal((await request(db,path,body,{method:'POST'})).status,405);
  assert.equal((await request(db,path,body,{headers:{origin:'https://outro.test'}})).status,403);
  assert.equal((await request(db,path,body,{headers:{'content-type':'text/plain'}})).status,403);
});

test('vincula apenas locais existentes a eventos ativos e detecta vínculo desatualizado',{
  skip:!pgLiteModule && 'Defina CRM_TEST_PGLITE_MODULE para usar PostgreSQL isolado.',
},async()=>{
  const database=await createOperationsFixture();
  try {
    await database.exec(`
      INSERT INTO crm.deals VALUES (1);
      INSERT INTO crm.staffing_events VALUES (1);
      INSERT INTO brain.contacts VALUES (1);
      INSERT INTO crm.operation_venues(id,name) VALUES (10,'Salão A'),(11,'Salão B');
      INSERT INTO crm.operation_events(id,name,venue_id,status,starts_at,ends_at,notes,deal_id,contact_id,staffing_event_id,proposal_price)
      VALUES (1,'Convenção',NULL,'draft','2027-01-01T10:00:00Z','2027-01-01T11:00:00Z',
        'Dados do evento',1,1,1,1200),
        (2,'Proposta',NULL,'quoted',NULL,NULL,'',NULL,NULL,NULL,NULL),
        (3,'Confirmado',NULL,'confirmed',NULL,NULL,'',NULL,NULL,NULL,NULL),
        (4,'Encerrado',10,'completed',NULL,NULL,'',NULL,NULL,NULL,NULL),
        (5,'Cancelado',NULL,'cancelled',NULL,NULL,'',NULL,NULL,NULL,NULL);
    `);
    const db={query:database.query.bind(database),transaction:database.transaction.bind(database)};
    const event=async id=>(await db.query('SELECT * FROM crm.operation_events WHERE id=$1',[id])).rows[0];
    const link=(id,venueId,previousVenueId)=>request(db,'/events/'+id+'/venue',{
      venue_id:venueId,previous_venue_id:previousVenueId,
    });

    const before=await event(1);
    assert.equal((await request(db,'/events/1/venue',{venue_id:10})).status,400);
    assert.equal((await link(1,10,'')).status,400);
    assert.equal((await link(1,null,null)).status,400);
    assert.equal((await link(99,10,null)).status,404);
    assert.equal((await link(1,99,null)).status,404);
    assert.deepEqual(await event(1),before);
    assert.deepEqual(await link(1,10,null),{status:200,body:{id:1,venue_id:10}});
    assert.deepEqual(await event(1),{...before,venue_id:10});
    assert.deepEqual(await link(1,10,null),{status:200,body:{id:1,venue_id:10}});
    assert.equal((await link(1,11,null)).status,409);
    assert.equal((await event(1)).venue_id,10);
    assert.deepEqual(await link(1,11,10),{status:200,body:{id:1,venue_id:11}});
    assert.deepEqual(await event(1),{...before,venue_id:11});
    for (const id of [2,3]) assert.equal((await link(id,10,null)).status,200);
    for (const id of [4,5]) {
      const closed=await event(id);
      assert.equal((await link(id,11,closed.venue_id)).status,409);
      assert.deepEqual(await event(id),closed);
    }
  } finally {
    await database.close();
  }
});

test('consulta usos atuais e altera vínculos sem sobrescrever outros campos',{
  skip:!pgLiteModule && 'Defina CRM_TEST_PGLITE_MODULE para usar PostgreSQL isolado.',
},async()=>{
  const database=await createOperationsFixture();
  try {
    await database.exec(`
      INSERT INTO brain.companies(id,name) VALUES (10,'Empresa cadastrada'),(11,'Outra empresa');
      INSERT INTO crm.operation_partners(id,name,company_id,category) VALUES
        (1,'Fornecedor A',10,'Transporte'),(2,'Parceiro B',NULL,'Serviços');
      INSERT INTO crm.operation_venues(id,name) VALUES (1,'Salão de eventos');
      INSERT INTO crm.operation_events(id,name,venue_id,status,partner_id,proposal_price,notes) VALUES
        (1,'Convenção',1,'confirmed',1,123.45,'Observação do evento'),
        (2,'Evento com pagamento',NULL,'draft',NULL,NULL,''),
        (3,'Encerrado',NULL,'cancelled',NULL,NULL,'');
      INSERT INTO crm.operation_inventory(id,name,partner_id,quantity,reserved) VALUES
        (1,'Microfone',1,2.500,0.500),(2,'Projetor',2,1,0);
      INSERT INTO crm.operation_expenses(id,event_id,partner_id,description,kind,status,amount,occurred_on) VALUES
        (1,2,1,'Transporte','expense','planned',12.50,'2026-12-08'),
        (2,1,2,'Inscrição','revenue','realized',32.50,NULL);
    `);
    const db={query:database.query.bind(database),transaction:database.transaction.bind(database)};
    const readPartner=id=>request(db,'/partners/'+id,{}, {method:'GET'});
    const initial=await readPartner(1);
    assert.equal(initial.status,200);
    assert.equal(initial.body.partner.company_name,'Empresa cadastrada');
    assert.deepEqual(initial.body.events.map(event=>[event.id,event.name,event.venue_name]),[[1,'Convenção','Salão de eventos']]);
    assert.deepEqual(initial.body.inventory.map(item=>[item.id,item.quantity,item.reserved]),[[1,'2.500','0.500']]);
    assert.deepEqual(initial.body.expenses.map(entry=>[entry.id,entry.event_name,entry.amount,entry.occurred_on]),
      [[1,'Evento com pagamento','12.50','2026-12-08']]);
    assert.equal((await readPartner(99)).status,404);

    const eventPath='/events/1/partner';
    const {rows:[eventBefore]}=await db.query('SELECT * FROM crm.operation_events WHERE id=1');
    const target={partner_id:2,previous_partner_id:1};
    assert.deepEqual(await request(db,eventPath,target),{status:200,body:{id:1,partner_id:2}});
    const {rows:[eventAfter]}=await db.query('SELECT * FROM crm.operation_events WHERE id=1');
    assert.deepEqual(eventAfter,{...eventBefore,partner_id:2});
    assert.equal((await request(db,eventPath,target)).status,200);
    assert.equal((await request(db,eventPath,{partner_id:1,previous_partner_id:1})).status,409);
    assert.equal((await request(db,eventPath,{partner_id:1})).status,400);
    assert.equal((await request(db,'/events/3/partner',{partner_id:1,previous_partner_id:null})).status,409);
    assert.equal((await request(db,'/events/99/partner',target)).status,404);
    assert.equal((await request(db,eventPath,{partner_id:99,previous_partner_id:2})).status,404);

    assert.deepEqual(await request(db,'/inventory/1/partner',target),{status:200,body:{id:1,partner_id:2}});
    assert.equal((await request(db,'/inventory/1/partner',{partner_id:1,previous_partner_id:1})).status,409);
    const {body:{inventory}}=await readPartner(2);
    assert.deepEqual(inventory.find(item=>item.id===1),initial.body.inventory[0]);

    assert.equal((await request(db,'/partners/2/company',{company_id:10,previous_company_id:null})).status,409);
    assert.deepEqual(await request(db,'/partners/1/company',{company_id:11,previous_company_id:10}),
      {status:200,body:{id:1,company_id:11}});
    assert.equal((await request(db,'/partners/1',{name:'Fornecedor atualizado'}, {method:'PUT'})).status,200);
    const updated=await readPartner(1);
    assert.equal(updated.body.partner.name,'Fornecedor atualizado');
    assert.equal(updated.body.partner.company_name,'Outra empresa');
    assert.deepEqual(updated.body.events,[]);
    assert.deepEqual(updated.body.inventory,[]);
    assert.deepEqual(updated.body.expenses,initial.body.expenses);
    assert.equal((await request(db,'/partners/1/company',{company_id:null,previous_company_id:11})).status,200);
    assert.equal((await readPartner(1)).body.partner.company_name,null);
  } finally {
    await database.close();
  }
});
