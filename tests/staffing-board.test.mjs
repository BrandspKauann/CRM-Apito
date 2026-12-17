import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {handleStaffing,handleStaffingInvite} from '../staffing.mjs';

const pgLiteModule=process.env.CRM_TEST_PGLITE_MODULE;

async function request(db,path='',{method='GET',body,headers={}}={}) {
  const req=Object.assign(Readable.from(body===undefined ? [] : [Buffer.from(JSON.stringify(body))]),{
    url:'/api/staffing'+path,method,headers:{'content-type':'application/json',...headers},
  });
  let response;
  const res={
    writeHead(status) { response={status}; return this; },
    end(json) { response.body=JSON.parse(json); },
  };
  const handler=path==='-invite' ? handleStaffingInvite : handleStaffing;
  assert.equal(await handler(req,res,db),true);
  return response;
}

test('a escala acompanha convites, conflitos e vínculo do grupo com dados existentes',{
  skip:!pgLiteModule && 'Defina CRM_TEST_PGLITE_MODULE para usar PostgreSQL isolado.',
},async t=>{
  const {PGlite}=await import(pathToFileURL(pgLiteModule));
  const database=await PGlite.create();
  t.after(()=>database.close());
  await database.exec(`
    CREATE SCHEMA crm;
    CREATE SCHEMA brain;
    CREATE TABLE brain.contacts(id integer PRIMARY KEY,name text,email text,phone text,merged_into integer);
    INSERT INTO brain.contacts SELECT id,'Contato '||id,'contato'||id||'@example.test','1190000000'||id
    FROM generate_series(1,4) id;
  `);
  const apply=async file=>database.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  await apply('004_event_staffing.sql');
  await database.exec('CREATE TABLE crm.event_invitations(assignment_id integer PRIMARY KEY)');
  await database.exec(`
    INSERT INTO crm.staffing_events(id,name,starts_at,ends_at,location) VALUES
      (1,'Primeiro evento',now()+interval '1 day',now()+interval '1 day 2 hours','Local A'),
      (2,'Outro evento',now()+interval '1 day 1 hour',now()+interval '1 day 2 hours','Local B'),
      (3,'Evento seguinte',now()+interval '1 day 2 hours',now()+interval '1 day 3 hours','Local C'),
      (4,'Evento antigo',now()-interval '2 days',now()-interval '1 day','Local D');
    CREATE TABLE crm.operation_events(staffing_event_id int,status text);
    INSERT INTO crm.operation_events SELECT id,'confirmed' FROM crm.staffing_events;
    INSERT INTO crm.staffing_roles(id,event_id,name,capacity)
      SELECT id,id,'Equipe',1 FROM crm.staffing_events;
    INSERT INTO crm.staffing_assignments(id,role_id,contact_id,status) VALUES
      (1,1,1,'invited'),(2,2,1,'confirmed'),(3,3,1,'invited'),
      (4,1,2,'invited'),(5,1,3,'invited'),(6,4,4,'invited'),(7,1,4,'invited');
  `);
  const legacyToken='a'.repeat(64);
  const expiredToken='b'.repeat(64);
  await database.query('UPDATE crm.staffing_assignments SET invite_hash=$2 WHERE id=$1',
    [5,createHash('sha256').update(legacyToken).digest('hex')]);
  await database.query('UPDATE crm.staffing_assignments SET invite_hash=$2 WHERE id=$1',
    [6,createHash('sha256').update(expiredToken).digest('hex')]);
  await apply('028_staffing_invite_activity.sql');

  const db={query:database.query.bind(database),transaction:database.transaction.bind(database)};
  const post=(path,body={})=>request(db,path,{method:'POST',body});
  const patch=(path,body)=>request(db,path,{method:'PATCH',body});
  const publicInvite=(token,action)=>post('-invite',{token,action});
  await database.exec("UPDATE crm.operation_events SET status='cancelled'");
  assert.deepEqual((await request(db)).body.events,[]);
  assert.equal((await post('/events')).status,409);
  await database.exec("UPDATE crm.operation_events SET status='confirmed'");
  const findAssignment=async id=>{
    const response=await request(db);
    assert.equal(response.status,200);
    return response.body.events.flatMap(event=>event.roles.flatMap(role=>role.assignments)).find(row=>row.id===id);
  };

  await t.test('distingue convite preparado de compartilhado e mantém dados antigos',async()=>{
    const initial=await findAssignment(4);
    assert.deepEqual(initial,{
      id:4,contact_id:2,contact_name:'Contato 2',contact_email:'contato2@example.test',contact_phone:'11900000002',
      status:'invited',link_prepared_at:null,shared_at:null,responded_at:null,has_link:false,
      link_expired:false,conflict:false,invite_state:'not_prepared',
    });
    assert.equal((await findAssignment(5)).invite_state,'pending');
    assert.equal((await findAssignment(5)).shared_at,null);
    assert.equal((await post('/assignments/4/shared')).status,409);
    const prepared=await post('/assignments/4/link');
    assert.equal(prepared.status,201);
    assert.match(prepared.body.token,/^[a-f0-9]{64}$/);
    assert.ok(prepared.body.link_prepared_at);
    assert.equal(prepared.body.shared_at,null);
    const staged=await findAssignment(4);
    assert.equal(staged.invite_state,'prepared');
    assert.equal(staged.has_link,true);
    assert.equal(staged.link_prepared_at,prepared.body.link_prepared_at);
    assert.equal(staged.shared_at,null);
    assert.equal('token' in staged,false);
    assert.equal('invite_hash' in staged,false);
    const firstShare=await post('/assignments/4/shared',{link_prepared_at:prepared.body.link_prepared_at});
    assert.equal(firstShare.status,200);
    assert.ok(firstShare.body.shared_at);
    assert.deepEqual(await post('/assignments/4/shared'),firstShare);
    assert.equal((await findAssignment(4)).invite_state,'pending');
    const rotated=(await post('/assignments/4/link')).body;
    assert.notEqual(rotated.token,prepared.body.token);
    assert.equal((await findAssignment(4)).shared_at,null);
    assert.equal((await publicInvite(prepared.body.token,'view')).status,404);
    assert.equal((await post('/assignments/4/shared',{link_prepared_at:prepared.body.link_prepared_at})).status,409);
    assert.equal((await post('/assignments/4/shared',{link_prepared_at:'inválido'})).status,400);
    assert.equal((await post('/assignments/4/shared',{link_prepared_at:rotated.link_prepared_at})).status,200);
    assert.equal((await publicInvite(rotated.token,'decline')).body.status,'declined');
    assert.equal((await publicInvite(rotated.token,'confirm')).status,409);
    const declined=await findAssignment(4);
    assert.equal(declined.invite_state,'declined');
    assert.ok(declined.responded_at);
    assert.ok(declined.shared_at);
    assert.equal((await patch('/assignments/4',{status:'invited'})).status,200);
    assert.deepEqual(await findAssignment(4),initial);
  });

  await t.test('sinaliza sobreposição, preserva lotação e respeita a expiração',async()=>{
    assert.equal((await findAssignment(1)).conflict,true);
    assert.equal((await findAssignment(2)).conflict,false);
    assert.equal((await findAssignment(3)).conflict,false);
    const overlap=await patch('/assignments/1',{status:'confirmed'});
    assert.equal(overlap.status,409);
    assert.match(overlap.body.error,/já está confirmado/);
    assert.equal((await patch('/assignments/3',{status:'confirmed'})).status,200);
    assert.equal((await patch('/assignments/4',{status:'confirmed'})).status,200);
    const freshToken=(await post('/assignments/7/link')).body.token;
    const full=await publicInvite(freshToken,'confirm');
    assert.equal(full.status,409);
    assert.match(full.body.error,/vagas.*preenchidas/);
    assert.equal((await findAssignment(7)).invite_state,'prepared');
    assert.equal((await post('/assignments/6/link')).status,410);
    assert.equal((await findAssignment(6)).link_expired,true);
    assert.equal((await post('/assignments/6/shared')).status,410);
    assert.equal((await publicInvite(expiredToken,'confirm')).status,410);
  });

  await t.test('altera somente o link válido do grupo e restringe o acesso pelo convite',async()=>{
    const groupPath='/events/1/group';
    const group_url='https://chat.whatsapp.com/convite-de-teste';
    const {rows:[before]}=await database.query('SELECT * FROM crm.staffing_events WHERE id=1');
    assert.equal((await patch(groupPath,{})).status,400);
    assert.equal((await patch(groupPath,{group_url:'https://chat.whatsapp.com.example.test/convite'})).status,400);
    assert.equal((await patch('/events/999/group',{group_url})).status,404);
    assert.equal((await request(db,groupPath,{method:'PATCH',headers:{'sec-fetch-site':'cross-site'},body:{group_url}})).status,403);
    assert.deepEqual(await patch(groupPath,{group_url}),{status:200,body:{id:1,group_url}});
    const {rows:[after]}=await database.query('SELECT * FROM crm.staffing_events WHERE id=1');
    assert.deepEqual(after,{...before,group_url});
    const token=(await post('/assignments/7/link')).body.token;
    assert.equal((await publicInvite(token,'view')).body.group_url,null);
    assert.equal((await patch('/assignments/4',{status:'declined'})).status,200);
    const confirmed=await publicInvite(token,'confirm');
    assert.equal(confirmed.status,200);
    assert.equal(confirmed.body.group_url,group_url);
    assert.equal('contact_email' in confirmed.body,false);
    assert.deepEqual(await patch(groupPath,{group_url:''}),{status:200,body:{id:1,group_url:''}});
    assert.equal((await publicInvite(token,'view')).body.group_url,'');
  });
});
