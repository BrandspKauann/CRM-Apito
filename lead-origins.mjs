import {openGoogleReporting} from './google-integrations.mjs';

const timeZone = 'America/Sao_Paulo';
const fields = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'];

export function websiteAttribution(body) {
  return Object.fromEntries(fields.flatMap(key => {
    const value = typeof body?.[key] === 'string' ? body[key].trim().slice(0, 160) : '';
    return value && !/[\u0000-\u001f\u007f]/.test(value) ? [[key, value]] : [];
  }));
}

export function leadOriginPeriod(days, now = new Date()) {
  const end = new Intl.DateTimeFormat('sv-SE', {timeZone, year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const start = new Date(end + 'T00:00:00Z');
  start.setUTCDate(start.getUTCDate() - days + 1);
  return {start:start.toISOString().slice(0,10), end};
}

async function analyticsTraffic(period) {
  const dateRanges = [{startDate:period.start,endDate:period.end}];
  const {reports} = await (await openGoogleReporting('google-analytics'))({
    requests:[
      {
        dateRanges,
        dimensions:['sessionSource','sessionMedium','sessionCampaignName'].map(name => ({name})),
        metrics:[{name:'sessions'}],
        orderBys:[{metric:{metricName:'sessions'},desc:true}],
        limit:15
      },
      {
        dateRanges, dimensions:[{name:'eventName'}], metrics:[{name:'eventCount'}],
        dimensionFilter:{filter:{fieldName:'eventName',stringFilter:{matchType:'EXACT',value:'generate_lead'}}}
      }
    ]
  },'batchRunReports');
  if (reports?.length !== 2) throw Error('Resposta do Analytics inválida.');
  const [traffic, events] = reports;
  const rows = (traffic.rows ?? []).map(row => ({
    source:row.dimensionValues[0].value, medium:row.dimensionValues[1].value,
    campaign:row.dimensionValues[2].value, sessions:Number(row.metricValues[0].value)
  }));
  return {rows,leadEvents:Number(events.rows?.[0]?.metricValues[0]?.value ?? 0)};
}

export async function leadOrigins(query, days, {traffic = analyticsTraffic} = {}) {
  const period = leadOriginPeriod(days);
  const [leads, ga] = await Promise.all([
    query(`
      WITH leads AS (
        SELECT id,title,contact_name AS "contactName",created_at AS "createdAt",status,attribution
        FROM crm.commercial_inbox
        WHERE source='form' AND created_at >= ($1::date::timestamp AT TIME ZONE 'America/Sao_Paulo')
          AND created_at < (($2::date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
      ), grouped AS (
        SELECT attribution->>'utm_source' AS source, attribution->>'utm_medium' AS medium,
          attribution->>'utm_campaign' AS campaign,count(*)::int AS total
        FROM leads GROUP BY 1,2,3 ORDER BY total DESC,1,2,3 LIMIT 15
      ), recent AS (
        SELECT * FROM leads ORDER BY "createdAt" DESC,id DESC LIMIT 50
      )
      SELECT (SELECT count(*)::int FROM leads) AS total,
        (SELECT count(*)::int FROM leads WHERE nullif(attribution->>'utm_source','') IS NOT NULL) AS attributed,
        COALESCE((SELECT json_agg(grouped ORDER BY total DESC,source,medium,campaign) FROM grouped),'[]') AS origins,
        COALESCE((SELECT json_agg(recent ORDER BY "createdAt" DESC,id DESC) FROM recent),'[]') AS recent
    `,[period.start,period.end]),
    Promise.resolve().then(() => traffic(period)).then(
      result => ({available:true,...result}),
      () => ({available:false,rows:[],leadEvents:null})
    )
  ]);
  return {period,...leads.rows[0],analytics:ga};
}
