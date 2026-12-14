import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {handleStaffingCast} from '../staffing-cast.mjs';

const pgLiteModule=process.env.CRM_TEST_PGLITE_MODULE;

async function request(db,{method='GET',path='',body}={}) {
  const req=Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []),{
    url:'/api/casting'+path,method,headers:{'content-type':'application/json'}
  });
  let response;
  const res={
    writeHead(status) { response={status}; return this; },
    end(json) { response.body=JSON.parse(json); },
  };
  assert.equal(await handleStaffingCast(req,res,db),true);
  return response;
}

test('contabiliza escala confirmada no mês de São Paulo e disponibilidade da equipe ativa',{
  skip:!pgLiteModule && 'Defina CRM_TEST_PGLITE_MODULE para usar PostgreSQL isolado.',
},async()=>{
  const {PGlite}=await import(pathToFileURL(pgLiteModule));
  const database=await PGlite.create();
  try {
    await database.exec(`
      CREATE SCHEMA crm;
      CREATE SCHEMA brain;
      CREATE TABLE brain.contacts(id integer PRIMARY KEY,name text,email text,phone text,merged_into integer);
      INSERT INTO brain.contacts SELECT id,'Contato '||id,'','' FROM generate_series(1,9) id;
    `);
    for (const migration of ['004_event_staffing.sql','010_staffing_cast.sql']) {
      await database.exec(await readFile(new URL('../migrations/'+migration,import.meta.url),'utf8'));
    }
    await database.exec(`
      INSERT INTO crm.staffing_cast(contact_id,role,active) VALUES
        (1,'Técnico',true),(2,'tecnico',true),(3,'Coordenação',true),(4,'Função inativa',false),
        (5,'Coordenação',true),(6,'Operação',true),(7,'Operação',true),(8,'Técnico',true);
      SET TIME ZONE 'UTC';
      WITH local_month AS (
        SELECT date_trunc('month',statement_timestamp() AT TIME ZONE 'America/Sao_Paulo') AS local_start
      ), period AS (
        SELECT local_start AT TIME ZONE 'America/Sao_Paulo' AS month_start,
          (local_start+interval '1 month') AT TIME ZONE 'America/Sao_Paulo' AS next_start
        FROM local_month
      )
      INSERT INTO crm.staffing_events(id,name,starts_at,ends_at)
      SELECT event.id,'Escala '||event.id,event.starts_at,event.ends_at
      FROM period CROSS JOIN LATERAL (VALUES
        (1,month_start-interval '30 minutes',month_start+interval '30 minutes'),
        (2,month_start+interval '1 day',month_start+interval '2 days'),
        (3,next_start,next_start+interval '30 minutes'),
        (4,month_start-interval '30 minutes',month_start),
        (5,next_start-interval '30 minutes',next_start+interval '30 minutes')
      ) AS event(id,starts_at,ends_at);
      INSERT INTO crm.staffing_roles(id,event_id,name,capacity)
      SELECT id,id,'Equipe',5 FROM crm.staffing_events;
      INSERT INTO crm.staffing_assignments(role_id,contact_id,status) VALUES
        (1,1,'confirmed'),(2,1,'confirmed'),(2,2,'invited'),(3,3,'confirmed'),
        (2,4,'confirmed'),(4,5,'confirmed'),(2,6,'declined'),(5,8,'confirmed');
    `);
    const db={query:database.query.bind(database),transaction:database.transaction.bind(database)};
    const {status,body}=await request(db);
    assert.equal(status,200);
    assert.deepEqual(body.metrics,{active:7,roles:3,scheduled_this_month:2,available_this_month:5});
    assert.equal(body.members.length,8);
    const flags=Object.fromEntries(body.members.map(member=>[
      member.contact_id,[member.scheduled_this_month,member.available_this_month],
    ]));
    assert.deepEqual(flags,{
      1:[true,false],2:[false,true],3:[false,true],4:[true,false],
      5:[false,true],6:[false,true],7:[false,true],8:[true,false],
    });

    const added=await request(db,{method:'POST',body:{contact_id:9,role:'Suporte'}});
    assert.equal(added.status,201);
    assert.equal(added.body.active,true);
    assert.equal((await request(db)).body.metrics.available_this_month,6);
    const edited=await request(db,{method:'PATCH',path:'/'+added.body.id,body:{active:false}});
    assert.equal(edited.status,200);
    assert.equal(edited.body.active,false);
    assert.deepEqual((await request(db)).body.metrics,body.metrics);
  } finally {
    await database.close();
  }
});
