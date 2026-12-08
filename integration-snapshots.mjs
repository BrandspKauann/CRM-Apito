const metricsByProvider = {
  'google-analytics': {
    marketing: ['sessions', 'users', 'views', 'keyEvents'],
    lead_origins: ['leadEvents', 'sampledSessions', 'sampledRows'],
    preview: ['sessions', 'users', 'views'],
  },
  'google-search-console': {
    marketing: ['clicks', 'impressions', 'ctr', 'position'],
    preview: ['clicks', 'impressions', 'position'],
  },
  'google-ads': {
    marketing: ['cost', 'conversions', 'clicks', 'impressions', 'ctr', 'cpc', 'cpa'],
    preview: ['impressions', 'clicks', 'cost', 'conversions'],
  },
  meeventos: {
    preview: ['sampledClients', 'sampledEvents', 'sampleLimit'],
  },
};

function isDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === day;
}

export function normalizeIntegrationSnapshot({provider, type, period, report}) {
  const reports = Object.hasOwn(metricsByProvider, provider) ? metricsByProvider[provider] : null;
  const keys = reports && Object.hasOwn(reports, type) ? reports[type] : null;
  if (!keys || !report || !isDay(period?.start) || !isDay(period?.end) || period.start > period.end) {
    return null;
  }

  const metrics = Object.fromEntries(keys.map(key => [
    key, Number.isFinite(report[key]) ? report[key] : null,
  ]));
  const status = Object.values(metrics).some(value => value !== null) ? 'ok' : 'empty';
  const currency = provider === 'google-ads' && /^[A-Z]{3}$/.test(report.currency) ? report.currency : null;
  return {
    provider, report_type: type, period_start: period.start, period_end: period.end,
    payload: {status, metrics, ...(currency && {currency})},
  };
}

const saveSql = `
  INSERT INTO crm.integration_report_snapshots AS previous
    (provider, report_type, period_start, period_end, captured_at, payload)
  SELECT provider, report_type, period_start, period_end, captured_at, payload
  FROM jsonb_to_recordset($1::jsonb) AS snapshot(
    provider text, report_type text, period_start date, period_end date,
    captured_at timestamptz, payload jsonb
  )
  ON CONFLICT (provider, report_type, period_start, period_end) DO UPDATE
  SET captured_at = excluded.captured_at, payload = excluded.payload
  WHERE previous.captured_at <= excluded.captured_at
`;

export async function saveIntegrationSnapshots(query, snapshots) {
  const capturedAt = new Date().toISOString();
  const rows = snapshots.map(normalizeIntegrationSnapshot).filter(Boolean);
  if (!rows.length) return false;
  try {
    await query(saveSql, [JSON.stringify(rows.map(row => ({...row, captured_at: capturedAt})))]);
    return true;
  } catch (error) {
    console.warn('Captura de relatórios de integração indisponível:', error?.code || error?.name || 'Error');
    return false;
  }
}

export function saveIntegrationSnapshot(query, snapshot) {
  return saveIntegrationSnapshots(query, [snapshot]);
}

export function reportMetricNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
