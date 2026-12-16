import test from 'node:test';
import assert from 'node:assert/strict';
import { paidGoogle, paidGoogleDetail } from '../paid-google.mjs';

const period = {start: '2026-03-01', end: '2026-03-02'};
const campaignId = '9007199254740993';
const detail = {...period, campaignId};
const customer = {id: '1234567890', descriptiveName: 'Conta de teste', currencyCode: 'BRL', timeZone: 'America/Sao_Paulo'};
const metrics = {
  impressions: '100', clicks: '5', interactions: '7', costMicros: '12500000',
  conversions: 2.5, conversionsValue: 37.5, allConversions: 4.25, allConversionsValue: 70,
};
const campaign = {
  id: campaignId, name: 'Eventos', advertisingChannelType: 'SEARCH', advertisingChannelSubType: 'STANDARD',
  biddingStrategyType: 'MAXIMIZE_CONVERSIONS', status: 'PAUSED',
};
const day = {segments: {date: period.start}, campaign, metrics};

function mock({ads, ga4, onAdsOpen} = {}) {
  const providers = {'google-ads': ads, 'google-analytics': ga4};
  const calls = [];
  return {
    calls, onAdsOpen,
    configured: id => Boolean(providers[id]),
    open: async id => {
      calls.push(id);
      return providers[id];
    },
  };
}

function withAccount(read) {
  return body => body.query.includes('FROM customer') ? {results: [{customer}]} : read(body);
}

function gaRow(day, id, manual) {
  return {
    dimensionValues: [day, id, 'Eventos', 'google', 'cpc', 'Paid Search', manual, customer.id].map(value => ({value})),
    metricValues: ['7', '4', '1.5'].map(value => ({value})),
  };
}

test('coleta a conta e os dias do Ads sem abrir os recortes de campanha', async () => {
  const calls = [], opened = [];
  const ads = withAccount(body => {
    calls.push(body);
    if (body.pageToken) return {results: [{...day, segments: {date: period.end}, metrics: {impressions: '0'}}]};
    return {nextPageToken: 'pagina-2', results: [{
      ...day, campaignBudget: {id: '12', amountMicros: '35050000', period: 'DAILY', explicitlyShared: true},
      metrics: {...metrics, searchImpressionShare: 0.0999, searchBudgetLostImpressionShare: 0, searchRankLostImpressionShare: 0.9001},
    }]};
  });
  const deps = mock({ads, onAdsOpen: post => opened.push(post)});
  const result = await paidGoogle(period, deps);
  assert.deepEqual(deps.calls, ['google-ads']);
  assert.deepEqual(opened, [ads]);
  assert.equal(result.ga4.status, 'unconfigured');
  assert.equal(result.ads.status, 'ok');
  assert.deepEqual(result.ads.account, {id: customer.id, name: 'Conta de teste', currency: 'BRL', timeZone: customer.timeZone});
  assert.equal(result.ads.currency, 'BRL');
  assert.equal(result.ads.timeZone, customer.timeZone);
  assert.equal(calls.length, 2);
  assert.match(calls[0].query, /^SELECT segments\.date, campaign\.id,/);
  assert.match(calls[0].query, /FROM campaign WHERE segments\.date BETWEEN '2026-03-01' AND '2026-03-02'/);
  assert.match(calls[0].query, /metrics\.search_impression_share/);
  assert.deepEqual(Object.keys(calls[0]), ['query']);
  assert.deepEqual(calls[1], {query: calls[0].query, pageToken: 'pagina-2'});
  assert.equal(result.ads.rows.length, 2);
  assert.deepEqual(result.ads.rows[0], {
    date: period.start, campaignId, campaignName: 'Eventos', channel: 'SEARCH', subchannel: 'STANDARD', status: 'PAUSED',
    biddingStrategy: 'MAXIMIZE_CONVERSIONS', budgetId: '12', budget: 35.05, budgetShared: true, budgetPeriod: 'DAILY', totalBudget: null,
    clicks: 5, interactions: 7, impressions: 100, cost: 12.5, conversions: 2.5, conversionValue: 37.5,
    allConversions: 4.25, allConversionValue: 70, ctr: 5, cpc: 2.5, cpa: 5, roas: 3,
    searchImpressionShare: 9.99, searchBudgetLostImpressionShare: 0, searchRankLostImpressionShare: 90.01,
  });
  const last = result.ads.rows[1];
  assert.equal(last.date, period.end);
  for (const field of ['budget', 'searchImpressionShare', 'ctr', 'cpc', 'cpa', 'roas']) assert.equal(last[field], null);
});

test('pagina o GA4 com filtro de mídia paga e distingue a campanha manual do ID de Ads', async () => {
  const calls = [];
  const ga4 = async body => {
    calls.push(body);
    if (body.offset === '0') return {
      rows: [gaRow('20260301', campaignId, 'b2b-marco')], rowCount: 2,
      metadata: {currencyCode: 'BRL', timeZone: customer.timeZone},
    };
    return {rows: [gaRow('20260302', '(not set)', '(not set)')], rowCount: 2};
  };
  const {ga4: report} = await paidGoogle(period, mock({ga4}));
  assert.equal(report.status, 'ok');
  assert.equal(report.currency, 'BRL');
  assert.equal(report.timeZone, customer.timeZone);
  assert.deepEqual(calls.map(row => row.offset), ['0', '1']);
  assert.deepEqual(calls[0].dateRanges, [{startDate: period.start, endDate: period.end}]);
  assert.deepEqual(calls[0].dimensions.map(row => row.name), [
    'date', 'sessionGoogleAdsCampaignId', 'sessionCampaignName', 'sessionSource', 'sessionMedium',
    'sessionDefaultChannelGroup', 'sessionManualCampaignName', 'sessionGoogleAdsCustomerId',
  ]);
  assert.deepEqual(calls[0].metrics.map(row => row.name), ['sessions', 'totalUsers', 'keyEvents']);
  const filters = calls[0].dimensionFilter.orGroup.expressions.map(item => item.filter);
  const channels = filters.find(row => row.fieldName === 'sessionDefaultChannelGroup').inListFilter.values;
  assert.ok(channels.includes('Paid Search'));
  assert.ok(channels.includes('Cross-network'));
  assert.ok(!channels.some(channel => channel.includes('Organic')));
  assert.ok(filters.find(row => row.fieldName === 'sessionMedium').inListFilter.values.includes('google-ads'));
  assert.ok(filters.some(row => row.fieldName === 'sessionGoogleAdsCampaignId'));
  assert.deepEqual(report.rows[0], {
    date: period.start, campaignId, customerId: customer.id, campaignName: 'Eventos', manualCampaignName: 'b2b-marco',
    source: 'google', medium: 'cpc', channel: 'Paid Search', sessions: 7, users: 4, keyEvents: 1.5,
  });
  assert.equal(report.rows[1].campaignId, '');
  assert.equal(report.rows[1].manualCampaignName, '');
});

test('aceita Cross-network sem ID e mídia manual paga, preservando canais orgânicos mesmo com dados contraditórios', async () => {
  function session(channel, medium, id = '(not set)') {
    const row = gaRow('20260301', id, 'eventos');
    row.dimensionValues[4].value = medium;
    row.dimensionValues[5].value = channel;
    return row;
  }
  const rows = [
    session('Cross-network', '(not set)'),
    session('Unassigned', 'google-ads'),
    session('Organic Search', 'organic'),
    session('Organic Social', 'cpc'),
    session('Unassigned', 'organic', campaignId),
    session('Referral', 'referral'),
  ];
  const {ga4} = await paidGoogle(period, mock({ga4: () => ({rows})}));
  assert.deepEqual(ga4.rows.map(row => row.channel), ['Cross-network', 'Unassigned']);
  const organic = await paidGoogle(period, mock({ga4: () => ({rows: rows.slice(2)})}));
  assert.equal(organic.ga4.status, 'empty');
  assert.deepEqual(organic.ga4.rows, []);
});

test('distingue relatório vazio, falha do provedor e dados parciais sem expor erros externos', async () => {
  const unavailable = async () => { throw Error('informação privada'); };
  const first = await paidGoogle(period, mock({ads: unavailable, ga4: () => ({rowCount: 0})}));
  assert.equal(first.ads.status, 'error');
  assert.equal(first.ads.account, null);
  assert.equal(first.ga4.status, 'empty');
  const second = await paidGoogle(period, mock({
    ads: withAccount(({pageToken}) => pageToken ? unavailable() : {results: [day], nextPageToken: 'p2'}),
    ga4: () => ({rows: [gaRow('20260301', campaignId, 'b2b')], metadata: {subjectToThresholding: true, dataLossFromOtherRow: true}}),
  }));
  assert.equal(second.ads.status, 'partial');
  assert.equal(second.ads.rows.length, 1);
  assert.equal(second.ga4.status, 'partial');
  assert.match(second.ga4.note, /privacidade/);
  assert.match(second.ga4.note, /omitiu/);
  assert.doesNotMatch(JSON.stringify([first, second]), /informação privada/);
});

test('limita chamadas quando a API repete cursores ou promete mais linhas sem encerrar', async () => {
  let adsCalls = 0, gaCalls = 0;
  const result = await paidGoogle(period, mock({
    ads: withAccount(() => {
      adsCalls++;
      return {results: [day], nextPageToken: 'repetido'};
    }),
    ga4: () => {
      gaCalls++;
      return {rows: [gaRow('20260301', campaignId, 'b2b')], rowCount: 1000000};
    },
  }));
  assert.equal(adsCalls, 2);
  assert.equal(gaCalls, 5);
  assert.equal(result.ads.status, 'partial');
  assert.equal(result.ads.rows.length, 1);
  assert.equal(result.ga4.status, 'partial');
});

test('valida o calendário, a ordem das datas e o ID numérico antes de abrir qualquer conexão', async () => {
  const deps = mock({ads: () => ({}), ga4: () => ({})});
  for (const start of ['2026-02-29', '2026-3-1', "2026-03-01' OR 1=1", '2026-03-03']) {
    await assert.rejects(paidGoogle({...period, start}, deps), {status: 400});
    await assert.rejects(paidGoogleDetail({...detail, start}, deps), {status: 400});
  }
  for (const id of ['', 0, 1.5, '12 OR 3', '9223372036854775808', Number(campaignId), ['13']]) {
    await assert.rejects(paidGoogleDetail({...detail, campaignId: id}, deps), {status: 400});
  }
  assert.deepEqual(deps.calls, []);
});

test('carrega sete recortes por ID, pagina as palavras-chave e isola falhas e ações de conversão', async () => {
  const calls = [];
  const ads = async body => {
    calls.push(body);
    const {query, pageToken} = body;
    if (query.includes('segments.device')) return {results: [{segments: {device: 'MOBILE'}, campaign, metrics}]};
    if (query.includes('segments.ad_network_type')) throw Error('indisponível');
    if (query.includes('segments.hour')) return {results: [{segments: {hour:0, dayOfWeek:'TUESDAY'}, metrics}]};
    if (query.includes('FROM ad_group ')) return {results: [{adGroup:{name:'Grupo A'}, metrics}]};
    if (query.includes('segments.conversion_action_name')) {
      return {results: [{segments: {conversionActionName: 'Contato', conversionActionCategory: 'CONTACT'}, metrics}]};
    }
    if (query.includes('FROM keyword_view')) return {
      results: [{
        adGroup: {name: 'B2B'}, adGroupCriterion: {keyword: {text: pageToken ? 'show' : 'evento', matchType: 'EXACT'}}, metrics,
      }],
      nextPageToken: pageToken ? '' : 'p2',
    };
    return {results: [{
      searchTermView: {searchTerm: 'evento empresa'}, adGroup: {name: 'B2B'},
      segments: {searchTermMatchType: 'BROAD'}, metrics,
    }]};
  };
  const deps = mock({ads, ga4: () => ({})});
  const result = await paidGoogleDetail(detail, deps);
  assert.deepEqual(deps.calls, ['google-ads']);
  assert.equal(result.campaignId, campaignId);
  assert.equal(calls.length, 8);
  for (const {query} of calls) {
    assert.match(query, /^SELECT /);
    assert.ok(query.includes("WHERE campaign.id = " + campaignId + " AND segments.date BETWEEN '2026-03-01' AND '2026-03-02'"));
    assert.match(query, /LIMIT 2501$/);
    if (query.includes('FROM keyword_view') || query.includes('FROM search_term_view')) {
      assert.match(query, /ORDER BY metrics\.cost_micros DESC, metrics\.clicks DESC LIMIT 2501$/);
    }
  }
  assert.doesNotMatch(calls.find(({query}) => query.includes('segments.conversion_action_name')).query, /metrics\.(cost_micros|clicks|impressions)/);
  assert.equal(result.devices.rows[0].label, 'MOBILE');
  assert.equal(result.devices.rows[0].cost, 12.5);
  assert.equal(result.hours.rows[0].hour, 0);
  assert.equal(result.groups.rows[0].label, 'Grupo A');
  assert.equal(result.networks.status, 'error');
  assert.deepEqual(result.actions.rows[0], {
    label: 'Contato', category: 'CONTACT', conversions: 2.5, conversionValue: 37.5, allConversions: 4.25, allConversionValue: 70,
  });
  assert.deepEqual(result.keywords.rows.map(row => row.label), ['evento', 'show']);
  assert.equal(result.keywords.rows[1].matchType, 'EXACT');
  assert.equal(result.terms.rows[0].label, 'evento empresa');
  assert.equal(result.terms.rows[0].adGroup, 'B2B');
  assert.equal(result.terms.rows[0].matchType, 'BROAD');
});

test('consulta os termos de Performance Max no nível da campanha e sinaliza o corte por volume', async () => {
  let termsQuery;
  const ads = ({query}) => {
    if (query.includes('segments.device')) return {results: [{
      segments: {device: 'DESKTOP'}, campaign: {advertisingChannelType: 'PERFORMANCE_MAX'}, metrics,
    }]};
    if (query.includes('FROM campaign_search_term_view')) {
      termsQuery = query;
      return {results: Array.from({length: 2501}, (_, n) => ({campaignSearchTermView: {searchTerm: 'Termo ' + n}, metrics}))};
    }
    return {};
  };
  const result = await paidGoogleDetail(detail, mock({ads}));
  assert.match(termsQuery, /ORDER BY metrics\.cost_micros DESC, metrics\.clicks DESC LIMIT 2501$/);
  assert.equal(result.terms.rows.length, 2500);
  assert.equal(result.terms.rows[0].label, 'Termo 0');
  assert.equal(result.terms.status, 'partial');
  assert.match(result.terms.note, /limite/);
  assert.equal(result.networks.status, 'empty');
});

test('mantém o formato dos recortes quando não há acesso ao Google Ads', async () => {
  const disabled = await paidGoogleDetail(detail, mock());
  const failed = await paidGoogleDetail(detail, {
    configured: () => true, open: async () => { throw Error('erro interno'); },
  });
  for (const group of ['devices', 'networks', 'actions', 'keywords', 'terms','groups','hours']) {
    assert.equal(disabled[group].status, 'unconfigured');
    assert.equal(failed[group].status, 'error');
    assert.deepEqual(failed[group].rows, []);
    assert.doesNotMatch(failed[group].note, /erro interno/);
  }
});
