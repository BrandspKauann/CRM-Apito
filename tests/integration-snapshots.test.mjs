import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {dashboardMarketing} from '../dashboard-marketing.mjs';
import {normalizeIntegrationSnapshot,saveIntegrationSnapshot} from '../integration-snapshots.mjs';
import {leadOrigins} from '../lead-origins.mjs';

const period = {start:'2026-10-01',end:'2026-10-31'};
const previous = {start:'2026-08-31',end:'2026-09-30'};
const preview = {
  provider:'meeventos',type:'preview',period,
  report:{sampledClients:4,sampledEvents:2,sampleLimit:20,email:'cliente@example.test'},
};

test('aceita apenas métricas agregadas e intervalos válidos', () => {
  assert.deepEqual(normalizeIntegrationSnapshot(preview),{
    provider:'meeventos',report_type:'preview',period_start:period.start,period_end:period.end,
    payload:{status:'ok',metrics:{sampledClients:4,sampledEvents:2,sampleLimit:20}},
  });
  assert.equal(normalizeIntegrationSnapshot({...preview,provider:'constructor'}),null);
  assert.equal(normalizeIntegrationSnapshot({...preview,period:{start:'2026-02-30',end:period.end}}),null);
  assert.equal(normalizeIntegrationSnapshot({...preview,type:'marketing'}),null);
});

test('arquiva as duas janelas após a leitura e preserva as fontes quando a captura falha', async t => {
  t.mock.method(console,'warn',()=>{});
  const started=[];
  let captures;
  const result = await dashboardMarketing({period,previous,buckets:[]},{
    configured: provider => provider !== 'google-ads',
    open: async provider => {
      started.push(provider);
      if (provider === 'google-search-console') throw Error('API indisponível');
      return async () => ({reports:[
        {rows:[{metricValues:[{value:'100'},{value:'90'},{value:'180'},{value:'6'}]}]},
        {rows:[{metricValues:[{value:'70'},{value:'60'},{value:'150'},{value:'3'}]}]},
        {rows:[]},
      ]});
    },
    query: async (sql,[batch]) => {
      assert.match(sql,/INSERT INTO crm\.integration_report_snapshots/);
      captures=JSON.parse(batch);
      throw Error('Banco indisponível para captura');
    },
  });
  assert.deepEqual(started,['google-analytics','google-search-console']);
  assert.deepEqual(result.sources.map(source=>source.status),['ok','error','unconfigured']);
  assert.equal(result.sources[0].metrics[0].previous,70);
  assert.deepEqual(captures.map(row=>[row.period_start,row.period_end,row.payload.metrics.sessions]),[
    [period.start,period.end,100],
    [previous.start,previous.end,70],
  ]);
});

test('preserva campanhas na leitura ao vivo e arquiva só métricas agregadas', async () => {
  let capture;
  let reportReads=0;
  const campaign='cliente@example.test';
  const result=await leadOrigins(async (sql,params)=>{
    if (sql.includes('integration_report_snapshots')) {
      [capture]=JSON.parse(params[0]);
      return {rows:[]};
    }
    return {rows:[{total:0,attributed:0,groups:[],recent:[]}]};
  },7,{
    traffic:async () => {
      reportReads++;
      return {rows:[{source:'Google',medium:'email',campaign,sessions:31}],leadEvents:2};
    },
  });
  assert.equal(reportReads,1);
  assert.equal(result.analytics.rows[0].campaign,campaign);
  assert.deepEqual(capture.payload.metrics,{leadEvents:2,sampledSessions:31,sampledRows:1});
  assert.equal(JSON.stringify(capture).includes(campaign),false);
});

test('salva dias finais do Search Console e valores normalizados do Ads', async () => {
  const calls = [];
  let captures;
  await dashboardMarketing({period,previous,buckets:[]},{
    configured: provider => provider !== 'google-analytics',
    open: async provider => async body => {
      calls.push(provider);
      if (provider === 'google-search-console') {
        if (body.dataState === 'all') {
          return {
            metadata:{firstIncompleteDate:'2026-10-30'},
            rows:[
              {keys:['2026-10-28'],clicks:2,impressions:10,position:2},
              {keys:['2026-10-29'],clicks:4,impressions:30,position:4},
              {keys:['2026-10-30'],clicks:1,impressions:100,position:1},
            ],
          };
        }
        return {rows:[{keys:['2026-09-28'],clicks:1,impressions:20,position:6}]};
      }
      if (body.query.includes('time_zone')) {
        return {results:[{customer:{timeZone:'America/Sao_Paulo',currencyCode:'BRL'}}]};
      }
      return {results:[{
        segments:{date:'2026-10-10'},metrics:{costMicros:'2500000',clicks:'5',impressions:'50',conversions:'2'},
      }]};
    },
    query: async (_sql,[batch]) => { captures=JSON.parse(batch); },
  });
  assert.equal(calls.filter(provider=>provider==='google-search-console').length,2);
  assert.equal(calls.filter(provider=>provider==='google-ads').length,2);
  const search=captures.filter(row=>row.provider==='google-search-console');
  assert.deepEqual(search.map(row=>row.period_end),['2026-10-29','2026-09-28']);
  assert.deepEqual(search[0].payload.metrics,{clicks:6,impressions:40,ctr:15,position:3.5});
  const ads=captures.find(row=>row.provider==='google-ads');
  assert.equal(ads.payload.currency,'BRL');
  assert.deepEqual(ads.payload.metrics,{cost:2.5,conversions:2,clicks:5,impressions:50,ctr:10,cpc:.5,cpa:1.25});
});

const modulePath=process.env.CRM_TEST_PGLITE_MODULE;
test('atualiza o mesmo intervalo e libera apenas leitura sanitizada para o MCP',{
  skip:!modulePath && 'Defina CRM_TEST_PGLITE_MODULE para usar PostgreSQL isolado.',
},async t=>{
  const {PGlite}=await import(pathToFileURL(modulePath));
  const db=await PGlite.create();
  t.after(()=>db.close());
  const query=db.query.bind(db);
  const migration=await readFile(new URL('../migrations/032_integration_snapshots.sql',import.meta.url),'utf8');
  await db.exec('CREATE SCHEMA crm; CREATE ROLE brain_crm; CREATE ROLE mcp_brain_reader; GRANT USAGE ON SCHEMA crm TO brain_crm');
  await db.exec(migration);
  await db.exec('SET ROLE brain_crm');
  assert.equal(await saveIntegrationSnapshot(query,preview),true);
  assert.equal(await saveIntegrationSnapshot(query,{...preview,report:{...preview.report,sampledEvents:3}}),true);
  for (const metrics of [{sampledEvents:'cliente@example.test'},{sampledEvents:[1]},{contactName:18}]) {
    await assert.rejects(query(`UPDATE crm.integration_report_snapshots SET payload=$1`,
      [JSON.stringify({status:'ok',metrics})]),{code:'23514'});
  }
  await db.exec('RESET ROLE; SET ROLE mcp_brain_reader');
  const {rows}=await query('SELECT provider, report_type, payload FROM crm_insights.integration_reports');
  assert.deepEqual(rows,[{
    provider:'meeventos',report_type:'preview',
    payload:{status:'ok',metrics:{sampledClients:4,sampledEvents:3,sampleLimit:20}},
  }]);
  await assert.rejects(query('SELECT * FROM crm.integration_report_snapshots'),{code:'42501'});
  await assert.rejects(query('DELETE FROM crm_insights.integration_reports'),{code:'42501'});
});
