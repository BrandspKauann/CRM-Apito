import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {handleTraffic, trafficDates, combineTraffic, paidReport} from '../paid-traffic.mjs';
import {acquisitions, identify, commercialSql, kommoSql} from '../paid-commercial.mjs';
import {paidAliases, destinationTags} from '../paid-aliases.mjs';
import {paidMeta} from '../paid-meta.mjs';
import {paidGoogle} from '../paid-google.mjs';
import {summarize, series, csvText, format} from '../public/paid-metrics.js';

const modulePath=process.env.CRM_TEST_PGLITE_MODULE;
test('PostgreSQL atribui uma venda apenas uma vez com duas propostas, dois lançamentos e cópia na Kommo',
  {skip:!modulePath&&'Defina CRM_TEST_PGLITE_MODULE para usar PostgreSQL isolado.'},async()=>{
  const {pathToFileURL}=await import('node:url');
  const {PGlite}=await import(pathToFileURL(modulePath));
  const db=await PGlite.create();
  try {
    await db.exec(`
      CREATE SCHEMA crm;
      CREATE SCHEMA brain;
      CREATE SCHEMA kommo_import;
      CREATE FUNCTION brain.phone_key(t text) RETURNS text LANGUAGE sql AS $$ SELECT t $$;
      CREATE TABLE crm.deal_stage_history(deal_id int,occurred_at timestamptz,stage text);
      CREATE TABLE crm.deal_proposals(deal_id int,sent_at timestamptz);
      CREATE TABLE crm.operation_events(id int,deal_id int,proposal_price numeric,status text);
      CREATE TABLE crm.operation_expenses(event_id int,kind text,status text,amount numeric,occurred_on date);
      CREATE TABLE crm.commercial_inbox(id int,source text,status text,phone text,email text,created_at timestamptz,
        attribution jsonb,converted_deal_id int);
      CREATE TABLE crm.deal_archives(deal_id int PRIMARY KEY);
      CREATE TABLE crm.deals(id int,stage text,amount numeric,lead_origin_override text,follow_up_on date);
      CREATE TABLE crm.integration_configs(provider text,base_url text);
      CREATE TABLE kommo_import.sync_state(account_id int,stream text,cursor jsonb);
      CREATE TABLE kommo_import.records(account_id int,kind text,source_id text,payload jsonb,synced_at timestamptz);
      INSERT INTO crm.integration_configs VALUES('kommo','https://example.test/');
      INSERT INTO kommo_import.sync_state VALUES(1,'@source','{"origin":"https://example.test"}');
      INSERT INTO kommo_import.records VALUES (1,'leads','17',
        '{"created_at":1734278400,"status_id":142,"price":3200,"custom_fields_values":[
        {"field_code":"UTM_CAMPAIGN","values":[{"value":"Treinamento-B2B"}]},
        {"field_code":"UTM_SOURCE","values":[{"value":"google"}]},
        {"field_code":"UTM_MEDIUM","values":[{"value":"cpc"}]}]}',now());
      INSERT INTO crm.commercial_inbox VALUES(1,'form','converted',null,null,'2024-12-16 02:00+00','{"kommo_lead_id":"17"}',18);
      INSERT INTO crm.deals VALUES(18,'Ganho',500,null,null);
      INSERT INTO crm.deal_stage_history VALUES(18,'2024-12-15 10:00-03','Ganho');
      INSERT INTO crm.deal_proposals VALUES(18,now()),(18,now());
      INSERT INTO crm.operation_events VALUES(5,18,600,'confirmed');
      INSERT INTO crm.operation_expenses VALUES(5,'revenue','realized',80,'2024-12-15'),(5,'revenue','realized',70,'2024-12-20'),
       (5,'revenue','pending',200,'2024-12-15'),(5,'expense','realized',6000,'2024-12-15');
    `);
    const a=await paidReport(dates({end:'2024-12-15'}),{query:db.query.bind(db),meta:async()=>meta,
      google:async(_,deps)=>{deps.onAdsOpen({});return {ga4:ok(),ads:{...ads,rows:[{...ads.rows[0],date:'2024-12-15'}]}}},
      aliases:async()=>aliases});
    assert.equal(a.sources.crm.status,'ok');
    assert.equal(a.sources.kommo.status,'ok');
    const t=stats(a);
    assert.equal(t.leads,1);
    assert.equal(t.opps,1);
    assert.equal(t.proposals,1);
    assert.equal(t.sales,600);
    assert.equal(t.closedSales,600);
    assert.equal(t.collected,80);
    assert.equal(t.received,150);
    assert.equal(t.roas,6);
    assert.equal(t.cashRoas,1.5);
  }finally{await db.close()}
});

const now=new Date('2026-12-16T13:00:00Z');
const dates=p=>trafficDates(new URLSearchParams(p),now);
const d=dates({});
const range={start:'2026-11-16',end:'2026-12-15'};
const ok=(rows=[])=>({status:'ok',rows});
const ads={...ok([
  {campaignId:'1',date:d.end,campaignName:'Busca A',cost:100,impressions:100,clicks:10,conversions:7,conversionValue:9000},
  {campaignId:'2',date:d.end,campaignName:'Busca B',cost:20,impressions:500,clicks:15,conversions:3},
  {campaignId:'1',date:d.previous.start,campaignName:'Busca A',cost:40,impressions:50,clicks:10}
]),currency:'BRL',account:{id:'88'}};
const tag={utm_source:'google',utm_medium:'cpc',utm_campaign:'treinamento-B2B'};
const lead={ts:10,day:d.start,track:tag,source:'form',status:'new'};
const sale={...lead,stage:'Ganho',deal:5,amount:'600.00',sent:true,won_day:d.start,received:180,collected:40};
const aliases={complete:true,rows:[{id:'1',name:'Busca A',tags:['Treinamento-B2B']}]};
const meta={status:'unconfigured',rows:[]};
const report=opts=>combineTraffic(d,{ads,aliases,crm:ok(),kommo:ok(),ga4:ok(),meta,...opts},now);
const stats=({campaigns,sources,dates})=>summarize(campaigns,sources,dates);

test('ontem é calculado em Brasília mesmo perto da meia-noite e o comparativo tem o mesmo tamanho',()=>{
  const v=trafficDates(new URLSearchParams(),new Date('2026-12-16T01:10:00Z'));
  assert.equal(v.start,'2026-12-14');
  assert.equal(v.trendStart,'2026-12-08');
  assert.deepEqual(dates(range).previous,{start:'2026-10-17',end:'2026-11-15'});
  assert.equal(dates({start:'2026-06-19',end:d.end}).start,'2026-06-19');
  for(const p of [{start:'2026-06-18',end:d.end},{end:'2026-12-17'},{start:'2026-02-30'},{start:d.start,end:d.previous.end}])assert.equal(dates(p),null);
});

test('exige sinais de mídia paga e respeita uma entrada orgânica da qual existe cópia na Kommo',()=>{
  for(const x of [{fbclid:'abc'},{utm_source:'instagram'}, {utm_source:'google',utm_medium:'organic'}, {source:'WhatsApp'}])assert.equal(identify(x),'');
  for(const key of ['gclid','wbraid','gbraid']) assert.equal(identify({click_signals:[key]}),'google');
  assert.equal(identify({utm_source:'ig',utm_medium:'paid_social'}),'meta');
  assert.equal(identify({msclkid:'abc'}),'microsoft');
  assert.equal(identify({paid:true}),'other');
  const a=acquisitions([{...lead,track:{kommo_lead_id:'2',utm_medium:'organic'}},{...lead,track:{kommo_attribution:tag}}],
    [{kid:2,track:tag}]);
  assert.equal(a.leads.length,1);
  assert.equal(a.leads[0].ref.platform,'google');
});

test('deduplica duas origens próximas, ID da Kommo e o mesmo negócio, preservando compras distintas',()=>{
  const a=acquisitions([{...lead,phone_key:'abc',ts:21},{...sale,phone_key:'abc',track:{...tag,kommo_lead_id:'77'}},
    {...sale,phone_key:'abc',ts:19},{...sale,phone_key:'abc',deal:8,ts:27},
    {...lead,phone_key:'abc',ts:200}], [{kid:'77',track:tag,kstatus:'142',price:2000}]);
  assert.equal(a.leads.length,3);
  assert.equal(a.duplicates,2);
  assert.equal(a.leads.filter(x=>x.won).reduce((n,l)=>n+l.price,0),1200);
  assert.equal(a.leads.filter(x=>x.pending).length,1);
});

test('origem por parâmetros de anúncio, inclusive dinâmicos, paginação e colisão de nomes',async()=>{
  const campaign={id:'1',name:'Busca A',urlCustomParameters:[{key:'campanha',value:'treinamento-B2B'}]};
  const ad={finalUrls:['https://site.tld/?utm_campaign={_campanha}&gclid=excluir','https://site.tld/?utm_campaign={campaignid}']};
  const adGroupAd={ad};
  assert.deepEqual(destinationTags({campaign,adGroupAd}),['treinamento-B2B','1']);
  const mapping=await paidAliases(async({query,pageToken})=>query.includes('ad_group_ad')&&!pageToken?
    {nextPageToken:'pg2'}:{results:[{campaign,adGroupAd}]},range);
  assert.equal(mapping.complete,true);
  const a=report({crm:ok([sale]),aliases:mapping});
  assert.equal(stats(a).matched,1);
  const b=report({crm:ok([sale]),aliases:{...mapping,rows:[...mapping.rows,{id:'2',tags:['treinamento-B2B']}]}});
  assert.equal(stats(b).matched,0);
  assert.equal(stats(b).roas,null);
  assert.equal(stats(b).sales,600);
  assert.equal(stats(report({crm:ok([sale]),aliases:{...mapping,complete:false}})).matched,0);
});

test('vendas, conversões, vendas de leads antigos e valores recebidos são independentes',()=>{
  const a=report({crm:ok([sale,{...sale,day:'2026-10-03',amount:350,deal:9,collected:70},
    {...lead,track:{meta_source:'ig'}},{...sale,track:{meta_source:'fb'},amount:1200,deal:7,collected:0}])});
  const t=stats(a);
  assert.equal(t.leads,3);
  assert.equal(t.opps,2);
  assert.equal(t.conversions,10);
  assert.equal(t.won,2);
  assert.equal(t.sales,1800);
  assert.equal(t.closedSales,2150);
  assert.equal(t.collected,110);
  assert.equal(t.cost,120);
  assert.equal(t.roas,5);
  assert.equal(t.cashRoas,1.5);
  assert.equal(t.cpl,120);
  assert.equal(t.cpo,120);
  assert.equal(t.cpc,4.8);
  assert.equal(t.ctr,25/600*100);
  assert.equal(series(a.campaigns,a.sources,d).length,7);
  assert.equal(summarize(a.campaigns,a.sources,d.previous).cost,40);
  assert.equal(summarize(a.campaigns.filter(x=>x.platform==='meta'),a.sources,d,'meta').cost,null);
  assert.equal(stats(report({crm:ok([{...sale,amount:0}])})).roas,null);
  assert.equal(stats(report({crm:ok([{...sale,cancelled:true}])})).won,0);
});

test('GA4 auxilia o vínculo pelo nome manual só para a conta selecionada, sem expor dados de contato',()=>{
  const g={date:d.start,campaignId:'2',customerId:'88',manualCampaignName:'corp',sessions:12,keyEvents:7};
  const row={...lead,phone_key:'PROIBIDO',track:{...tag,gclid:'PROIBIDO',utm_campaign:'corp'}};
  const a=report({ga4:ok([g]),crm:ok([row])});
  assert.equal(stats(a).sessions,12);
  assert.equal(a.campaigns.find(x=>x.id==='2').days[0].leads,1);
  assert.equal(stats(report({ga4:ok([{...g,customerId:'99'}]),crm:ok([row])})).matched,0);
  assert.doesNotMatch(JSON.stringify(a),/PROIBIDO|phone_key|gclid/);
});

test('a Kommo é consultada desde o início da comparação, sem deslocar a data do caixa',async()=>{
  const calls=[];
  const a=await paidReport(dates(range),{query:async(sql,params)=>{
    calls.push([sql,params]);
    return {rows:sql===kommoSql?[{kid:'8',day:'2026-10-18',track:tag,kstatus:'142',price:500,closed:range.end}]:[]};
  },google:async(_,deps)=>{deps.onAdsOpen({});return {ads,ga4:ok()}},meta:async()=>meta,aliases:async()=>aliases});
  assert.deepEqual(calls.find(x=>x[0]===kommoSql)[1],['2026-10-17',range.end]);
  assert.deepEqual(calls.find(x=>x[0]===commercialSql)[1],[range.start,range.end]);
  assert.equal(stats(a).closedSales,500);
  assert.equal(stats(a).sales,0);
  assert.equal(summarize(a.campaigns,a.sources,a.dates.previous).won,1);
});

test('relatórios indisponíveis, incompletos ou em outra moeda não se tornam zero reais',()=>{
  const off={status:'error',rows:[]};
  const r=report({ads:off,crm:off,kommo:off,ga4:off});
  for(const field of ['sales','cost','roas','cpa','closed','opps','received','collected','sessions'])assert.equal(stats(r)[field],null);
  assert.equal(stats(report({ads:{...ads,currency:'USD'}})).cost,null);
  assert.equal(stats(report({ads:{...ads,status:'partial'}})).cost,null);
  assert.equal(stats(report({crm:ok([sale]),kommo:off})).cpl,null);
  assert.equal(format(null,'cost'),'—');
});

test('Meta opcional consulta somente leitura, pagina pelo cursor e liga o anúncio da Kommo à campanha',async()=>{
  assert.equal((await paidMeta(range,{env:{}})).status,'unconfigured');
  const env={CRM_META_AD_ACCOUNT_ID:'act_1234',CRM_META_ADS_TOKEN:'teste'};
  const pages=[];
  const result=await paidMeta(range,{env,fetcher:async(url,init)=>{
    const u=new URL(url);
    assert.equal(u.origin,'https://graph.facebook.com');
    assert.equal(init.headers.Authorization,'Bearer teste');
    assert.ok(!url.includes('teste'));
    pages.push(url);
    return {ok:true,json:async()=>!u.pathname.endsWith('/insights')?{currency:'BRL',timezone_name:'America/Sao_Paulo'}:{
      data:[{campaign_id:'123',ad_id:'42',campaign_name:'Show',date_start:d.end,spend:'25',impressions:'100',clicks:2}],
      paging:pages.length===2?{next:'https://nao-usar.example',cursors:{after:'pag2'}}:null
    }};
  }});
  assert.equal(pages.length,3);
  assert.ok(pages[2].includes('after=pag2'));
  const a=report({meta:result,kommo:ok([{kid:'8',track:{meta_ad_id:'42'},kstatus:'142',price:250,day:d.end}])});
  assert.equal(stats(a).cost,170);
  assert.equal(stats(a).matched,1);
  assert.equal(stats(a).cpa,null);
  assert.equal(a.campaigns.find(c=>c.platform==='meta').id,'123');
});

test('intervalos do GA4 são contíguos e uma falha identifica a cobertura incompleta',async()=>{
  const ranges=[];
  const r=await paidGoogle({start:'2026-06-19',end:'2026-12-15'},{
    configured:p=>p==='google-analytics',
    open:async()=>async body=>{
      ranges.push(body.dateRanges[0]);
      if(ranges.length===2)throw Error();
      return {rowCount:0,rows:[]};
    }
  });
  assert.deepEqual(ranges,[{startDate:'2026-06-19',endDate:'2026-09-16'},{startDate:'2026-09-17',endDate:'2026-12-15'}]);
  assert.equal(r.ga4.status,'partial');
});

test('endpoints autenticados de leitura rejeitam datas, métodos e IDs inválidos, e juntam chamadas simultâneas',async()=>{
  const server=readFileSync(new URL('../server.mjs',import.meta.url),'utf8');
  assert.ok(server.indexOf('!await requireAuth(req, res)')>0&&server.indexOf('await handleTraffic(')>server.indexOf('!await requireAuth(req, res)'));
  let count=0;
  async function call(path,method='GET'){
    let result;
    await handleTraffic({url:'/api/paid-traffic'+path,method},{},{now,json:(_,status,value)=>{result={status,value}},
      report:async()=>{count++;return report()},detail:async({campaignId})=>({campaignId})});
    return result;
  }
  assert.equal((await call('','POST')).status,405);
  for(const query of ['?end=2026-12-30','?start=2026-02-30','?start=a&start=b','/detail?id=7+OR+0','/detail?id=9999999999999999999','?id=1'])assert.equal((await call(query)).status,400);
  assert.equal((await call('/detail?id=7')).value.campaignId,'7');
  await Promise.all([call(''),call(''),call('?refresh=1')]);
  assert.equal(count,1);
});

test('CSV protege fórmulas e conserva vírgulas decimais e aspas',()=>{
  const csv=csvText(['Nome','Valor'],[[' =1+1',5.2],['A "B"',null]]);
  assert.ok(csv.includes('"\' =1+1";"5,2"'));
  assert.ok(csv.includes('"A ""B""";""'));
});
