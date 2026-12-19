import assert from 'node:assert/strict';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {signWebhook} from '../developer-contract.mjs';
import {resolveWebhookDestination} from '../developer-webhook-transport.mjs';

const modulePath=process.env.CRM_TEST_PGLITE_MODULE;
const owner='api-owner@example.test';
const other='api-other@example.test';
const hash=text=>createHash('sha256').update(text).digest('hex');

test('a configuração de destino valida endereços sem fazer conexões HTTP',async()=>{
  const url='https://receiver.example.test/path';
  const mockLookup=addresses=>async()=>addresses.map(address=>({address,family:4}));
  const allowed=await resolveWebhookDestination(url,{lookupAddress:mockLookup(['1.1.1.1'])});
  assert.equal(allowed.url.href,url);
  assert.equal(allowed.address,'1.1.1.1');
  await assert.rejects(()=>resolveWebhookDestination(url,{lookupAddress:mockLookup(['192.0.2.10'])}),
    {code:'non_public_destination'});
  await assert.rejects(()=>resolveWebhookDestination(url,{lookupAddress:mockLookup(['1.1.1.1','192.0.2.10'])}),
    {code:'non_public_destination'});
  await assert.rejects(()=>resolveWebhookDestination('http://receiver.example.test',{lookupAddress:mockLookup([])}),
    {code:'invalid_destination'});
});

test('rotas da API validam credenciais e gravam recibos e entregas na base do CRM',{
  skip:!modulePath && 'Defina CRM_TEST_PGLITE_MODULE para usar PostgreSQL isolado.',
},async t=>{
  const {PGlite}=await import(pathToFileURL(modulePath));
  const db=await PGlite.create();
  const config={
    CRM_ADMIN_USER:owner,CRM_ADMIN_PASSWORD:'fixture-password',CRM_SESSION_SECRET:'segredo-exclusivo-para-testes-da-api',
    CRM_CONTACT_PASSWORD:'',CRM_ENCRYPTION_KEY:'d'.repeat(64),CRM_DEVELOPER_WEBHOOK_KEY:'e'.repeat(64),
    CRM_VPS_CONNECTION:'',DATABASE_URL:'postgresql://fixture@localhost/crm_developer_test',
  };
  const prior=Object.fromEntries(Object.keys(config).map(key=>[key,process.env[key]]));
  Object.assign(process.env,config);
  t.after(async()=>{
    try { await (await import('../db.mjs')).closeDatabase(); }
    finally {
      for (const [key,value] of Object.entries(prior)) {
        if (value===undefined) delete process.env[key];
        else process.env[key]=value;
      }
      await db.close();
    }
  });
  const apply=async path=>db.exec(await readFile(new URL('../'+path,import.meta.url),'utf8'));
  await apply('schema.sql');
  for (const migration of ['007_event_operations','008_commercial_workspace','015_website_lead_attribution','019_crm_accounts',
    '023_record_activity','025_task_reminders','026_task_outcome','029_developer_api','069_security']) {
    await apply('migrations/'+migration+'.sql');
  }
  const query=async (sql,params)=>{
    const result=params===undefined ? (await db.exec(sql)).at(-1) : await db.query(sql,params);
    return {...result,rowCount:result.affectedRows || result.rows.length};
  };
  t.mock.method(Pool.prototype,'query',query);
  t.mock.method(Pool.prototype,'connect',async()=>({query,release(){}}));
  const {handler}=await import('../server.mjs');
  const otherToken='A'.repeat(43);
  await db.query(`INSERT INTO crm_auth.sessions(digest,username,expires_at)
    VALUES($1,$2,now()+interval '5 minutes')`,[hash(otherToken),other]);
  const legacy=Buffer.from(JSON.stringify({user:owner,expires:Date.now()+300_000})).toString('base64url');
  const oldToken=legacy+'.'+createHmac('sha256',config.CRM_SESSION_SECRET).update(legacy).digest('base64url');
  const ownerToken='B'.repeat(43);
  await db.query("INSERT INTO crm_auth.sessions(digest,username,expires_at) VALUES($1,$2,now()+interval '5 minutes')",[hash(ownerToken),owner]);
  await db.query("INSERT INTO crm_auth.protection(username,role_name) VALUES($1,'admin')",[other]);
  const session=value=>({cookie:'crm_apito_session='+value});
  const bearer=value=>({authorization:'Bearer '+value});
  async function request(method,url,body,headers={}) {
    const raw=body===undefined ? [] : [Buffer.from(JSON.stringify(body))];
    const req=Object.assign(Readable.from(raw),{
      method,url,headers:{host:'crm.example.test','content-type':'application/json',...headers},
    });
    let response;
    await handler(req,{
      once(){},
      writeHead(status,headers) { response={status,headers}; return this; },
      end(raw) { response.body=JSON.parse(raw); },
    });
    return response;
  }
  const admin=(method,path='',body,token=ownerToken,headers={})=>request(method,'/api/developer'+path,body,{...session(token),...headers});
  const publicApi=(method,path,body,token,headers={})=>request(method,'/api/v1'+path,body,{
    ...(token ? bearer(token) : {}),...headers,
  });
  const subscriptionId=randomUUID();
  await db.query('INSERT INTO crm_developer.subscriptions(id,owner,name,url,events) VALUES($1,$2,$3,$4,$5)',[
    subscriptionId,owner,'Fila fixture','https://receiver.example.test',
    ['company.created','company.updated','opportunity.stage_changed','lead.created'],
  ]);
  let key,company;

  await t.test('protege a gerência por conta e emite a chave uma vez',async()=>{
    assert.equal((await request('GET','/api/developer')).status,401);
    assert.equal((await admin('GET','',undefined,ownerToken,{'sec-fetch-site':'cross-site'})).status,403);
    assert.equal((await admin('GET','',undefined,oldToken)).status,401);
    const created=await admin('POST','/keys',{
      name:'Integração de teste',scopes:['companies:read','companies:write','opportunities:write'],
    });
    assert.equal(created.status,201);
    key=created.body;
    assert.match(key.secret,/^apito_[A-Za-z\d_-]{43}$/);
    assert.equal((await db.query('SELECT digest FROM crm_developer.api_keys WHERE id=$1',[key.id])).rows[0].digest,hash(key.secret));
    const ours=await admin('GET');
    assert.equal(ours.body.keys?.[0]?.id,key.id);
    assert.equal('secret' in ours.body.keys[0],false);
    assert.equal('digest' in ours.body.keys[0],false);
    const theirs=await admin('GET','',undefined,otherToken);
    assert.deepEqual(theirs.body.keys,[]);
    assert.deepEqual(theirs.body.subscriptions,[]);
    assert.equal((await admin('DELETE','/keys/'+key.id,undefined,otherToken)).status,404);
    assert.equal((await admin('GET','/subscriptions/'+subscriptionId+'/deliveries',undefined,otherToken)).status,404);
  });

  await t.test('aplica escopos, limite de uso, idempotência e revogação',async()=>{
    const token=key.secret;
    assert.equal((await publicApi('GET','/companies')).status,401);
    assert.equal((await publicApi('GET','/companies',undefined,undefined,session(ownerToken))).status,401);
    const forbidden=await publicApi('GET','/contacts',undefined,token);
    assert.equal(forbidden.status,403);
    assert.equal(forbidden.body.error.code,'insufficient_scope');
    const receipt={'idempotency-key':'company-fixture'};
    const input={name:'Empresa integrada',city:'São Paulo'};
    const created=await publicApi('POST','/companies',input,token,receipt);
    assert.equal(created.status,201);
    company=created.body;
    const replay=await publicApi('POST','/companies',input,token,receipt);
    assert.equal(replay.status,201);
    assert.equal(replay.headers['Idempotency-Replayed'],'true');
    assert.deepEqual(replay.body,company);
    assert.equal((await publicApi('POST','/companies',{...input,city:'Campinas'},token,receipt)).status,409);
    assert.deepEqual((await publicApi('GET','/companies/'+company.id,undefined,token)).body,company);
    assert.equal((await db.query('SELECT count(*)::int AS total FROM brain.companies')).rows[0].total,1);
    const limitState=await db.query(`UPDATE crm_developer.rate_limits SET requests=120,window_start=date_trunc('minute',now())
      WHERE source='api' AND credential_id=$1 RETURNING requests`,[key.id]);
    assert.equal(limitState.rows[0].requests,120);
    const limited=await publicApi('GET','/companies',undefined,token);
    assert.equal(limited.status,429);
    assert.equal(limited.headers['Retry-After'],'60');
    await db.query(`UPDATE crm_developer.rate_limits SET window_start=window_start-interval '1 minute'
      WHERE source='api' AND credential_id=$1`,[key.id]);
    assert.equal((await publicApi('GET','/companies',undefined,token)).status,200);
    const temporary=await admin('POST','/keys',{name:'Revogada',scopes:['companies:read']});
    assert.equal((await publicApi('GET','/companies',undefined,temporary.body.secret)).status,200);
    assert.equal((await admin('DELETE','/keys/'+temporary.body.id)).status,200);
    assert.equal((await publicApi('GET','/companies',undefined,temporary.body.secret)).status,401);
  });

  await t.test('confirma Bearer e HMAC de receptor e nunca grava duas vezes a mesma entrega',async()=>{
    const created=await admin('POST','/receivers',{name:'Recepção de teste',operations:['leads.create','companies.update']});
    assert.equal(created.status,201);
    const receiver=created.body;
    assert.equal((await admin('GET')).body.receivers[0].secret,undefined);
    const lead={operation:'leads.create',data:{title:'Solicitação integrada',email:'lead@example.test'}};
    const headers={'x-apito-delivery-id':'lead-fixture',...bearer(receiver.secret)};
    const received=await request('POST',receiver.url,lead,headers);
    assert.equal(received.status,201);
    assert.equal(received.body.created_by,owner);
    assert.equal(received.body.source,'manual');
    const replay=await request('POST',receiver.url,lead,headers);
    assert.equal(replay.headers['Idempotency-Replayed'],'true');
    assert.deepEqual(replay.body,received.body);
    assert.equal((await request('POST',receiver.url,{...lead,data:{title:'Outro lead'}},headers)).status,409);
    assert.equal((await request('POST',receiver.url,{operation:'contacts.create',data:{name:'Fora do escopo'}},{
      ...headers,'x-apito-delivery-id':'forbidden-fixture',
    })).status,403);

    const update={operation:'companies.update',record_id:company.id,data:{city:'Sorocaba'}};
    function signed(deliveryId,body,secondsAgo=0) {
      const timestamp=String(Math.floor(Date.now()/1000)-secondsAgo);
      return {'x-apito-delivery-id':deliveryId,'x-apito-timestamp':timestamp,
        'x-apito-signature':signWebhook(receiver.secret,timestamp,deliveryId,Buffer.from(JSON.stringify(body)))};
    }
    const signedHeaders=signed('company-update',update);
    const expiredHeaders=signed('company-update',update,400);
    assert.equal((await request('POST',receiver.url,update,expiredHeaders)).status,401);
    assert.equal((await request('POST',receiver.url,{...update,data:{city:'Outro conteúdo'}},signedHeaders)).status,401);
    for (const record_id of [true,[company.id]]) {
      const malformed={...update,record_id};
      assert.equal((await request('POST',receiver.url,malformed,signed('company-update',malformed))).status,400);
    }
    const changed=await request('POST',receiver.url,update,signedHeaders);
    assert.equal(changed.status,200);
    assert.equal(changed.body.city,'Sorocaba');
    assert.equal((await request('POST',receiver.url,update,signedHeaders)).headers['Idempotency-Replayed'],'true');
    const recorded=await db.query('SELECT request_key FROM crm_developer.request_receipts WHERE credential_id=$1 ORDER BY request_key',[receiver.id]);
    assert.deepEqual(recorded.rows,[{request_key:'company-update'},{request_key:'lead-fixture'}]);
    assert.equal((await admin('DELETE','/receivers/'+receiver.id)).status,200);
    assert.equal((await request('POST',receiver.url,lead,headers)).status,401);
  });

  await t.test('enfileira eventos tanto pelo CRM como pela API sem duplicar replays ou expor cadastros',async()=>{
    const app=await request('POST','/api/companies',{name:'Empresa cadastrada no CRM',city:'Santos'},session(ownerToken));
    assert.equal(app.status,201);
    const opportunityReceipt={'idempotency-key':'opportunity-fixture'};
    assert.equal((await publicApi('POST','/opportunities',{name:'Sem vínculo'},key.secret,opportunityReceipt)).status,400);
    const opportunity=await publicApi('POST','/opportunities',{name:'Oportunidade de teste',company_id:app.body.id},
      key.secret,opportunityReceipt);
    assert.equal(opportunity.status,201);
    const id=opportunity.body.id;
    const moved=await publicApi('PATCH','/opportunities/'+id,{stage:'Proposta'},key.secret);
    assert.equal(moved.status,200);
    assert.equal((await publicApi('PATCH','/opportunities/'+id,{stage:'Proposta'},key.secret)).status,200);
    const {rows:deliveryRows}=await db.query('SELECT payload,status FROM crm_developer.deliveries WHERE subscription_id=$1',[subscriptionId]);
    const byType=type=>deliveryRows.filter(row=>row.payload.event===type).map(row=>row.payload);
    assert.equal(deliveryRows.length,5);
    assert.ok(deliveryRows.every(row=>row.status==='pending'));
    assert.deepEqual(byType('company.created').map(row=>row.resource_id).sort(),[company.id,app.body.id].sort());
    assert.deepEqual(byType('company.created')[0].data,{});
    assert.deepEqual(byType('company.updated').map(row=>row.resource_id),[company.id]);
    assert.deepEqual(byType('lead.created')[0].data,{status:'new'});
    assert.deepEqual(byType('opportunity.stage_changed')[0].data,{
      previous_stage:opportunity.body.stage,stage:'Proposta',
    });
    const recent=await admin('GET','/subscriptions/'+subscriptionId+'/deliveries');
    assert.equal(recent.status,200);
    assert.equal(recent.body.items.length,5);
  });
});
