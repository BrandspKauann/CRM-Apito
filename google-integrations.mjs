import { createSign } from 'node:crypto';

export const googleProviders = ['google-analytics', 'google-search-console', 'google-ads'];
const scopes = {
  'google-analytics': 'analytics.readonly',
  'google-search-console': 'webmasters.readonly',
  'google-ads': 'adwords',
};

function googleConfig(provider) {
  const properties = {
    'google-analytics': process.env.CRM_GA4_PROPERTY_ID,
    'google-search-console': process.env.CRM_SEARCH_CONSOLE_PROPERTY,
    'google-ads': process.env.CRM_GOOGLE_ADS_CUSTOMER_ID,
  };
  return properties[provider];
}

export function googleConfigured(provider) {
  return Boolean(process.env.CRM_GOOGLE_SERVICE_ACCOUNT_JSON && googleConfig(provider));
}

async function googleJson(url, options) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (!response.ok) {
    await response.body?.cancel();
    const message = response.status === 401 || response.status === 403
      ? 'O Google recusou a autorização. Confira a permissão da conta de serviço e o acesso à API.'
      : 'O Google respondeu com HTTP ' + response.status + '.';
    throw Object.assign(Error(message), { status: 502 });
  }
  return response.json();
}

async function headersFor(provider) {
  const credentials = JSON.parse(process.env.CRM_GOOGLE_SERVICE_ACCOUNT_JSON);
  if (credentials.type !== 'service_account' || !credentials.client_email || !credentials.private_key) {
    throw Error('Credencial Google inválida.');
  }
  const endpoint = 'https://oauth2.googleapis.com/token';
  const issued = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', typ: 'JWT' });
  const claims = encode({
    iss: credentials.client_email,
    scope: 'https://www.googleapis.com/auth/' + scopes[provider],
    aud: endpoint,
    iat: issued,
    exp: issued + 300,
  });
  const unsigned = header + '.' + claims;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(credentials.private_key, 'base64url');
  const token = await googleJson(endpoint, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: unsigned + '.' + signature,
    }),
  });
  if (!token.access_token) throw Error('O Google não retornou uma autorização válida.');
  return { Authorization: 'Bearer ' + token.access_token, 'Content-Type': 'application/json' };
}

function dateRange(timeZone, delay = 1) {
  const today = new Intl.DateTimeFormat('sv-SE', {timeZone, year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date());
  const midnight = Date.parse(today + 'T00:00:00Z');
  const before = days => new Date(midnight - days * 86400000).toISOString().slice(0, 10);
  return { startDate: before(delay + 6), endDate: before(delay) };
}

export async function googleReport(provider) {
  if (!googleConfigured(provider)) {
    throw Object.assign(Error('Configure a credencial e a propriedade do Google no servidor do CRM.'), { status: 409 });
  }
  const property = googleConfig(provider);
  const headers = await headersFor(provider);
  const post = (url, body) => googleJson(url, { method: 'POST', headers, body: JSON.stringify(body) });

  if (provider === 'google-analytics') {
    if (!/^\d+$/.test(property)) throw Error('ID da propriedade GA4 inválido.');
    const report = await post('https://analyticsdata.googleapis.com/v1beta/properties/' + property + ':runReport', {
      dateRanges: [{ startDate: '7daysAgo', endDate: 'yesterday' }],
      metrics: ['sessions', 'totalUsers', 'screenPageViews'].map(name => ({name})),
    });
    const values = report.rows?.[0]?.metricValues;
    return { period: 'Últimos 7 dias completos', metrics: values ? [
      ['Sessões', values[0].value], ['Usuários', values[1].value], ['Visualizações', values[2].value],
    ] : [] };
  }

  if (provider === 'google-search-console') {
    const range = dateRange('America/Los_Angeles', 3);
    const url = 'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(property) + '/searchAnalytics/query';
    const report = await post(url, { ...range, rowLimit: 1, dataState: 'final' });
    const row = report.rows?.[0];
    return { period: range.startDate + ' a ' + range.endDate, metrics: row ? [
      ['Cliques', row.clicks], ['Impressões', row.impressions], ['Posição média', row.position],
    ] : [] };
  }

  if (!/^\d{10}$/.test(property)) throw Error('ID da conta Google Ads inválido.');
  const url = 'https://googleads.googleapis.com/v23/customers/' + property + '/googleAds:search';
  const account = await post(url, {query: 'SELECT customer.time_zone, customer.currency_code FROM customer LIMIT 1'});
  const customer = account.results?.[0]?.customer;
  if (!customer) throw Error('O Google Ads não retornou os dados da conta configurada.');
  const range = dateRange(customer.timeZone);
  const report = await post(url, {query: 'SELECT metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions ' +
    "FROM customer WHERE segments.date BETWEEN '" + range.startDate + "' AND '" + range.endDate + "'"});
  const row = report.results?.[0]?.metrics;
  const cost = value => new Intl.NumberFormat('pt-BR', {style: 'currency', currency: customer.currencyCode}).format(Number(value) / 1e6);
  return { period: range.startDate + ' a ' + range.endDate, metrics: row ? [
    ['Impressões', row.impressions ?? 0], ['Cliques', row.clicks ?? 0],
    ['Custo', cost(row.costMicros ?? 0)], ['Conversões', row.conversions ?? 0],
  ] : [] };
}
