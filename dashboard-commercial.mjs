const localDay = column => `(${column} AT TIME ZONE 'America/Sao_Paulo')::date`;
const localDate = column => `CASE WHEN ${column} ~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}($|[ T])'
  AND pg_input_is_valid(left(${column},10),'date') THEN left(${column},10)::date END`;
const epochDay = column => `CASE WHEN ${column} ~ '^[1-9][0-9]{0,9}$'
  THEN ${localDay(`to_timestamp((${column})::bigint)`)} END`;

const tableAvailability = `SELECT
  to_regclass('kommo_import.records') IS NOT NULL
    AND to_regclass('kommo_import.sync_state') IS NOT NULL
    AND to_regclass('crm.integration_configs') IS NOT NULL AS kommo,
  to_regclass('crm.commercial_inbox') IS NOT NULL AS inbox,
  to_regclass('crm.deal_stage_history') IS NOT NULL AS history,
  to_regclass('crm_enrichment.meeventos_crosswalk') IS NOT NULL AS events_import,
  to_regclass('crm.operation_expenses') IS NOT NULL AS finance,
  to_regclass('crm.operation_events') IS NOT NULL AS operations`;

const accountCte = `SELECT DISTINCT s.account_id FROM kommo_import.sync_state s
  JOIN crm.integration_configs i ON i.provider='kommo' AND rtrim(i.base_url,'/')=rtrim(s.cursor->>'origin','/')
  WHERE s.stream='@source'`;

const kommoLeads = `SELECT r.payload->>'status_id' AS status,
    ${epochDay("r.payload->>'created_at'")} AS registered,
    ${epochDay("r.payload->>'closed_at'")} AS closed
  FROM (
    SELECT snapshot.payload FROM kommo_import.records snapshot JOIN active_account a USING(account_id)
      WHERE snapshot.kind='leads' AND NOT EXISTS (
        SELECT 1 FROM changed_leads live WHERE live.payload->>'id'=snapshot.source_id
      )
    UNION ALL
    SELECT payload FROM changed_leads
  ) r WHERE coalesce(r.payload->>'is_deleted','false')<>'true'`;

// Preserve each origin's time definition, including “data do evento” in the MeEventos snapshot.
const kommoFacts = `SELECT 'kommo',k.metric,k.day,1::numeric
  FROM kommo_leads l CROSS JOIN LATERAL (
    VALUES ('leads',l.registered),
      (CASE l.status WHEN '142' THEN 'won' WHEN '143' THEN 'lost' END,l.closed)
  ) k(metric,day) WHERE k.metric IS NOT NULL`;
const inboxFacts = `SELECT 'crm','crm_leads',${localDay('created_at')},1::numeric
  FROM crm.commercial_inbox WHERE source<>'kommo'`;

const stageFacts = `SELECT 'crm',k.metric,${localDay('h.occurred_at')},1::numeric
  FROM (
    SELECT occurred_at,created,outcome,lag(outcome) OVER (PARTITION BY deal_id ORDER BY occurred_at,id) AS prior_outcome
    FROM (
      SELECT id,deal_id,occurred_at,created,
        CASE stage WHEN 'Ganho' THEN 'crm_won' WHEN 'Clientes' THEN 'crm_won'
          WHEN 'Perdido' THEN 'crm_lost' END AS outcome
      FROM crm.deal_stage_history
    ) history
  ) h CROSS JOIN LATERAL (
    VALUES (CASE WHEN h.outcome IS DISTINCT FROM h.prior_outcome THEN h.outcome END),
      (CASE WHEN h.created THEN 'crm_opportunities' END)
  ) k(metric) WHERE k.metric IS NOT NULL`;

const eventFacts = `SELECT 'meeventos',k.metric,${localDate("m.attributes->>'dataevento'")},1::numeric
  FROM crm_enrichment.meeventos_crosswalk m JOIN active_account a USING(account_id)
  CROSS JOIN LATERAL (
    VALUES ('me_budgets'),
      (CASE WHEN lower(btrim(m.attributes->>'status'))='aprovado' THEN 'me_approved' END),
      (CASE WHEN lower(btrim(m.attributes->>'status'))='finalizados' THEN 'me_finalized' END)
  ) k(metric) WHERE m.source_type='budgets' AND k.metric IS NOT NULL`;

const operationsFacts = `SELECT 'operations','scheduled_events',${localDay('starts_at')},1::numeric
  FROM crm.operation_events WHERE status IN ('confirmed','completed')`;
const financeFacts = `SELECT 'operations',
    CASE WHEN kind='revenue' THEN 'revenue' ELSE 'expenses' END,occurred_on,amount
  FROM crm.operation_expenses WHERE status='realized' AND occurred_on IS NOT NULL`;

function dataQuery(flags) {
  const importedEvents = flags.kommo && flags.events_import;
  const facts = [
    flags.kommo && kommoFacts, flags.inbox && inboxFacts, flags.history && stageFacts,
    importedEvents && eventFacts, flags.operations && operationsFacts, flags.finance && financeFacts,
  ].filter(Boolean);
  const groups = [
    flags.kommo && `active_account AS (${accountCte})`,
    flags.kommo && "changed_leads AS (SELECT payload FROM jsonb_array_elements($3::jsonb) payload)",
    flags.kommo && `kommo_leads AS (${kommoLeads})`,
    `facts(source,metric,day,amount) AS (
      ${facts.length ? facts.join('\nUNION ALL\n') : "SELECT null::text,null::text,null::date,null::numeric WHERE false"}
    )`,
  ].filter(Boolean);
  const special = [
    flags.history && `SELECT 'crm','history_start',to_char(min(${localDay('occurred_at')}),'YYYY-MM-DD'),null::numeric
      FROM crm.deal_stage_history`,
    importedEvents && `SELECT 'meeventos','source_available',null::text,count(*)::numeric
      FROM crm_enrichment.meeventos_crosswalk m JOIN active_account a USING(account_id) WHERE m.source_type='budgets'`,
  ].filter(Boolean);
  return `WITH ${groups.join(',\n')}
    SELECT source,metric,to_char(day,'YYYY-MM-DD') AS day,sum(amount) AS value
    FROM facts WHERE day BETWEEN $1::date AND $2::date GROUP BY source,metric,day
    ${special.map(sql => 'UNION ALL ' + sql).join('\n')}`;
}

const brDate = day => day.split('-').reverse().join('/');
const dayMilliseconds = 86400000;
const dayStamp = day => Date.parse(day+'T00:00:00Z');
const shiftDay = (day,delta) => new Date(dayStamp(day)+delta*dayMilliseconds).toISOString().slice(0,10);
function shorten(range,days) {
  const end=shiftDay(range.end,-days);
  return end>=range.start ? {start:range.start,end} : null;
}
const metric = (id,label,value,previous,format='int',note) => ({
  id,label,value,previous,format,...(note ? {note} : {}),
});

const kommoUpdatesSince = `WITH active_account AS (${accountCte})
  SELECT extract(epoch FROM max(s.updated_at))::bigint AS seconds,
    to_char(max(${localDay('s.updated_at')}),'YYYY-MM-DD') AS day
  FROM kommo_import.sync_state s JOIN active_account a USING(account_id) WHERE s.stream='leads'`;
const localCalendar = new Intl.DateTimeFormat('sv-SE',{
  timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',
});

async function liveKommo(query,available,period,readKommoChanges) {
  if (!available) return {day:null,leads:[]};
  const {rows:[snapshot]}=await query(kommoUpdatesSince);
  const fallback={day:snapshot.day,leads:[]};
  if (!snapshot.day || !readKommoChanges || period.end<snapshot.day) return fallback;
  try {
    const {leads,updatedTo}=await readKommoChanges(Math.max(0,Number(snapshot.seconds)-86400));
    const updatedAt=new Date(updatedTo);
    if (!Array.isArray(leads) || !Number.isFinite(+updatedAt)) return {...fallback,stale:true};
    const unique=new Map();
    for (const lead of leads) {
      const id=String(lead?.id??'');
      if (!/^[1-9][0-9]{0,18}$/.test(id)) return {...fallback,stale:true};
      const {status_id,created_at,closed_at,is_deleted}=lead;
      unique.set(id,{id,status_id,created_at,closed_at,is_deleted});
    }
    return {day:localCalendar.format(updatedAt),leads:[...unique.values()],live:true};
  } catch {
    return {...fallback,stale:true};
  }
}

export async function dashboardCommercial({query,period,previous,buckets,readKommoChanges}) {
  const {rows:[flags]}=await query(tableAvailability);
  const kommo=await liveKommo(query,flags.kommo,period,readKommoChanges);
  const inputs=[previous.start,period.end];
  if (flags.kommo) inputs.push(JSON.stringify(kommo.leads));
  const {rows}=await query(dataQuery(flags),inputs);
  const kommoDate=kommo.day;
  const nativeStart=rows.find(row=>row.metric==='history_start')?.day;
  const hasEventsImport=Number(rows.find(row=>row.metric==='source_available')?.value)>0;
  const kommoAvailable=range=>Boolean(kommoDate && range.start<=kommoDate);
  const historyAvailable=range=>Boolean(nativeStart && range.end>=nativeStart);
  const fullHistory=range=>Boolean(nativeStart && range.start>=nativeStart);
  const daysNotCovered=kommoDate ? Math.max(0,(dayStamp(period.end)-dayStamp(kommoDate))/dayMilliseconds) : 0;
  const coveredPeriod=kommoDate ? shorten(period,daysNotCovered) : null;
  const coveredPrevious=coveredPeriod ? shorten(previous,daysNotCovered) : null;
  const measures=new Map();
  for (const row of rows) {
    if (row.value==null || row.day==null) continue;
    if (!measures.has(row.metric)) measures.set(row.metric,[]);
    measures.get(row.metric).push({day:row.day,value:Number(row.value)});
  }
  function total(id,range,available=true) {
    if (!available) return null;
    return (measures.get(id)??[]).reduce((sum,row)=>row.day>=range.start && row.day<=range.end ? sum+row.value : sum,0);
  }
  const leads=(range)=>total('leads',range,kommoAvailable(range));
  const won=(range)=>total('won',range,kommoAvailable(range));
  const lost=(range)=>total('lost',range,kommoAvailable(range));
  const rate=range=>{
    const wins=won(range), losses=lost(range);
    return wins+losses ? 100*wins/(wins+losses) : null;
  };
  const cash=range=>flags.finance ? Math.round((total('revenue',range)-total('expenses',range))*100)/100 : null;
  const metricOf=(id,label,read,format='int',note)=>metric(id,label,read(period),read(previous),format,note);
  const kommoMetric=(id,label,read,format,note)=>metric(id,label,
    coveredPeriod ? read(coveredPeriod) : null,coveredPrevious ? read(coveredPrevious) : null,format,note);
  const historyMetric=(id,label)=>metric(id,label,total(id,period,historyAvailable(period)),total(id,previous,fullHistory(previous)));
  const kommoNote=kommoDate ? (kommo.live ? 'Oportunidades atualizadas pela Kommo em ' : 'Última importação de oportunidades em ')+brDate(kommoDate)+'.'
    : 'O histórico importado de oportunidades está indisponível.';
  const historyNote=nativeStart ? 'Primeiro movimento registrado em '+brDate(nativeStart)+'.'
    : 'O histórico de etapas será preenchido a partir do primeiro movimento registrado.';
  const meNote=hasEventsImport ? 'Histórico importado do MeEventos, agrupado pela data de cada evento.'
    : 'O histórico importado de orçamentos está indisponível.';
  const metrics=[
    kommoMetric('won','Negócios ganhos',won,'int','Data de fechamento na Kommo.'),
    kommoMetric('lost','Negócios perdidos',lost,'int','Data de fechamento na Kommo.'),
    kommoMetric('leads','Novos leads',leads,'int','Oportunidades cadastradas na Kommo.'),
    kommoMetric('win_rate','Taxa de ganho',rate,'percent','Negócios ganhos entre os negócios com desfecho na Kommo.'),
  ];
  const sources=[
    {id:'kommo',label:'Kommo',note:kommoNote,period:coveredPeriod,previousPeriod:coveredPrevious,live:kommo.live === true,metrics},
    {id:'crm',label:'CRM Apito',note:historyNote,metrics:[
      metricOf('crm_leads','Novas entradas no CRM',r=>total('crm_leads',r,flags.inbox),'int','Triagem criada no CRM, de origem manual, formulário, e-mail ou chat.'),
      historyMetric('crm_opportunities','Oportunidades criadas'),
      historyMetric('crm_won','Movimentos para ganho'),
      historyMetric('crm_lost','Movimentos para perda'),
    ]},
    {id:'meeventos',label:'MeEventos',note:meNote,metrics:[
      metricOf('me_budgets','Orçamentos por data do evento',r=>total('me_budgets',r,hasEventsImport)),
      metricOf('me_approved','Orçamentos aprovados',r=>total('me_approved',r,hasEventsImport),'int','Orçamentos com status aprovado para eventos do período.'),
      metricOf('me_finalized','Orçamentos finalizados',r=>total('me_finalized',r,hasEventsImport),'int','Orçamentos com status finalizado para eventos do período.'),
    ]},
    {id:'operations',label:'Operação e financeiro',note:'Lançamentos realizados pela data informada e eventos confirmados ou concluídos pela data de início.',metrics:[
      metricOf('scheduled_events','Eventos confirmados ou concluídos',r=>total('scheduled_events',r,flags.operations)),
      metricOf('revenue','Receitas realizadas',r=>total('revenue',r,flags.finance),'currency'),
      metricOf('expenses','Despesas realizadas',r=>total('expenses',r,flags.finance),'currency'),
      metricOf('net_cash','Saldo realizado',cash,'currency'),
    ]},
  ];
  const series=buckets.map(range=>({
    label:range.label,
    metrics:{
      won:won(range),lost:lost(range),leads:leads(range),win_rate:rate(range),
      crm_leads:total('crm_leads',range,flags.inbox),
      me_approved:total('me_approved',range,hasEventsImport),
      revenue:total('revenue',range,flags.finance),expenses:total('expenses',range,flags.finance),
    },
  }));
  const notes=['As fontes são exibidas separadamente para evitar a contagem repetida de um mesmo negócio.'];
  if (kommo.stale) notes.push('A atualização da Kommo está indisponível. Os números usam a importação de '+brDate(kommoDate)+'.');
  if (daysNotCovered && coveredPeriod && coveredPrevious) notes.push('A comparação da Kommo usa o mesmo número de dias cobertos em cada período.');
  return {metrics,series,sources,notes};
}
