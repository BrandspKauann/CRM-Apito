import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {runKommoIncremental} from '../kommo-incremental.mjs';

const modulePath=process.env.CRM_TEST_PGLITE_MODULE;
const origin='https://fixture.kommo.com';
const account=123;
const horizon=Math.floor(Date.UTC(2026,11,8,12)/1000);
const kinds=['companies','contacts','events','leads','tasks'];
const epoch=at=>new Date(at*1000).toISOString();
const empty={status:204,payload:null};
const postgres={skip:!modulePath && 'Defina CRM_TEST_PGLITE_MODULE para usar PostgreSQL isolado.'};

async function fixture(t) {
  const {PGlite}=await import(pathToFileURL(modulePath));
  const db=await PGlite.create();
  t.after(()=>db.close());
  for (const name of ['001_kommo_import.sql','030_kommo_incremental.sql']) {
    await db.exec(await readFile(new URL('../migrations/'+name,import.meta.url),'utf8'));
  }
  await db.query(`INSERT INTO kommo_import.sync_state(account_id,stream,cursor,status)
    VALUES($1,'@source',jsonb_build_object('origin',$2::text),'complete')`,[account,origin]);
  const run=(readKommo,options={})=>runKommoIncremental({
    query:db.query.bind(db),transaction:db.transaction.bind(db),origin,readKommo,
    now:()=>(horizon+120)*1000,overlapSeconds:10,initialOverlapSeconds:10,...options,
  });
  return {db,run};
}

function readLists(data,requests=[]) {
  return async (path,{signal})=>{
    assert.ok(signal instanceof AbortSignal);
    const url=new URL(path,origin), kind=url.pathname.split('/').at(-1);
    const field=kind==='events' ? 'created_at' : 'updated_at';
    const from=Number(url.searchParams.get('filter['+field+'][from]'));
    const to=Number(url.searchParams.get('filter['+field+'][to]'));
    const limit=Number(url.searchParams.get('limit'));
    const page=Number(url.searchParams.get('page'));
    assert.equal(url.searchParams.get('order[id]'),kind==='events' ? null : 'asc');
    requests.push({kind,from,to,page,limit,with:url.searchParams.get('with')});
    const filtered=(data[kind] ?? []).filter(item=>item[field]>from && item[field]<to);
    const rows=filtered.slice((page-1)*limit,page*limit);
    if (!rows.length) return empty;
    const next=filtered.length>page*limit ? {href:'?page='+(page+1)} : undefined;
    return {status:200,payload:{_page:page,_embedded:{[kind]:rows},_links:{next}}};
  };
}

test('sincroniza quatro cadastros integrais e eventos sem apagar conteúdo mais novo',postgres,async t=>{
  const {db,run}=await fixture(t);
  const existing={id:1,account_id:account,updated_at:horizon-5,name:'Já mais novo',
    _embedded:{contacts:[{id:123}]},custom_fields_values:[{field_id:5,values:[{value:'mantido'}]}]};
  await db.query(`INSERT INTO kommo_import.records(account_id,kind,source_id,payload,synced_at)
    VALUES($1,'leads','1',$2,'2026-11-22T00:00:00Z')`,[account,existing]);
  const requests=[];
  const data={
    leads:[{id:1,account_id:account,updated_at:horizon-6,name:'Versão antiga'},
      {id:2,account_id:account,updated_at:horizon,name:'Outro negócio',custom_fields_values:[{field_id:6,values:[]}]}],
    companies:[{id:3,account_id:account,updated_at:horizon-2,name:'Outra empresa'}],
    contacts:[{id:4,account_id:account,updated_at:horizon-3,custom_fields_values:[{field_id:5,values:[]}]}],
    tasks:[{id:5,account_id:account,updated_at:horizon-4,result:{text:'Tarefa concluída'}}],
    events:[{id:'event-1',account_id:account,created_at:horizon-5,value_after:[{status:1}]}],
  };
  const output=await run(readLists(data,requests));
  assert.equal(output.status,'idle');
  assert.equal(output.changed,5);
  assert.deepEqual(output.streams.map(({kind})=>kind),kinds);
  for (const row of output.streams) {
    assert.equal(new Date(row.covered_through).toISOString(),epoch(horizon));
    assert.ok(row.last_success_at);
    assert.equal(row.consecutive_failures,0);
  }
  const {rows:stored}=await db.query('SELECT kind,source_id,payload,synced_at FROM kommo_import.records');
  assert.deepEqual(stored.find(row=>row.source_id==='1').payload,existing);
  assert.equal(new Date(stored.find(row=>row.source_id==='1').synced_at).toISOString(),'2026-11-22T00:00:00.000Z');
  assert.deepEqual(stored.find(row=>row.source_id==='2').payload,data.leads[1]);
  assert.deepEqual(stored.find(row=>row.source_id==='event-1').payload,data.events[0]);
  assert.match(requests.find(row=>row.kind==='leads').with,/contacts/);
  assert.equal(requests.find(row=>row.kind==='events').limit,100);
  const sameVersion={id:1,account_id:account,updated_at:horizon-5,_embedded:{companies:[{id:99}]}};
  const second=await run(readLists({leads:[sameVersion,data.leads[1]]}),{now:()=>(horizon+125)*1000});
  assert.equal(second.changed,1);
  assert.deepEqual((await db.query("SELECT payload FROM kommo_import.records WHERE source_id='1'")).rows[0].payload,
    {...existing,_embedded:{...existing._embedded,companies:[{id:99}]}});
  const noChanges=await run(readLists(data),{now:()=>(horizon+125)*1000});
  assert.equal(noChanges.processed,0);
});

test('divide uma janela cheia e retoma a paginação de um segundo em ID ascendente',postgres,async t=>{
  const {db,run}=await fixture(t);
  const leads=Array.from({length:4},(_,i)=>({id:i+10,account_id:account,updated_at:horizon-1}));
  const requests=[];
  const reader=readLists({leads},requests);
  const first=await run(reader,{pageSize:2,initialOverlapSeconds:3});
  assert.equal(first.status,'idle');
  assert.equal(first.changed,4);
  const pages=requests.filter(row=>row.kind==='leads' && row.to-row.from===2);
  assert.ok(pages.some(row=>row.page===2));
  assert.ok(pages.some(row=>row.page===3));
  assert.ok(requests.some(row=>row.kind==='leads' && row.to-row.from>2));
  assert.equal((await db.query("SELECT count(*)::int AS n FROM kommo_import.records WHERE kind='leads'")).rows[0].n,4);
});

test('não avança sobre uma lista de eventos densa sem paginação estável',postgres,async t=>{
  const {db,run}=await fixture(t);
  const events=[{id:'event-a',created_at:horizon},{id:'event-b',created_at:horizon}];
  const requests=[];
  const result=await run(readLists({events},requests),{pageSize:2,initialOverlapSeconds:2});
  const state=result.streams.find(row=>row.kind==='events');
  assert.equal(new Date(state.covered_through).toISOString(),epoch(horizon-1));
  assert.equal(state.last_error_code,'source_window_saturated');
  assert.ok(requests.filter(row=>row.kind==='events').every(row=>row.page===1));
  assert.equal(result.streams.filter(row=>new Date(row.covered_through).toISOString()===epoch(horizon)).length,4);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM kommo_import.records WHERE kind='events'")).rows[0].n,0);
});

test('trata resposta incompleta por entidade, respeita Retry-After e evita execução concorrente',postgres,async t=>{
  const {db,run}=await fixture(t);
  const first=await run(async path=>path.startsWith('/api/v4/companies?') ? {status:200,payload:{}} : empty);
  assert.equal(first.status,'backoff');
  const failed=first.streams.find(row=>row.kind==='companies');
  assert.equal(failed.covered_through,null);
  assert.equal(failed.last_success_at,null);
  assert.equal(failed.last_error_code,'invalid_source_page');
  assert.equal(failed.consecutive_failures,1);
  assert.equal(first.streams.filter(row=>row.last_success_at).length,4);
  await db.exec("UPDATE kommo_import.incremental_state SET retry_at=now()-interval '1 second'");
  const throttled=await run(async()=>{
    throw Object.assign(Error('Simulação da Kommo'),{status:429,retryAfterMs:90000});
  });
  assert.equal(throttled.status,'backoff');
  assert.equal(throttled.processed,1);
  assert.ok(throttled.streams.every(row=>new Date(row.retry_at)>Date.now()+60_000));
  const paused=await run(async()=>assert.fail('Não deve consultar a Kommo na pausa'));
  assert.equal(paused.status,'backoff');
  assert.equal(paused.processed,0);
  await db.exec(`UPDATE kommo_import.incremental_runs
    SET pause_until=NULL,lease_id=gen_random_uuid(),lease_until=now()+interval '1 minute'`);
  const busy=await run(async()=>assert.fail('Outro processo possui a execução'));
  assert.equal(busy.status,'busy');
  assert.equal(busy.processed,0);
});

test('reverte gravações se o checkpoint da página falhar',postgres,async t=>{
  const {db,run}=await fixture(t);
  const reader=readLists({companies:[{id:7,account_id:account,updated_at:horizon-1}]});
  const interrupted=callback=>db.transaction(client=>callback({
    query(sql,params) {
      if (sql.includes('SET\n      scan_from=')) throw Error('checkpoint interrompido');
      return client.query(sql,params);
    },
  }));
  await assert.rejects(()=>run(reader,{transaction:interrupted}),/checkpoint interrompido/);
  const {rows:[state]}=await db.query("SELECT cursor_at FROM kommo_import.incremental_state WHERE kind='companies'");
  assert.equal(state.cursor_at,null);
  const {rows:[records]}=await db.query('SELECT count(*)::int AS total FROM kommo_import.records');
  assert.equal(records.total,0);
  assert.equal((await run(reader)).changed,1);
});
