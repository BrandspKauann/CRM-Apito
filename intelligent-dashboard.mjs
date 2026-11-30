import {dashboardExecutive} from './dashboard-executive.mjs';

const dateFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
});
const numberFormat = new Intl.NumberFormat('pt-BR', {maximumFractionDigits: 1});
const dayMs = 24 * 60 * 60 * 1000;

function dayFromOffset(day, offset) {
  return new Date(Date.parse(day + 'T00:00:00Z') + offset * dayMs).toISOString().slice(0, 10);
}

function monthsBefore(day, months) {
  const [year, month, dayNumber] = day.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month - months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - months - 1, Math.min(lastDay, dayNumber))).toISOString().slice(0, 10);
}

function shortDate(day) {
  return day.slice(8, 10) + '/' + day.slice(5, 7);
}

export function dashboardPeriods(months, now = new Date()) {
  if (![1, 3, 6].includes(months)) throw RangeError('Período inválido.');
  const today = dateFormat.format(now);
  const start = monthsBefore(today, months);
  const days = Math.round((Date.parse(today) - Date.parse(start)) / dayMs);
  const period = {start, end: dayFromOffset(today, -1)};
  const previous = {start: dayFromOffset(start, -days), end: dayFromOffset(start, -1)};
  const limits = months === 1
    ? Array.from({length: Math.ceil(days / 7)}, (_, index) => dayFromOffset(start, index * 7))
    : Array.from({length: months}, (_, index) => monthsBefore(today, months - index));
  const buckets = limits.map((from, index) => {
    const end = dayFromOffset(limits[index + 1] ?? today, -1);
    return {start: from, end, label: shortDate(from) + '–' + shortDate(end)};
  });
  return {period, previous, buckets};
}

function comparable(metrics, id) {
  const metric = metrics.find(item => item.id === id);
  return Number.isFinite(metric?.value) && Number.isFinite(metric?.previous) ? metric : null;
}

function trend(metric, label, direction) {
  if (!metric || metric.value === metric.previous) return null;
  const increased = metric.value > metric.previous;
  const current = numberFormat.format(metric.value);
  const previous = numberFormat.format(metric.previous);
  const variation = metric.previous > 0
    ? ' (' + (increased ? '+' : '−') + numberFormat.format(Math.abs(metric.value / metric.previous - 1) * 100) + '%)'
    : '';
  return {
    text: label + (increased ? ' subiram' : ' caíram') + ' de ' + previous + ' para ' + current +
      variation + ' em relação ao período anterior.',
    tone: increased === (direction === 'up') ? 'positive' : 'attention'
  };
}

export function dashboardInsights(commercial, marketing) {
  const ads = marketing.sources.find(source => source.id === 'google-ads' && source.status === 'ok');
  const conversions = comparable(ads?.metrics ?? [], 'conversions');
  const cost = comparable(ads?.metrics ?? [], 'cost');
  const adsEfficiency = conversions && cost && conversions.value > 0 && conversions.previous > 0 &&
    cost.value >= 0 && cost.previous > 0
    ? [cost.value / conversions.value, cost.previous / conversions.previous]
    : null;
  const adsChange = adsEfficiency
    ? (adsEfficiency[0] / adsEfficiency[1] - 1) * 100
    : 0;
  const adsInsight = Math.abs(adsChange) >= 1
    ? {text: 'O custo por conversão no Google Ads ' +
      (adsChange > 0 ? 'subiu' : 'caiu') + ' ' + numberFormat.format(Math.abs(adsChange)) + '%.',
      tone: adsChange < 0 ? 'positive' : 'attention'}
    : null;
  return [
    trend(comparable(commercial.metrics, 'won'), 'Os fechamentos', 'up'),
    trend(comparable(commercial.metrics, 'lost'), 'Os negócios perdidos', 'down'),
    trend(comparable(commercial.metrics, 'leads'), 'Os novos leads', 'up'),
    adsInsight
  ].filter(Boolean);
}

function send(res, status, data) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'})
    .end(JSON.stringify(data));
}

function dashboardError(area, error) {
  console.error('Dashboard ' + area + ':', String(error?.code || error?.name || 'Error').slice(0, 60));
}

export async function handleDashboard(req, res, {query, readKommoChanges, commercial, marketing}) {
  if (req.url.split('?')[0] !== '/api/dashboard') return false;
  if (req.method !== 'GET') {
    send(res, 405, {error: 'Método inválido.'});
    return true;
  }
  const params = new URL(req.url, 'http://crm.local').searchParams;
  const requested = params.getAll('months');
  if (requested.length > 1 || (requested.length === 1 && !['1', '3', '6'].includes(requested[0]))) {
    send(res, 400, {error: 'Escolha 1, 3 ou 6 meses.'});
    return true;
  }
  const months = Number(requested[0] ?? 1);
  const dates = dashboardPeriods(months);
  const [sales, traffic, summary] = await Promise.allSettled([
    commercial({query, readKommoChanges, ...dates}),
    marketing(dates),
    dashboardExecutive(query)
  ]);
  if (sales.status === 'rejected') dashboardError('comercial', sales.reason);
  if (traffic.status === 'rejected') dashboardError('marketing', traffic.reason);
  const commercialData = sales.status === 'fulfilled' ? sales.value : {
    metrics: [], series: [], sources: [], notes: ['Dados comerciais temporariamente indisponíveis. Atualize para tentar novamente.']
  };
  const marketingData = traffic.status === 'fulfilled' ? traffic.value : {
    sources: [], notes: ['Relatórios do Google temporariamente indisponíveis. Atualize para tentar novamente.']
  };
  if (summary.status === 'rejected') dashboardError('executivo', summary.reason);
  const executive = summary.status === 'fulfilled' ? summary.value : await dashboardExecutive();
  if (commercialData.sources.some(source => source.id === 'kommo' && source.live === true)) {
    executive.integrations.find(source => source.id === 'kommo').status = 'connected';
  }
  send(res, 200, {
    months, period: dates.period, previous: dates.previous, commercial: commercialData, marketing: marketingData,
    insights: dashboardInsights(commercialData, marketingData), executive
  });
  return true;
}
