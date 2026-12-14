import {openGoogleReporting} from './google-integrations.mjs';
import {saveIntegrationSnapshot} from './integration-snapshots.mjs';

const timeZone = 'America/Sao_Paulo';
import {originForAttribution, websiteAttribution} from './lead-presentation.mjs';
export {originForAttribution, websiteAttribution};
function formOrigin(raw) {
  const origin=originForAttribution(raw);
  return origin.confidence==='unknown' ? {...origin,source:'Formulário do site'} : origin;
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
        SELECT jsonb_build_object(
          'utm_source',attribution->>'utm_source',
          'utm_medium',attribution->>'utm_medium',
          'utm_campaign',attribution->>'utm_campaign',
          'referrer_host',attribution->>'referrer_host',
          'click_signals',attribution->'click_signals'
        ) AS attribution,count(*)::int AS total
        FROM leads GROUP BY 1
      ), recent AS (
        SELECT * FROM leads ORDER BY "createdAt" DESC,id DESC LIMIT 50
      )
      SELECT (SELECT count(*)::int FROM leads) AS total,
        (SELECT count(*)::int FROM leads WHERE nullif(attribution->>'utm_source','') IS NOT NULL) AS attributed,
        COALESCE((SELECT json_agg(grouped) FROM grouped),'[]') AS groups,
        COALESCE((SELECT json_agg(recent ORDER BY "createdAt" DESC,id DESC) FROM recent),'[]') AS recent
    `,[period.start,period.end]),
    Promise.resolve().then(() => traffic(period)).then(
      async result => {
        const sessions = result.rows.map(row => row.sessions).filter(Number.isFinite);
        await saveIntegrationSnapshot(query, {
          provider: 'google-analytics', type: 'lead_origins', period,
          report: {
            leadEvents: result.leadEvents,
            sampledSessions: sessions.reduce((total, value) => total + value, 0),
            sampledRows: result.rows.length,
          },
        });
        return {available:true,...result};
      },
      () => ({available:false,rows:[],leadEvents:null})
    )
  ]);
  const {total,attributed,groups,recent} = leads.rows[0];
  const summary = {identified:0,probable:0,unknown:0};
  const grouped = new Map();
  for (const entry of groups) {
    const origin = formOrigin(entry.attribution);
    summary[origin.confidence] += entry.total;
    const key = JSON.stringify(origin);
    if (!grouped.has(key)) grouped.set(key,{...origin,total:0});
    grouped.get(key).total += entry.total;
  }
  const origins = [...grouped.values()].sort((a,b) => b.total - a.total || a.source.localeCompare(b.source,'pt-BR')).slice(0,15);
  return {
    period,total,attributed,summary,origins,
    recent:recent.map(row => ({...row,origin:formOrigin(row.attribution)})),
    analytics:ga,
  };
}
