import assert from 'node:assert/strict';
import test from 'node:test';
import {dashboardInsights, dashboardPeriods, handleDashboard} from '../intelligent-dashboard.mjs';

test('usa o dia anterior em São Paulo, inclusive no fim do mês bissexto', () => {
  const now = new Date('2024-04-01T01:00:00Z');
  const {period, previous, buckets} = dashboardPeriods(1, now);
  assert.deepEqual(period, {start: '2024-02-29', end: '2024-03-30'});
  assert.deepEqual(previous, {start: '2024-01-29', end: '2024-02-28'});
  assert.equal(buckets[0].start, period.start);
  assert.equal(buckets.at(-1).end, period.end);
});

test('divide os períodos de três e seis meses sem lacunas ou dias repetidos', () => {
  const now = new Date('2026-11-30T17:00:00Z');
  for (const months of [3, 6]) {
    const {period, previous, buckets} = dashboardPeriods(months, now);
    assert.equal(buckets.length, months);
    assert.equal(buckets[0].start, period.start);
    assert.equal(buckets.at(-1).end, '2026-11-29');
    assert.equal(Date.parse(period.start) - Date.parse(previous.end), 86400000);
    assert.equal(Date.parse(period.end) - Date.parse(period.start), Date.parse(previous.end) - Date.parse(previous.start));
    for (let i = 1; i < buckets.length; i++) {
      assert.equal(Date.parse(buckets[i].start) - Date.parse(buckets[i - 1].end), 86400000);
    }
  }
});

test('não compara dado ausente e calcula variação do custo por conversão', () => {
  const commercial = {metrics: [
    {id: 'won', value: 11, previous: null},
    {id: 'lost', value: 4, previous: 8},
    {id: 'leads', value: 5, previous: 0}
  ]};
  const marketing = {sources: [{id: 'google-ads', status: 'ok', metrics: [
    {id: 'conversions', value: 20, previous: 10},
    {id: 'cost', value: 100, previous: 100}
  ]}]};
  const insights = dashboardInsights(commercial, marketing);
  assert.equal(insights.length, 3);
  assert.match(insights[0].text, /caíram de 8 para 4/);
  assert.match(insights[1].text, /subiram de 0 para 5/);
  assert.match(insights[2].text, /caiu 50%/);
});

function capture() {
  return {
    writeHead(status, headers) { Object.assign(this, {status, headers}); return this; },
    end(body) { this.body = JSON.parse(body); }
  };
}

test('só aceita 1, 3 ou 6 meses e não chama fontes para entrada inválida', async () => {
  for (const query of ['?months=0', '?months=4', '?months=1&months=6']) {
    const response = capture();
    const unused = () => assert.fail('Uma fonte foi consultada para um filtro inválido');
    assert.equal(await handleDashboard(
      {url: '/api/dashboard' + query, method: 'GET'}, response, {commercial: unused, marketing: unused}
    ), true);
    assert.equal(response.status, 400);
  }
});

test('mantém o comercial visível se o marketing estiver indisponível', async context => {
  context.mock.method(console, 'error', () => {});
  const response = capture();
  const commercial = async ({period, previous}) => {
    assert.ok(previous.end < period.start);
    return {metrics: [{id: 'leads', value: 4, previous: 2}], series: [], sources: []};
  };
  await handleDashboard({url: '/api/dashboard?months=6', method: 'GET'}, response, {
    commercial, marketing: async () => { throw Error('Serviço indisponível'); }
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.equal(response.body.months, 6);
  assert.equal(response.body.commercial.metrics[0].value, 4);
  assert.equal(response.body.marketing.sources.length, 0);
  assert.ok(response.body.marketing.notes.length);
});

test('mostra o funil e os negócios mesmo quando a consulta de tarefas falha', async context => {
  context.mock.method(console, 'error', () => {});
  const response = capture();
  const recentDeal = {id: 11, name: 'Proposta', company: 'Empresa', stage: 'Proposta'};
  const query = async sql => {
    if (sql.includes('crm.commercial_tasks')) throw Error('Tarefas indisponíveis');
    if (sql.includes('crm.deals')) {
      return {rows: [{stage_counts: {'Prospecção': 3, 'Proposta': 2}, recent_deals: [recentDeal]}]};
    }
    return {rows: [{provider: 'kommo'}, {provider: 'meeventos'}]};
  };
  await handleDashboard({url: '/api/dashboard?months=3', method: 'GET'}, response, {
    query,
    commercial: async () => ({metrics: [], sources: [{id: 'kommo', live: true}]}),
    marketing: async () => ({sources: []})
  });
  const {executive} = response.body;
  assert.equal(response.status, 200);
  assert.deepEqual(executive.funnel.steps.map(step => step.count), [3, 0, 2, 0]);
  assert.deepEqual(executive.recentDeals, [recentDeal]);
  assert.equal(executive.recentDealsStatus, 'ok');
  assert.equal(executive.tasksStatus, 'unavailable');
  assert.deepEqual(executive.integrations.map(row => row.status), ['connected', 'connected', 'configured']);
});
