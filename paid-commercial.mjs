// Cohorts originate at lead receipt. Group all one-to-many tables before attributing a deal.
const day = field => "to_char("+field+" AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD')";
export const commercialSql = `
WITH won AS (
 SELECT deal_id,max(occurred_at) AS won_at FROM crm.deal_stage_history
 WHERE stage IN ('Ganho','Clientes') GROUP BY 1
), sent AS (
 SELECT DISTINCT deal_id FROM crm.deal_proposals WHERE sent_at IS NOT NULL
), cash AS (
 SELECT event_id,sum(amount) AS received,
  coalesce(sum(amount) FILTER (WHERE occurred_on BETWEEN $1::date AND $2::date),0) AS collected
 FROM crm.operation_expenses WHERE kind='revenue' AND status='realized'
 AND occurred_on <= (now() AT TIME ZONE 'America/Sao_Paulo')::date GROUP BY 1
), candidates AS (
 SELECT i.*,brain.phone_key(i.phone) AS tel FROM crm.commercial_inbox i
 WHERE i.created_at < (($2::date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
)
SELECT i.id,i.source, i.status, ${day('i.created_at')} AS day,
 extract(epoch FROM i.created_at)::bigint as ts,
 CASE WHEN i.tel IS NOT NULL AND length(i.tel)>=10 THEN md5(
  CASE WHEN i.tel ~ '^55[0-9]{2}9[6-9][0-9]{7}$' THEN left(i.tel,4)||right(i.tel,8) ELSE i.tel END
 ) END AS phone_key,
 CASE WHEN i.email LIKE '%@%' THEN md5(lower(trim(i.email))) END AS mail_key,
 i.attribution AS track,d.id as deal,d.stage,d.follow_up_on::text as due,
 d.lead_origin_override AS override,coalesce(e.proposal_price,d.amount) as amount,
 e.status='cancelled' AS cancelled,s.deal_id IS NOT NULL AS sent,${day('w.won_at')} AS won_day,
 coalesce(c.received,0) AS received,coalesce(c.collected,0) AS collected
 FROM candidates i
 LEFT JOIN crm.deals d ON d.id=i.converted_deal_id
 LEFT JOIN crm.operation_events e ON e.deal_id=d.id
 LEFT JOIN won w ON w.deal_id=d.id LEFT JOIN sent s ON s.deal_id=d.id LEFT JOIN cash c ON c.event_id=e.id
 ORDER BY i.created_at,i.id`;

// Only the active Kommo account. Keep ad signals, never send contact details to the client.
export const kommoSql = `
WITH active AS (
  SELECT DISTINCT s.account_id FROM kommo_import.sync_state s JOIN crm.integration_configs i
  ON i.provider='kommo' AND rtrim(i.base_url,'/')=rtrim(s.cursor->>'origin','/') WHERE s.stream='@source'
), raw AS (
  SELECT r.source_id AS kid,r.payload, r.synced_at, to_timestamp((r.payload->>'created_at')::bigint) AS created
  FROM kommo_import.records r JOIN active USING(account_id)
  WHERE r.kind='leads' AND coalesce(r.payload->>'is_deleted','false')!='true'
    AND r.payload->>'created_at' ~ '^[0-9]{9,10}$'
)
SELECT kid,${day('created')} AS day,extract(epoch FROM created)::bigint AS ts,
 payload->>'price' AS price,payload->>'status_id' AS kstatus,
 CASE WHEN payload->>'closed_at' ~ '^[0-9]{9,10}$' THEN ${day("to_timestamp((payload->>'closed_at')::bigint)")} END AS closed,
 fields.track, synced_at
FROM raw LEFT JOIN LATERAL (
 SELECT jsonb_object_agg(lower(f->>'field_code'),left(f#>>'{values,0,value}',180)) AS track
 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(payload->'custom_fields_values')='array'
 THEN payload->'custom_fields_values' ELSE '[]'::jsonb END) f
 WHERE f->>'field_code' IN ('UTM_SOURCE','UTM_MEDIUM','UTM_CAMPAIGN','UTM_ID','GCLID','GBRAID','WBRAID','MSCLKID','META_AD_ID','META_SOURCE')
) fields ON true
WHERE created < (($2::date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
 AND (created >= ($1::date::timestamp AT TIME ZONE 'America/Sao_Paulo') OR
 (payload->>'closed_at' ~ '^[0-9]{9,10}$' AND payload->>'status_id'='142' AND
 payload->>'closed_at'>=extract(epoch FROM ($1::date::timestamp AT TIME ZONE 'America/Sao_Paulo'))::bigint::text)
 OR EXISTS(SELECT FROM crm.commercial_inbox i WHERE i.attribution->>'kommo_lead_id'=raw.kid))`;

export const tag=v=> typeof v==='string' && !/^(?:\(.*\)|unknown|desconhecid[oa]|null|undefined|sem utm|not set|direct)$/i.test(v.trim()) &&
 !/[<>{}@]|https?:/i.test(v) ? v.trim().slice(0,180) : '';
export const normalize=v=>tag(v).normalize('NFC').toLowerCase().replace(/\s+/g,' ');
const key=v=>normalize(v).replace(/[-_ ]+/g,'');

export function identify(r={}) {
  const source=key(r.utm_source),medium=key(r.utm_medium||r.medium);
  const keys=[source,medium,key(r.source)];
  const signals=Array.isArray(r.click_signals)?r.click_signals:[];
  const click=name=>Boolean(r[name])||signals.includes(name);
  const paid=['cpc','ppc','paid','paidsearch','paidsocial','ads','trafegopago','pmax','display','cpm','cpv','cpa','performancemax'].includes(medium);
  if (['gclid','gbraid','wbraid'].some(click) || keys.includes('googleads') || paid && ['google','youtube'].includes(source)) return 'google';
  if (r.meta_ad_id || r.meta_source || keys.some(k=>['metaads','facebookads','instagramads'].includes(k)) || paid && ['facebook','instagram','meta','fb','ig'].includes(source)) return 'meta';
  if (click('msclkid')||keys.some(k=>['microsoftadvertising','bingads','microsoftads'].includes(k))||paid && source==='bing') return 'microsoft';
  if(paid||r.paid===true)return 'other';
  return '';
}

function tracking(row,k){
  const primary=row.track||{};
  const explicit=identify({source:row.override});
  const options=[primary,primary.kommo_attribution,k?.track].filter(Boolean);
  // Do not replace a known organic touch with a different paid channel.
  if(!explicit && /^(organic|referral|organico)$/.test(key(primary.utm_medium))&&!identify(primary))return null;
  const platform=explicit||options.map(identify).find(Boolean);
  if(!platform)return null;
  const allowed=options.filter(t=>identify(t)===platform||(!identify(t)&&!t.utm_source));
  const campaign=allowed.map(t=>tag(t.utm_campaign)||tag(t.campaign)).find(Boolean)||'';
  const id=allowed.map(t=>tag(t.campaign_id)||tag(t.utm_id)).find(v=>/^\d+$/.test(v))||'';
  return {platform,campaign,id,adId:platform==='meta'?allowed.map(t=>String(t.meta_ad_id||'')).find(v=>/^\d+$/.test(v)):''};
}

export function acquisitions(inbox,imported) {
  const kommo=new Map(imported.map(row=>[String(row.kid),row]));
  const linked=new Set();
  const leads=[];
  const deals=new Set();
  // Retain all distinct purchases. Collapse only linked IDs and near-simultaneous duplicate captures.
  const recent=new Map();
  let duplicates=0;
  for (const row of [...inbox].sort((a,b)=>!!b.deal-!!a.deal||a.ts-b.ts)){
    const kid=String(row.track?.kommo_lead_id||row.track?.kommo_attribution?.kommo_lead_id||'');
    const k=kommo.get(kid);
    const already=kid&&linked.has(kid);
    if(kid)linked.add(kid);
    const ref=tracking(row,k);
    if(!ref)continue;
    const ids=[row.phone_key,row.mail_key].filter(Boolean).map(x=>[ref.platform,normalize(ref.campaign)||ref.id,x].join('/'));
    const repeat=ids.map(x=>recent.get(x)).find(prev=>prev && Math.abs(row.ts-prev.ts)<=120 &&
      !(prev.deal && row.deal && prev.deal!==row.deal && (prev.stage!=='Prospecção'||row.stage!=='Prospecção'||prev.sent||row.sent|| +row.amount||+prev.amount)));
    if ((row.deal && deals.has(row.deal)) || (already&&!row.deal) || repeat) {
      duplicates++;
      if (repeat && !repeat.k && k)repeat.k=k;
      continue;
    }
    if(row.deal)deals.add(row.deal);
    const entry={...row,ref,k};
    for(const x of ids)recent.set(x,entry);
    leads.push(entry);
  }
  for(const k of imported){
    if(linked.has(String(k.kid)))continue;
    const ref=tracking({},k);
    if(ref)leads.push({day:k.day,source:'kommo',k,ref});
  }
  // Native deal wins precedence over a linked Kommo record. Never add the two values.
  return {duplicates,leads:leads.map(row=>{
    const k=row.k;
    const native=!!row.deal;
    const kommoOpp=!native && !!k && (row.status!=='new' || ['142','143'].includes(k.kstatus));
    const opp=native||kommoOpp;
    const won=native ? !row.cancelled && ['Ganho','Clientes'].includes(row.stage) : k?.kstatus==='142';
    const lost=native ? row.cancelled || row.stage==='Perdido' : k?.kstatus==='143';
    const open=opp && !lost && !won && row.stage!=='Finalizado sem desfecho';
    const price=Number(native?row.amount:k?.price)||0;
    return {day:row.day,ref:row.ref,deal:row.deal||null,stage:row.stage,due:row.due,price,opp,won,lost,open,
      wonDay:won?(native?row.won_day:k.closed):null,
      pending:!opp && row.status==='new',proposal:!!row.sent||['Proposta','Orçamento aprovado'].includes(row.stage),
      received:row.cancelled?0:Number(row.received)||0,collected:row.cancelled?0:Number(row.collected)||0};
  })};
}
