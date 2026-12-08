import { googleConfigured, openGoogleReporting } from './google-integrations.mjs';
import { query as databaseQuery } from './db.mjs';
import { saveIntegrationSnapshots } from './integration-snapshots.mjs';

const dayMs = 86400000;
const analyticsMetrics = [
  { id: 'sessions', label: 'Sessões', format: 'number', field: 'sessions' },
  { id: 'users', label: 'Usuários', format: 'number', field: 'totalUsers' },
  { id: 'views', label: 'Visualizações', format: 'number', field: 'screenPageViews' },
  { id: 'keyEvents', label: 'Eventos principais', format: 'number', field: 'keyEvents' },
];
const searchMetrics = [
  { id: 'clicks', label: 'Cliques', format: 'number' },
  { id: 'impressions', label: 'Impressões', format: 'number' },
  { id: 'ctr', label: 'Taxa de cliques', format: 'percent' },
  { id: 'position', label: 'Posição média', format: 'decimal' },
];
const adsMetrics = [
  { id: 'cost', label: 'Investimento', format: 'currency' },
  { id: 'conversions', label: 'Conversões', format: 'decimal' },
  { id: 'clicks', label: 'Cliques', format: 'number' },
  { id: 'impressions', label: 'Impressões', format: 'number' },
  { id: 'ctr', label: 'Taxa de cliques', format: 'percent' },
  { id: 'cpc', label: 'Custo por clique', format: 'currency' },
  { id: 'cpa', label: 'Custo por conversão', format: 'currency' },
];

function timestamp(date) {
  return Date.parse(date + 'T00:00:00Z');
}

function dateIsValid(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(timestamp(date)) &&
    new Date(timestamp(date)).toISOString().slice(0, 10) === date;
}

function addDays(date, count) {
  return new Date(timestamp(date) + count * dayMs).toISOString().slice(0, 10);
}

function capWindow(period, previous, cutoff) {
  if (period.end <= cutoff) return { period, previous };
  const daysOmitted = Math.round((timestamp(period.end) - timestamp(cutoff)) / dayMs);
  return {
    period: { start: period.start, end: cutoff },
    previous: { start: previous.start, end: addDays(previous.end, -daysOmitted) },
    truncated: true,
  };
}

function limitWindow(period, previous, timeZone) {
  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
  return capWindow(period, previous, addDays(today, -1));
}

function numeric(value) {
  if (value === undefined || value === null || value === '') return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

function sum(rows, key) {
  const values = rows.map(row => numeric(row[key])).filter(value => value !== null);
  return values.length ? values.reduce((total, value) => total + value, 0) : null;
}

function divide(top, bottom) {
  return top !== null && bottom > 0 ? top / bottom : null;
}

function metricList(specs, current, previous) {
  return specs.map(({id, label, format}) => ({
    id, label, format, value: current[id] ?? null, previous: previous[id] ?? null,
  }));
}

function seriesFor(rows, buckets, period, summarize) {
  return buckets.map(bucket => ({
    label: bucket.label,
    metrics: summarize(rows.filter(row => row.date >= bucket.start && row.date <= bucket.end &&
      row.date >= period.start && row.date <= period.end)),
  }));
}

function requestRange({start, end}) {
  return { startDate: start, endDate: end };
}

function dataResult(window, specs, current, previous, series, note) {
  return {
    status: Object.values(current).some(value => value !== null) ? 'ok' : 'empty',
    period: window.period,
    previousPeriod: window.previous,
    metrics: metricList(specs, current, previous),
    series,
    note,
  };
}

async function analytics(post, {period, previous, buckets}) {
  const metricFields = analyticsMetrics.map(({field}) => ({name: field}));
  const seriesSpecs = analyticsMetrics.filter(({id}) => id !== 'users');
  const query = window => post({
    requests: [
      { dateRanges: [requestRange(window.period)], metrics: metricFields },
      { dateRanges: [requestRange(window.previous)], metrics: metricFields },
      {
        dateRanges: [requestRange(window.period)], dimensions: [{name: 'date'}],
        metrics: seriesSpecs.map(({field}) => ({name: field})), limit: '400',
      },
    ],
  }, 'batchRunReports');

  let window = { period, previous };
  let report = await query(window);
  const timeZone = report.reports?.[0]?.metadata?.timeZone;
  if (timeZone) {
    window = limitWindow(period, previous, timeZone);
    if (window.truncated) report = await query(window);
  }
  if (report.reports?.length !== 3) throw Error('Resposta do Analytics inválida.');
  const [current, prior, daily] = report.reports;
  const analyticsValues = (row, specs) => Object.fromEntries(specs.map(({id}, index) => [
    id, numeric(row?.metricValues?.[index]?.value),
  ]));
  const days = (daily.rows ?? []).map(row => {
    const raw = row.dimensionValues?.[0]?.value ?? '';
    const date = raw.slice(0, 4) + '-' + raw.slice(4, 6) + '-' + raw.slice(6);
    return { date, ...analyticsValues(row, seriesSpecs) };
  });
  const series = seriesFor(days, buckets, window.period, rows => Object.fromEntries(
    seriesSpecs.map(({id}) => [id, sum(rows, id)])
  ));
  const notes = [];
  if (!current.rows?.length) notes.push('O Analytics não retornou registros para este período.');
  if (window.truncated) notes.push('O último dia ainda está em andamento no fuso da propriedade. A comparação foi ajustada.');
  if (report.reports.some(item => item.metadata?.subjectToThresholding || item.metadata?.samplingMetadatas?.length)) {
    notes.push('O Google sinalizou amostragem ou limites de privacidade neste relatório.');
  }
  if (report.reports.some(item => item.metadata?.dataTruncationReasons?.length)) {
    notes.push('O Analytics indicou que parte das datas solicitadas tem dados indisponíveis.');
  }
  return dataResult(window, analyticsMetrics, analyticsValues(current.rows?.[0], analyticsMetrics),
    analyticsValues(prior.rows?.[0], analyticsMetrics), series, notes.join(' '));
}

function summarizeSearch(rows) {
  const clicks = sum(rows, 'clicks');
  const impressions = sum(rows, 'impressions');
  const weightedRows = rows.filter(row => row.position !== null && row.impressions > 0);
  return {
    clicks,
    impressions,
    ctr: divide(clicks === null ? null : clicks * 100, impressions),
    position: divide(sum(weightedRows.map(row => ({weighted: row.position * row.impressions})), 'weighted'),
      sum(weightedRows, 'impressions')),
  };
}

async function searchConsole(post, {period, previous, buckets}) {
  const local = limitWindow(period, previous, 'America/Los_Angeles');
  const query = (range, dataState) => post({ ...requestRange(range), dimensions: ['date'], rowLimit: 400, dataState });
  const [nowReport, priorReport] = await Promise.all([query(local.period, 'all'), query(previous, 'final')]);
  const incomplete = nowReport.metadata?.firstIncompleteDate ?? nowReport.metadata?.first_incomplete_date;
  const lastFinalDay = dateIsValid(incomplete) ? addDays(incomplete, -1) : local.period.end;
  const cutoff = lastFinalDay < local.period.end ? lastFinalDay : local.period.end;
  const window = capWindow(period, previous, cutoff);
  const completedRows = (report, range) => (report.rows ?? []).filter(row => {
    const date = row.keys?.[0];
    return date >= range.start && date <= range.end;
  }).map(row => ({
      date: row.keys?.[0],
      clicks: numeric(row.clicks),
      impressions: numeric(row.impressions),
      position: numeric(row.position),
  }));
  const current = completedRows(nowReport, window.period);
  const prior = completedRows(priorReport, window.previous);
  const series = seriesFor(current, buckets, window.period, summarizeSearch);
  let note = window.truncated ? 'A comparação exclui o mesmo número de dias em cada período enquanto os dados recentes são processados.' : '';
  if (!current.length) note = [note, 'O Search Console não retornou registros para este período.'].filter(Boolean).join(' ');
  return dataResult(window, searchMetrics, summarizeSearch(current), summarizeSearch(prior), series, note);
}

function summarizeAds(rows) {
  const costMicros = sum(rows, 'costMicros');
  const cost = costMicros === null ? null : costMicros / 1e6;
  const conversions = sum(rows, 'conversions');
  const clicks = sum(rows, 'clicks');
  const impressions = sum(rows, 'impressions');
  return {
    cost, conversions, clicks, impressions,
    ctr: divide(clicks === null ? null : clicks * 100, impressions),
    cpc: divide(cost, clicks),
    cpa: divide(cost, conversions),
  };
}

async function ads(post, {period, previous, buckets}) {
  const account = await post({query: 'SELECT customer.time_zone, customer.currency_code FROM customer LIMIT 1'});
  const customer = account.results?.[0]?.customer;
  if (!customer?.timeZone || !/^[A-Z]{3}$/.test(customer.currencyCode)) throw Error('Dados da conta Google Ads inválidos.');
  const window = limitWindow(period, previous, customer.timeZone);
  const report = await post({query: 'SELECT segments.date, metrics.impressions, metrics.clicks, metrics.cost_micros, ' +
    "metrics.conversions FROM customer WHERE segments.date BETWEEN '" + window.previous.start + "' AND '" +
    window.period.end + "' ORDER BY segments.date"});
  if (report.nextPageToken) throw Error('O relatório Google Ads não retornou todos os dias.');
  const days = (report.results ?? []).map(({segments, metrics}) => ({
    date: segments?.date, impressions: numeric(metrics?.impressions) ?? 0,
    clicks: numeric(metrics?.clicks) ?? 0, costMicros: numeric(metrics?.costMicros) ?? 0,
    conversions: numeric(metrics?.conversions) ?? 0,
  }));
  const inRange = range => days.filter(row => row.date >= range.start && row.date <= range.end);
  const current = inRange(window.period);
  const series = seriesFor(current, buckets, window.period, summarizeAds);
  const notes = [];
  if (!current.length) notes.push('O Google Ads não retornou registros para este período.');
  if (window.truncated) notes.push('O último dia ainda está em andamento no fuso da conta. A comparação foi ajustada.');
  if (current.length) notes.push('As conversões seguem a atribuição do Google Ads.');
  return {
    ...dataResult(window, adsMetrics, summarizeAds(current), summarizeAds(inRange(window.previous)), series, notes.join(' ')),
    currency: customer.currencyCode,
  };
}

function marketingSnapshots(source) {
  if (!['ok', 'empty'].includes(source.status)) return [];
  return [
    {period: source.period, field: 'value'},
    {period: source.previousPeriod, field: 'previous'},
  ].map(({period, field}) => ({
    provider: source.id, type: 'marketing', period,
    report: {
      ...Object.fromEntries(source.metrics.map(metric => [metric.id, metric[field]])),
      currency: source.currency,
    },
  }));
}

export async function dashboardMarketing({ period, previous, buckets }, {
  query = databaseQuery, configured = googleConfigured, open = openGoogleReporting,
} = {}) {
  for (const range of [period, previous, ...buckets]) {
    if (!dateIsValid(range.start) || !dateIsValid(range.end) || range.start > range.end) throw Error('Período de marketing inválido.');
  }
  const providers = [
    ['google-analytics', 'Google Analytics (GA4)', analytics],
    ['google-search-console', 'Google Search Console', searchConsole],
    ['google-ads', 'Google Ads', ads],
  ];
  const sources = await Promise.all(providers.map(async ([id, label, load]) => {
    const source = { id, label };
    if (!configured(id)) {
      return { ...source, status: 'unconfigured', metrics: [], note: 'Configure esta fonte na aba Integrações.' };
    }
    try {
      return { ...source, ...await load(await open(id), {period, previous, buckets}) };
    } catch (error) {
      const note = error.status === 502 ? error.message : 'Não foi possível consultar os dados desta fonte.';
      return { ...source, status: 'error', metrics: [], note };
    }
  }));
  await saveIntegrationSnapshots(query, sources.flatMap(marketingSnapshots));
  return { sources };
}
