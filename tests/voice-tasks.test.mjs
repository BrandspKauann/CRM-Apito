import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import {handleVoiceTasks, processVoiceRequest} from '../voice-tasks.mjs';
const modulePath=process.env.CRM_TEST_PGLITE_MODULE;

test('exige sessão autenticada para ler a revisão',async()=>{
 let status;
 await handleVoiceTasks({method:'GET',url:'/api/voice-tasks/review'}, {},{username:()=>null,json:(_,s)=>status=s});
 assert.equal(status,401);
});

test('grupo autorizado, trava, revisão, reprodução e reentrega no PostgreSQL', {skip:!modulePath},async()=>{
 const {PGlite}=await import(pathToFileURL(modulePath));
 const db=await PGlite.create();
 try{
  await db.exec(`CREATE SCHEMA crm; CREATE SCHEMA crm_auth; CREATE ROLE brain_crm;
    CREATE TABLE crm_auth.accounts(email text primary key,name text);
    INSERT INTO crm_auth.accounts VALUES('ana1@qa.local','Ana Martins'),('ana2@qa.local','Ana Silva');
    CREATE TABLE crm.commercial_tasks(id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,title text,kind text,responsible text,due_on date NOT NULL,notes text,created_by text,assignee_username text);
    GRANT USAGE ON SCHEMA crm,crm_auth TO brain_crm; GRANT SELECT ON crm_auth.accounts TO brain_crm;
    GRANT ALL ON crm.commercial_tasks TO brain_crm; GRANT USAGE ON SEQUENCE crm.commercial_tasks_id_seq TO brain_crm;`);
  await db.exec(await readFile(new URL('../migrations/043_voice_tasks.sql',import.meta.url),'utf8'));
  const group='87654321@g.us',sender='555199999999@s.whatsapp.net',account='support-k';
  await db.query("INSERT INTO crm.support_voice_sources(account_id,group_jid,sender_jid,requester_name,enabled_from) VALUES ($1,$2,$3,'Anselmo',now()-interval '1 hour')",[account,group,sender]);
  const ingest=(msg,text,opts={})=>db.query('SELECT crm.receive_support_voice($1,$2,$3,$4,$5,$6,$7,$8) AS status',
   [opts.group||group,opts.sender||sender,msg,opts.sentAt||new Date(),text,'audio/ogg;codecs=opus',Buffer.from('OggS-fixture'),opts.account||account]).then(r=>r.rows[0].status);
  await db.exec('SET ROLE apito_voice_ingest');
  await assert.rejects(db.query('SELECT * FROM crm.support_voice_requests'),/permission denied/);
  const text='Uma tarefa para Kauan. Confira o prazo da proposta.';
  for(const wrong of [{group:'234@g.us'},{sender:'123@lid'},{account:'commercial'}])assert.equal(await ingest('x',text,wrong),'unauthorized');
  assert.equal(await ingest('old',text,{sentAt:new Date(Date.now()-86400000)}),'inactive');
  assert.equal(await ingest('id1',text),'queued');
  assert.equal(await ingest('id1',text),'duplicate');
  assert.equal(await ingest('id2','Uma tarefa para Ana. Confirme a reserva.'),'queued');
  assert.equal(await ingest('id3','A Ana já ligou para o hotel?'),'queued');
  await db.exec('RESET ROLE; SET ROLE apito_voice_processor;');
  const q=client=>client.query.bind(client);
  const options={legacyAccounts:[{name:'Kauann',username:'kauann@qa.local',aliases:['Kauan']}]};
  const run=()=>db.transaction(c=>processVoiceRequest(q(c),options));
  const created=await run();
  assert.equal(created.state,'created');
  const pending=await run(); assert.equal(pending.state,'review');
  const ignored=await run();assert.equal(ignored.state,'ignored');
  assert.equal(await run(),null);
  await db.exec('RESET ROLE; SET ROLE brain_crm;');
  const actions=async(method,url,body,range,origin=true)=>{
   let result={};
   const res={writeHead(status,headers){result={status,headers};return this;},end(data){result.data=data;}};
   const ctx={query:q(db),transaction:fn=>db.transaction(c=>fn(c)),username:()=> 'kauann@qa.local',legacyUsers:['kauann@qa.local'],
    sameOrigin:()=>origin,readJson:()=>body,json:(_,status,data)=>{result={status,data};}};
   await handleVoiceTasks({url,method,headers:{'content-type':'application/json',range}},res,ctx);
   return result;
  };
  const tasks=await db.query('SELECT * FROM crm.commercial_tasks');
  assert.equal(tasks.rows.length,1);assert.equal(tasks.rows[0].due_on,null);
  assert.equal(tasks.rows[0].requester_name,'Anselmo');assert.equal(tasks.rows[0].assignee_username,'kauann@qa.local');
  const review=await actions('GET','/api/voice-tasks/review');
  assert.equal(review.data.items.length,1);assert.match(review.data.items[0].reason,/Mais de uma/);
  assert.equal((await actions('GET','/api/voice-tasks/'+ignored.id)).status,404);
  assert.equal((await actions('GET','/api/voice-tasks/'+created.id)).data.transcript,text);
  let sample=await actions('GET','/api/voice-tasks/'+created.id+'/audio',null,'bytes=0-3');
  assert.equal(sample.status,206);assert.equal(sample.data.toString(),'OggS');
  const url='/api/voice-tasks/'+pending.id+'/review';
  const body={action:'create',title:'Confirmar reserva',assigneeUsername:'ana1@qa.local',dueOn:'2027-01-15'};
  assert.equal((await actions('POST',url,body,null,false)).status,403);
  assert.equal((await actions('POST',url,{...body,assigneeUsername:'inexistente'})).status,400);
  const a=await actions('POST',url,body),b=await actions('POST',url,body);
  assert.equal(a.data.taskId,b.data.taskId);assert.equal(a.data.state,'created');
  assert.equal((await db.query('SELECT count(*)::int n FROM crm.commercial_tasks')).rows[0].n,2);
 }finally{await db.close();}
});
