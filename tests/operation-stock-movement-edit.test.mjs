import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {handleOperations} from '../operations.mjs';

const pgLiteModule=process.env.CRM_TEST_PGLITE_MODULE;
const inventory='/inventory/1/movements';

async function request(db,path,method,body) {
  const req=Object.assign(Readable.from([Buffer.from(JSON.stringify(body ?? {}))]),{
    url:'/api/operations'+path,method,headers:{host:'crm.test','content-type':'application/json'}
  });
  let response;
  const res={
    writeHead(status) { response={status}; return this; },
    end(json) { response.body=JSON.parse(json); },
  };
  assert.equal(await handleOperations(req,res,db),true);
  return response;
}

test('editar movimentação exige autenticação para registrar quem fez a alteração',async()=>{
  const db={transaction:()=>assert.fail('Uma requisição rejeitada não abre transação.')};
  assert.equal((await request(db,inventory+'/1','PATCH',{})).status,401);
});

test('corrige o estoque com precisão, preserva o histórico e impede revisões inválidas',{
  skip:!pgLiteModule && 'Defina CRM_TEST_PGLITE_MODULE para usar PostgreSQL isolado.',
},async()=>{
  const {PGlite}=await import(pathToFileURL(pgLiteModule));
  const database=await PGlite.create();
  const adapt=client=>async(...args)=>{
    const result=await client.query(...args);
    return {...result,rowCount:result.affectedRows ?? result.rows.length};
  };
  const query=adapt(database);
  const db={
    query,transaction:fn=>database.transaction(client=>fn({query:adapt(client)})),
    authenticatedUsername:()=> 'kauann@example.test',
  };
  const patch=(id,body)=>request(db,inventory+'/'+id,'PATCH',body);
  const history=async()=> {
    const response=await request(db,inventory,'GET');
    assert.equal(response.status,200,JSON.stringify(response.body));
    return response.body;
  };
  const post=async body=>{
    const response=await request(db,inventory,'POST',body);
    assert.equal(response.status,201,JSON.stringify(response.body));
    return String(response.body.id);
  };
  try {
    await database.exec(`
      CREATE ROLE brain_crm;
      CREATE SCHEMA crm;
      CREATE SCHEMA brain;
      GRANT USAGE ON SCHEMA crm TO brain_crm;
      CREATE TABLE crm.deals(id integer PRIMARY KEY);
      CREATE TABLE crm.staffing_events(id integer PRIMARY KEY);
      CREATE TABLE brain.companies(id integer PRIMARY KEY);
      CREATE TABLE brain.contacts(id integer PRIMARY KEY);
    `);
    for (const migration of ['007_event_operations.sql','027_inventory_movement_edits.sql']) {
      await database.exec(await readFile(new URL('../migrations/'+migration,import.meta.url),'utf8'));
    }
    await database.exec(`INSERT INTO crm.operation_events(name,status) VALUES ('Evento A','draft'),
      ('Evento B','confirmed'),('Evento C','quoted'); SET ROLE brain_crm;`);
    const item=await request(db,'/inventory','POST',{name:'Microfone',initial_quantity:'10.125'});
    assert.deepEqual(item,{status:201,body:{id:1}});
    const reserve={kind:'reserve',quantity:'2.500',event_id:1,notes:'Reserva original',request_id:randomUUID()};
    const held=await post(reserve);
    const consumed=await post({kind:'consume',quantity:'0.500',event_id:1});
    await post({kind:'reserve',quantity:'2',event_id:2});
    const previous=await history();
    assert.deepEqual(previous.reservations,[{event_id:1,quantity:'2.000'},{event_id:2,quantity:'2.000'}]);
    const original=previous.items.find(movement=>movement.id===held);
    assert.equal(original.revision,0);
    const revised={kind:'reserve',quantity:'3.625',event_id:1,notes:'Reserva corrigida',revision:0};
    assert.deepEqual(await patch(held,revised),{status:200,body:{id:held,revision:1}});
    assert.equal(await post(reserve),held);
    assert.equal((await request(db,inventory,'POST',{...reserve,quantity:'3.625'})).status,409);

    const corrected=await history();
    assert.deepEqual(corrected.stock,{id:1,quantity:'9.625',reserved:'5.125',unit:'un'});
    assert.deepEqual(corrected.reservations,[{event_id:1,quantity:'3.125'},{event_id:2,quantity:'2.000'}]);
    const updated=corrected.items.find(movement=>movement.id===held);
    assert.equal(updated.created_at,original.created_at);
    assert.equal(updated.edited_by,'kauann@example.test');
    assert.ok(updated.edited_at);
    assert.equal(updated.notes,'Reserva corrigida');
    const {rows:[audit]}=await query('SELECT previous_values,new_values FROM crm.operation_movement_edits WHERE movement_id=$1',[held]);
    assert.equal(audit.previous_values.quantity,'2.500');
    assert.equal(audit.previous_values.notes,'Reserva original');
    assert.equal(audit.new_values.quantity,'3.625');

    assert.equal((await patch(held,{...revised,quantity:'4'})).status,409);
    assert.equal((await patch(held,{...revised,event_id:2,revision:1})).status,409);
    assert.equal((await patch(consumed,{kind:'consume',quantity:'3.626',event_id:1,revision:0})).status,409);
    const opening=corrected.items.find(movement=>movement.kind==='entry');
    assert.equal((await patch(opening.id,{kind:'entry',quantity:'1.01',revision:0})).status,409);
    assert.deepEqual(await history(),corrected);

    const alternatives=await Promise.all([
      patch(held,{...revised,notes:'Edição simultânea 1',revision:1}),
      patch(held,{...revised,notes:'Edição simultânea 2',revision:1}),
    ]);
    assert.deepEqual(alternatives.map(result=>result.status).sort(),[200,409]);

    const used=await post({kind:'reserve',quantity:'1.001',event_id:3});
    const released=await post({kind:'release',quantity:'1.001',event_id:3});
    await query("UPDATE crm.operation_events SET status='completed' WHERE id=3");
    assert.equal((await patch(released,{kind:'release',quantity:'1',event_id:3,revision:0})).status,409);
    assert.equal((await patch(used,{kind:'reserve',quantity:'1.001',notes:'Correção de texto',event_id:3,revision:0})).status,200);
    assert.deepEqual((await history()).stock,corrected.stock);
    assert.equal((await patch('9999999999',revised)).status,404);

    // An old reservation remains available even outside the visible history.
    await query(`INSERT INTO crm.operation_movements(inventory_id,kind,quantity,request_id)
      SELECT 1,CASE WHEN i%2=1 THEN 'entry' ELSE 'exit' END,0.001,gen_random_uuid()
      FROM generate_series(1,204) i ORDER BY i`);
    const recent=await history();
    assert.equal(recent.items.length,200);
    assert.ok(recent.items.every(movement=>movement.kind==='entry' || movement.kind==='exit'));
    assert.deepEqual(recent.reservations,corrected.reservations);

    db.readMeEventos=async()=>[{id:'equ-1',nome:'Equipamento importado',total_em_estoque:'4.125'}];
    const imported=await request(db,'/import/inventory','POST',{});
    assert.deepEqual(imported,{status:200,body:{inserted:1,skipped:0}});
    const second='/inventory/2/movements';
    const {body:importedHistory}=await request(db,second,'GET');
    assert.equal(importedHistory.stock.quantity,'4.125');
    assert.equal(importedHistory.items[0].notes,'Saldo inicial importado do MeEventos');
    assert.equal((await request(db,second,'POST',{kind:'exit',quantity:'3.125'})).status,201);
    assert.equal((await request(db,second,'POST',{kind:'entry',quantity:'4'})).status,201);
    const historicalDeficit=await request(db,second+'/'+importedHistory.items[0].id,'PATCH',{
      kind:'entry',quantity:'2',revision:0,
    });
    assert.equal(historicalDeficit.status,409);
    assert.match(historicalDeficit.body.error,/saldo insuficiente no histórico/);
    assert.equal((await request(db,second,'GET')).body.stock.quantity,'5.000');

    await assert.rejects(query("UPDATE crm.operation_movement_edits SET edited_by='Outra pessoa'"),{code:'42501'});
    await assert.rejects(query("UPDATE crm.operation_movements SET created_at=now()"),{code:'42501'});
  } finally {
    await database.close();
  }
});
