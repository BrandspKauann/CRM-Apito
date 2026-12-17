import test from 'node:test';
import assert from 'node:assert/strict';
import {leadOriginPeriod, leadOrigins, originForAttribution, websiteAttribution} from '../lead-origins.mjs';

test('guarda UTMs e sinais reconhecidos sem dados de clique ou revisão enviados pelo visitante', () => {
  assert.deepEqual(websiteAttribution({
    utm_source:' search ',
    utm_medium:'google-ads',
    utm_campaign:'Treinamento',
    utm_content:'controle\u0000',
    referrer_host:' WWW.GOOGLE.COM. ',
    click_signals:['gclid','gclid','fbclid','id-privado'],
    gclid:'id-privado',
    evidence_source:'wordpress_n8n',
    reviewed:true,
  }), {
    utm_source:'search',utm_medium:'google-ads',utm_campaign:'Treinamento',
    referrer_host:'www.google.com',click_signals:['gclid','fbclid'],
  });
  assert.deepEqual(websiteAttribution({referrer_host:'https://www.google.com/?q=consulta'}),{});
  assert.deepEqual(websiteAttribution({referrer_host:'contato.apitodemestre.com.br'}),{});
});

test('classifica origem por marcação e distingue referência de busca paga ou provável', () => {
  assert.deepEqual(originForAttribution({
    utm_source:'search',utm_medium:'google-ads',utm_campaign:'B2B',referrer_host:'www.google.com',
  }), {source:'Google Ads',medium:'google-ads',campaign:'B2B',confidence:'identified'});
  assert.equal(originForAttribution({utm_source:'chatgpt.com',click_signals:['gclid']}).source,'ChatGPT');
  assert.equal(originForAttribution({click_signals:['wbraid'],referrer_host:'www.google.com'}).source,'Google Ads');
  assert.equal(originForAttribution({click_signals:['fbclid']}).medium,'Referência');
  assert.deepEqual(originForAttribution({referrer_host:'www.google.com'}),{
    source:'Google orgânico',medium:'Busca orgânica',campaign:null,confidence:'probable',
  });
  assert.equal(originForAttribution({referrer_host:'mail.google.com'}).source,'mail.google.com');
  assert.deepEqual(originForAttribution({referrer_host:'teams.public.onecdn.static.microsoft'}),{
    source:'Microsoft Teams',medium:'Referência',campaign:null,confidence:'probable',
  });
  for (const attributes of [null,{}, {reviewed:true,evidence_source:'wordpress_n8n'}]) {
    assert.deepEqual(originForAttribution(attributes),{
      source:'Origem desconhecida',medium:null,campaign:null,confidence:'unknown',
    });
  }
});

test('agrupa referências equivalentes e mantém as UTMs e os totais originais da API', async () => {
  const recovered = {referrer_host:'www.google.com',evidence_source:'wordpress_n8n'};
  const marked = {utm_source:'search',utm_medium:'google-ads'};
  const result = await leadOrigins(async () => ({rows:[{
    total:6,attributed:1,
    groups:[
      {attribution:marked,total:1},{attribution:recovered,total:3},
      {attribution:{referrer_host:'www.google.com.br'},total:1},{attribution:{reviewed:true},total:1},
    ],
    recent:[{id:9,attribution:recovered},{id:10,attribution:marked}],
  }]}), 7, {traffic:async () => { throw Error('Analytics indisponível'); }});

  assert.deepEqual(result.summary,{identified:1,probable:4,unknown:1});
  assert.equal(result.total,6);
  assert.equal(result.attributed,1);
  assert.equal(result.origins[0].total,4);
  assert.equal(result.origins[0].source,'Google orgânico');
  assert.deepEqual(result.recent[0].attribution,recovered);
  assert.equal(result.recent[0].origin.confidence,'probable');
  assert.equal(result.recent[1].origin.confidence,'identified');
  assert.equal(result.analytics.available,false);
});

test('períodos de entrada respeitam Brasília, semana e meses completos', () => {
  const now = new Date('2025-01-06T02:59:00Z');
  for (const [filter,start,end] of [
    ['today','2025-01-05','2025-01-05'],['yesterday','2025-01-04','2025-01-04'],
    ['week','2024-12-30','2025-01-05'],['month','2025-01-01','2025-01-05'],
    ['lastMonth','2024-12-01','2024-12-31'],['last3Months','2024-10-01','2024-12-31'],
    ['last6Months','2024-07-01','2024-12-31'],['lastYear','2024-01-01','2024-12-31'],
    [7,'2024-12-30','2025-01-05']
  ]) assert.deepEqual(leadOriginPeriod(filter,now),{start,end});
  assert.equal(leadOriginPeriod('lastMonth',new Date('2024-03-01T12:00Z')).end,'2024-02-29');
});
