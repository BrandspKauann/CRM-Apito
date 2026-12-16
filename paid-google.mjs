import { googleConfigured, openGoogleReporting } from './google-integrations.mjs';

const dailyLimit = 50000;
const detailLimit = 2500;
const pageLimit = 5;
const conversionFields = 'metrics.conversions, metrics.conversions_value, metrics.all_conversions, metrics.all_conversions_value';
const performanceFields = 'metrics.impressions, metrics.clicks, metrics.interactions, metrics.cost_micros, ' + conversionFields;

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function dateFilter(start, end) {
  if (!validDate(start) || !validDate(end) || start > end) {
    throw Object.assign(Error('Período de mídia paga inválido.'), {status: 400});
  }
  return "segments.date BETWEEN '" + start + "' AND '" + end + "'";
}

function validId(value) {
  return (typeof value === 'string' || Number.isSafeInteger(value)) &&
    /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
}

function failure() {
  return {status: 'error', rows: [], note: 'Não foi possível consultar este relatório do Google.'};
}

async function googleSource(provider, {configured = googleConfigured, open = openGoogleReporting}, read, unavailable = value => value) {
  try {
    if (!configured(provider)) {
      return unavailable({status: 'unconfigured', rows: [], note: 'Configure esta fonte na aba Integrações.'});
    }
    return await read(await open(provider));
  } catch {
    return unavailable(failure());
  }
}

// O Ads usa tokens e o GA4 usa posições. Em ambos, limite as chamadas e
// sinalize resultados parciais para o painel não tratá-los como totais.
async function readPages(limit, fetchPage, mapRow) {
  const rows = [];
  const cursors = new Set();
  let cursor;
  try {
    for (let page = 0; page < pageLimit; page++) {
      const {items, next} = await fetchPage(cursor);
      if (!Array.isArray(items)) throw Error('Resposta do Google inválida.');
      if (next && (!items.length || cursors.has(next))) throw Error('Paginação do Google interrompida.');
      const remaining = limit - rows.length;
      for (const item of items.slice(0, remaining)) rows.push(mapRow(item));
      if (items.length > remaining || (rows.length === limit && next)) break;
      if (!next) return {status: rows.length ? 'ok' : 'empty', rows, note: ''};
      cursors.add(next);
      cursor = next;
    }
  } catch {
    if (!rows.length) return failure();
    return {status: 'partial', rows, note: 'A consulta foi interrompida. Os resultados estão incompletos.'};
  }
  return {status: 'partial', rows, note: 'O relatório atingiu o limite de consulta. Reduza o período para ver mais dados.'};
}

function adsReport(post, query, limit, mapRow) {
  // Search tem página de tamanho fixo. Uma linha extra indica que o recorte excedeu o limite.
  const statement = query + ' LIMIT ' + (limit + 1);
  return readPages(limit, async pageToken => {
    const page = await post(pageToken ? {query: statement, pageToken} : {query: statement});
    return {items: page.results ?? [], next: page.nextPageToken};
  }, mapRow);
}

function numeric(value) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number)) throw Error('Métrica inválida.');
  return number;
}

const money = micros => micros == null ? null : numeric(micros) / 1e6;
const share = value => value == null ? null : Number((numeric(value) * 100).toFixed(8));

function conversions(metrics) {
  return {
    conversions: numeric(metrics.conversions),
    conversionValue: numeric(metrics.conversionsValue),
    allConversions: numeric(metrics.allConversions),
    allConversionValue: numeric(metrics.allConversionsValue),
  };
}

function performance(metrics) {
  const impressions = numeric(metrics.impressions);
  const clicks = numeric(metrics.clicks);
  const cost = numeric(metrics.costMicros) / 1e6;
  const values = conversions(metrics);
  return {
    impressions, clicks, cost, interactions: numeric(metrics.interactions), ...values,
    ctr: impressions > 0 ? clicks * 100 / impressions : null,
    cpc: clicks > 0 ? cost / clicks : null,
    cpa: values.conversions > 0 ? cost / values.conversions : null,
    roas: cost > 0 ? values.conversionValue / cost : null,
  };
}

function campaignDay({segments, campaign, campaignBudget = {}, metrics}) {
  if (!validDate(segments.date) || !validId(campaign.id)) throw Error('Campanha inválida.');
  return {
    date: segments.date, campaignId: String(campaign.id), campaignName: campaign.name ?? '',
    channel: campaign.advertisingChannelType ?? '', subchannel: campaign.advertisingChannelSubType ?? '',
    status: campaign.status ?? '', biddingStrategy: campaign.biddingStrategyType ?? '',
    // O orçamento atual se repete em cada data e não entra no cálculo do gasto.
    budget: money(campaignBudget.amountMicros), budgetId: String(campaignBudget.id ?? ''),
    budgetShared: campaignBudget.explicitlyShared ?? null, budgetPeriod: campaignBudget.period ?? '',
    totalBudget: money(campaignBudget.totalAmountMicros),
    ...performance(metrics),
    searchImpressionShare: share(metrics.searchImpressionShare),
    searchBudgetLostImpressionShare: share(metrics.searchBudgetLostImpressionShare),
    searchRankLostImpressionShare: share(metrics.searchRankLostImpressionShare),
  };
}

async function adsDaily(post, dates) {
  const customerQuery = 'SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone FROM customer LIMIT 1';
  const query = 'SELECT segments.date, campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, ' +
    'campaign.advertising_channel_sub_type, campaign.bidding_strategy_type, campaign_budget.id, ' +
    'campaign_budget.amount_micros, campaign_budget.total_amount_micros, campaign_budget.period, campaign_budget.explicitly_shared, ' +
    'metrics.search_impression_share, metrics.search_budget_lost_impression_share, metrics.search_rank_lost_impression_share, ' +
    performanceFields + ' FROM campaign WHERE ' + dates + ' ORDER BY segments.date, campaign.id';
  const [info, report] = await Promise.all([post({query: customerQuery}), adsReport(post, query, dailyLimit, campaignDay)]);
  const customer = info.results?.[0]?.customer;
  if (!customer?.timeZone || !/^[A-Z]{3}$/.test(customer.currencyCode)) throw Error('Dados da conta inválidos.');
  const {timeZone, currencyCode: currency} = customer;
  const account = {id: String(customer.id ?? ''), name: customer.descriptiveName ?? '', currency, timeZone};
  return {...report, account, currency, timeZone};
}

const gaDimensions = [
  'date', 'sessionGoogleAdsCampaignId', 'sessionCampaignName', 'sessionSource', 'sessionMedium',
  'sessionDefaultChannelGroup', 'sessionManualCampaignName', 'sessionGoogleAdsCustomerId',
];
const paidChannels = ['Paid Search', 'Paid Shopping', 'Paid Social', 'Paid Video', 'Paid Other', 'Cross-network', 'Display', 'Audio'];
const paidMedia = [
  'cpc', 'ppc', 'cpm', 'cpv', 'cpa', 'paid', 'paidsearch', 'paid_search', 'paid-search', 'paidsocial', 'paid_social',
  'paid-social', 'google-ads', 'google_ads', 'google ads',
];
const paidFilter = {orGroup: {expressions: [
  {filter: {fieldName: 'sessionDefaultChannelGroup', inListFilter: {values: paidChannels}}},
  {filter: {fieldName: 'sessionMedium', inListFilter: {values: paidMedia}}},
  {filter: {fieldName: 'sessionGoogleAdsCampaignId', stringFilter: {matchType: 'FULL_REGEXP', value: '[1-9][0-9]*'}}},
]}};

function paidSession({channel, medium, campaignId}) {
  // Em caso de marcação contraditória, preserve a classificação orgânica do GA4.
  if (/^organic(?:\s|$)/i.test(channel) || /^organic$/i.test(medium)) return false;
  return Boolean(campaignId) || paidChannels.some(name => name.toLowerCase() === channel.toLowerCase()) ||
    paidMedia.includes(medium.toLowerCase());
}

function gaDay({dimensionValues, metricValues}) {
  const [day, id, campaignName, source, medium, channel, manualCampaignName, customer] =
    dimensionValues.map(({value = ''}) => /^\((not set|other|data not available)\)$/i.test(value) ? '' : value);
  const date = day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6);
  if (!validDate(date) || metricValues.length !== 3) throw Error('Resposta do GA4 inválida.');
  const [sessions, users, keyEvents] = metricValues.map(({value}) => numeric(value));
  // totalUsers conta pessoas distintas por linha. Não somar entre datas ou campanhas.
  return {
    date, campaignId: validId(id) ? id : '', campaignName, source, medium, channel,
    manualCampaignName, customerId: validId(customer) ? customer : '', sessions, users, keyEvents,
  };
}

async function gaDaily(post, start, end) {
  const request = {
    dateRanges: [{startDate: start, endDate: end}],
    dimensions: gaDimensions.map(name => ({name})),
    metrics: ['sessions', 'totalUsers', 'keyEvents'].map(name => ({name})),
    dimensionFilter: paidFilter,
    orderBys: gaDimensions.map(dimensionName => ({dimension: {dimensionName}})),
    limit: '10000',
  };
  let timeZone = null, currency = null;
  const notes = new Set();
  const report = await readPages(dailyLimit, async (offset = 0) => {
    const {rows = [], rowCount, metadata = {}} = await post({...request, offset: String(offset)});
    timeZone ??= metadata.timeZone ?? null;
    currency ??= metadata.currencyCode ?? null;
    if (metadata.subjectToThresholding || metadata.samplingMetadatas?.length) {
      notes.add('O GA4 indicou amostragem ou limites de privacidade.');
    }
    if (metadata.dataLossFromOtherRow || metadata.dataTruncationReasons?.length) {
      notes.add('O GA4 agrupou ou omitiu parte dos dados.');
    }
    const next = offset + rows.length;
    if (!rows.length && rowCount > offset) throw Error('Página do GA4 incompleta.');
    return {items: rows, next: next < rowCount ? next : null};
  }, gaDay);
  report.rows = report.rows.filter(paidSession);
  if (!report.rows.length && report.status === 'ok') report.status = 'empty';
  if (notes.size && report.status !== 'error') report.status = 'partial';
  return {...report, timeZone, currency, note: [report.note, ...notes].filter(Boolean).join(' ')};
}

// The periods used for comparisons can reach 360 days. Keep GA4 requests
// below the timeout with disjoint dates. No user counts are summed across windows.
async function gaWindows(post, start, end) {
  const step = 86400000;
  const first = Date.parse(start), last = Date.parse(end);
  if (last - first < 90 * step) return gaDaily(post, start, end);
  const iso = ms => new Date(ms).toISOString().slice(0, 10);
  const windows = [];
  for (let date = first; date <= last; date += 90 * step) {
    windows.push(gaDaily(post, iso(date), iso(Math.min(date + 89 * step, last))));
  }
  const reports = await Promise.all(windows);
  const rows = reports.flatMap(report => report.rows).slice(0, dailyLimit);
  const partial = reports.some(report => ['partial','error'].includes(report.status)) ||
    reports.reduce((sum, report) => sum + report.rows.length, 0) > dailyLimit;
  if (reports.every(report => report.status === 'error')) return failure();
  const {timeZone, currency} = reports.find(report => report.timeZone) || {};
  return {timeZone, currency, rows, status: partial ? 'partial' : rows.length ? 'ok' : 'empty',
    note: partial ? 'O GA4 retornou dados incompletos para parte do intervalo.' : ''};
}

export async function paidGoogle({start, end}, deps = {}) {
  const dates = dateFilter(start, end);
  const [ads, ga4] = await Promise.all([
    googleSource('google-ads', deps, post => {
      deps.onAdsOpen?.(post);
      return adsDaily(post, dates);
    }),
    googleSource('google-analytics', deps, post => gaWindows(post, start, end)),
  ]);
  return {
    ads: {account: null, timeZone: null, currency: null, ...ads},
    ga4: {timeZone: null, currency: null, ...ga4},
  };
}

async function details(post, where) {
  function segment(fields, from, mapRow) {
    const query = 'SELECT ' + fields + ', ' + performanceFields + ' FROM ' + from +
      ' WHERE ' + where + ' ORDER BY metrics.cost_micros DESC, metrics.clicks DESC';
    return adsReport(post, query, detailLimit, row => ({...mapRow(row), ...performance(row.metrics)}));
  }
  const devices = segment('segments.device, campaign.advertising_channel_type', 'campaign',
    row => ({label: row.segments.device, channel: row.campaign?.advertisingChannelType}));
  const networks = segment('segments.ad_network_type', 'campaign', row => ({label: row.segments.adNetworkType}));
  const hours = segment('segments.day_of_week, segments.hour', 'campaign', row =>
    ({day: row.segments.dayOfWeek, hour: Number(row.segments.hour)}));
  const groups = devices.then(({rows}) => rows[0]?.channel === 'PERFORMANCE_MAX'
    ? segment('asset_group.name', 'asset_group', row => ({label: row.assetGroup.name}))
    : segment('ad_group.name', 'ad_group', row => ({label: row.adGroup.name})));
  const actionQuery = 'SELECT segments.conversion_action_name, segments.conversion_action_category, ' +
    conversionFields + ' FROM campaign WHERE ' + where + ' ORDER BY metrics.all_conversions DESC';
  const actions = adsReport(post, actionQuery, detailLimit, row => ({
    label: row.segments.conversionActionName, category: row.segments.conversionActionCategory, ...conversions(row.metrics),
  }));
  const keywords = segment('ad_group.name, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type',
    'keyword_view', row => ({
      label: row.adGroupCriterion.keyword.text, adGroup: row.adGroup?.name ?? '', matchType: row.adGroupCriterion.keyword.matchType,
    }));
  // Performance Max não tem grupos de anúncios. Seus termos vêm da visão por campanha.
  const terms = devices.then(({rows}) => rows[0]?.channel === 'PERFORMANCE_MAX'
    ? segment('campaign_search_term_view.search_term', 'campaign_search_term_view',
      row => ({label: row.campaignSearchTermView.searchTerm, adGroup: '', matchType: ''}))
    : segment('ad_group.name, search_term_view.search_term, segments.search_term_match_type', 'search_term_view',
      row => ({label: row.searchTermView.searchTerm, adGroup: row.adGroup?.name ?? '', matchType: row.segments?.searchTermMatchType})));
  return {devices: await devices, networks: await networks, actions: await actions, groups: await groups,
    hours: await hours, keywords: await keywords, terms: await terms};
}

export async function paidGoogleDetail({start, end, campaignId}, deps = {}) {
  if (!validId(campaignId)) throw Object.assign(Error('ID de campanha inválido.'), {status: 400});
  const where = 'campaign.id = ' + campaignId + ' AND ' + dateFilter(start, end);
  const groups = await googleSource('google-ads', deps, post => details(post, where),
    issue => ({devices: issue, networks: issue, actions: issue, groups: issue, hours: issue, keywords: issue, terms: issue}));
  return {campaignId: String(campaignId), ...groups};
}
