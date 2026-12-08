import {randomUUID} from 'node:crypto';

const lists = {
  leads:{with:'contacts,catalog_elements,loss_reason,source,source_id,is_price_modified_by_robot'},
  contacts:{with:'leads,catalog_elements'},
  companies:{with:'contacts,leads,catalog_elements'},
  tasks:{},
  events:{},
};
const kinds=Object.keys(lists);
const day=86400;
const settlementSeconds=120;
const maxPages=32;
const maxRequests=20;

function epochSql(field) {
  return `CASE WHEN (${field}) ~ '^[1-9][0-9]{0,9}$' THEN (${field})::bigint ELSE 0 END`;
}
export function kommoRecordRevisionSql(alias) {
  return epochSql(`${alias}.payload->>(CASE WHEN ${alias}.kind='events' THEN 'created_at' ELSE 'updated_at' END)`);
}

async function findAccount(query,origin) {
  const {rows:[source]}=await query(`SELECT account_id FROM kommo_import.sync_state
    WHERE stream='@source' AND rtrim(cursor->>'origin','/')=$1
    ORDER BY updated_at DESC,account_id LIMIT 1`,[origin]);
  return source?.account_id;
}

async function acquireRun(query,account,lease) {
  const {rows}=await query(`INSERT INTO kommo_import.incremental_runs(account_id,lease_id,lease_until)
    VALUES($1,$2,now()+interval '60 seconds')
    ON CONFLICT(account_id) DO UPDATE SET lease_id=excluded.lease_id,lease_until=excluded.lease_until
    WHERE (incremental_runs.lease_until IS NULL OR incremental_runs.lease_until<=now())
      AND (incremental_runs.pause_until IS NULL OR incremental_runs.pause_until<=now())
    RETURNING account_id`,[account,lease]);
  return rows.length>0;
}

async function startStreams(query,account,cutoff,initialOverlap) {
  await query(`WITH missing AS (
    SELECT entity.kind FROM unnest($2::text[]) entity(kind)
    WHERE NOT EXISTS (SELECT 1 FROM kommo_import.incremental_state
      WHERE account_id=$1 AND kind=entity.kind)
  ) INSERT INTO kommo_import.incremental_state(account_id,kind,scan_from,scan_until)
  SELECT $1,k.kind,greatest(1,least($3,coalesce(nullif(max(${kommoRecordRevisionSql('r')}),0),$3))-$4+1),$3
  FROM missing k LEFT JOIN kommo_import.records r ON r.account_id=$1 AND r.kind=k.kind
  GROUP BY k.kind
  ON CONFLICT DO NOTHING`,[account,kinds,cutoff,initialOverlap]);
}

async function nextStream(query,account,cutoff) {
  const {rows:[stream]}=await query(`SELECT kind,cursor_at,scan_from,scan_until,window_end,next_page,previous_id,consecutive_failures
    FROM kommo_import.incremental_state WHERE account_id=$1
      AND (retry_at IS NULL OR retry_at<=now()) AND (scan_from IS NOT NULL OR coalesce(cursor_at,0)<$2)
    ORDER BY last_attempt_at NULLS FIRST,kind LIMIT 1`,[account,cutoff]);
  return stream;
}

function makeWindow(stream,cutoff,overlap,windowSize) {
  const from=stream.scan_from===null ? Math.max(1,Number(stream.cursor_at)-overlap+1) : Number(stream.scan_from);
  const target=stream.scan_until===null ? cutoff : Number(stream.scan_until);
  return {from,target,to:stream.window_end===null ? Math.min(target,from+windowSize-1) : Number(stream.window_end)};
}

function requestPath(kind,window,page,limit) {
  const field=kind==='events' ? 'created_at' : 'updated_at';
  // A one-second margin also covers implementations with exclusive filters.
  const params=new URLSearchParams({
    ['filter['+field+'][from]']:String(window.from-1),
    ['filter['+field+'][to]']:String(window.to+1),
    page:String(page),
    limit:String(limit),
  });
  if (kind!=='events') params.set('order[id]','asc');
  if (lists[kind].with) params.set('with',lists[kind].with);
  return '/api/v4/'+kind+'?'+params;
}

function invalidPage(code='invalid_source_page') {
  return Object.assign(Error('Página incremental inválida.'),{syncCode:code});
}

function inspectPage(result,account,stream,window,limit) {
  if (result?.status===204 && result.payload===null) return {rows:[],full:false};
  if (result?.status!==200) throw invalidPage();
  const {payload}=result;
  const rows=Array.isArray(payload) ? payload : payload?._embedded?.[stream.kind] ?? payload?.[stream.kind];
  const next=payload?._links?.next;
  if (!Array.isArray(rows) || rows.length>limit || (stream.kind!=='events' && next && rows.length<limit) ||
      (payload._page!=null && Number(payload._page)!==stream.next_page)) {
    throw invalidPage();
  }
  if (next) {
    // Validate the continuation but never send credentials to a URL in the response.
    const link=typeof next.href==='string' && URL.parse(next.href,'https://fixture.invalid');
    if (link?.searchParams.get('page')!==String(stream.next_page+1)) throw invalidPage();
  }
  const ids=new Set();
  let lastId=Number(stream.previous_id);
  for (const row of rows) {
    if (!row || typeof row!=='object' || Array.isArray(row) ||
        (row.account_id!=null && String(row.account_id)!==String(account))) {
      throw invalidPage();
    }
    const event=stream.kind==='events';
    const at=event ? row.created_at : row.updated_at;
    const id=row.id;
    if (!Number.isSafeInteger(at) || at<window.from-1 || at>window.to+1 ||
        (event ? typeof id!=='string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)
          : !Number.isSafeInteger(id) || id<=lastId)) {
      throw invalidPage();
    }
    if (ids.has(id)) throw invalidPage();
    ids.add(id);
    if (!event) lastId=id;
  }
  const legacyEventLimit=stream.kind==='events' && limit>100 && rows.length===100;
  return {rows,full:next || rows.length===limit || legacyEventLimit,lastId};
}

function nextCheckpoint(stream,window,page) {
  if (page.full && window.to>window.from) {
    // Most windows finish in one page. Reduce the time range before using
    // offsets so records edited while scanning cannot shift later pages.
    return {
      from:window.from,target:window.target,to:Math.floor((window.from+window.to)/2),
      page:1,previousId:null,rows:[],closed:null,
    };
  }
  if (page.full) {
    if (stream.kind==='events' || stream.next_page>=maxPages) throw invalidPage('source_window_saturated');
    return {
      from:window.from,target:window.target,to:window.to,
      page:stream.next_page+1,previousId:page.lastId,rows:page.rows,closed:null,
    };
  }
  const continues=window.to<window.target;
  return {
    from:continues ? window.to+1 : null,target:continues ? window.target : null,to:null,
    page:1,previousId:null,rows:page.rows,closed:window.to,
  };
}

function equalRevisionPayload(existing, incoming) {
  return `(${existing}.payload || ${incoming}.payload || CASE
    WHEN jsonb_typeof(${existing}.payload->'_embedded')='object' AND jsonb_typeof(${incoming}.payload->'_embedded')='object'
    THEN jsonb_build_object('_embedded',(${existing}.payload->'_embedded') || (${incoming}.payload->'_embedded'))
    ELSE '{}'::jsonb END)`;
}

async function writeRecords(query,account,kind,rows) {
  if (!rows.length) return 0;
  const current=kommoRecordRevisionSql('records');
  const incoming=kommoRecordRevisionSql('excluded');
  const update=`CASE WHEN (${incoming})=(${current}) THEN ${equalRevisionPayload('records','excluded')} ELSE excluded.payload END`;
  const {rows:[{changed}]}=await query(`WITH written AS (
    INSERT INTO kommo_import.records(account_id,kind,source_id,payload)
    SELECT $1,$2,item->>'id',item FROM jsonb_array_elements($3::jsonb) item
    ON CONFLICT(account_id,kind,source_id) DO UPDATE SET payload=${update},synced_at=statement_timestamp()
    WHERE (${incoming})>=(${current}) AND records.payload IS DISTINCT FROM (${update})
    RETURNING 1
  ) SELECT count(*)::int AS changed FROM written`,[account,kind,JSON.stringify(rows)]);
  return changed;
}

async function verifyLease(query,account,lease) {
  const {rows}=await query(`SELECT 1 FROM kommo_import.incremental_runs
    WHERE account_id=$1 AND lease_id=$2 AND lease_until>now() FOR UPDATE`,[account,lease]);
  if (!rows.length) throw Error('A execução da sincronização expirou antes do checkpoint.');
}

async function checkpoint(transaction,account,lease,kind,progress) {
  return transaction(async client=>{
    const query=client.query.bind(client);
    await verifyLease(query,account,lease);
    const changed=await writeRecords(query,account,kind,progress.rows);
    await query(`UPDATE kommo_import.incremental_state SET
      scan_from=$3,scan_until=$4,window_end=$5,next_page=$6,previous_id=$7,
      cursor_at=greatest(cursor_at,$8::bigint),last_attempt_at=now(),
      last_success_at=CASE WHEN $8 IS NULL THEN last_success_at ELSE now() END,
      consecutive_failures=0,retry_at=NULL,last_error_code=NULL,
      records_seen=records_seen+$9,records_changed=records_changed+$10
      WHERE account_id=$1 AND kind=$2`,
    [account,kind,progress.from,progress.target,progress.to,progress.page,progress.previousId,
      progress.closed,progress.rows.length,changed]);
    return changed;
  });
}

function sourceFailure(error,stream) {
  const status=error?.status;
  if (status===429) {
    const delay=Math.ceil((Number(error.retryAfterMs) || 0)/1000);
    return {code:'source_rate_limited',seconds:Math.max(15,Math.min(day,delay)),global:true};
  }
  if (status===401 || status===403) return {code:'source_auth_denied',seconds:300,global:false};
  const code=error?.syncCode || (status>=500 ? 'source_unavailable' : status>=400 ? 'source_rejected' : 'source_request_failed');
  return {code,seconds:Math.min(600,15*2**Math.min(Number(stream.consecutive_failures),6)),global:false};
}

async function noteFailure(transaction,account,lease,kind,failure) {
  await transaction(async client=>{
    const query=client.query.bind(client);
    await verifyLease(query,account,lease);
    await query(`UPDATE kommo_import.incremental_state SET
      last_attempt_at=now(),last_failure_at=now(),last_error_code=$3,consecutive_failures=consecutive_failures+1,
      retry_at=now()+make_interval(secs=>$4::double precision) WHERE account_id=$1 AND kind=$2`,
    [account,kind,failure.code,failure.seconds]);
    if (failure.global) {
      await query(`UPDATE kommo_import.incremental_runs SET pause_until=now()+make_interval(secs=>$2::double precision)
        WHERE account_id=$1`,[account,failure.seconds]);
    }
  });
}

async function report(query,account,cutoff,counters,forcedStatus) {
  const {rows}=await query(`SELECT h.*,s.next_page,
    (s.scan_from IS NOT NULL OR coalesce(s.cursor_at,0)<$2) AS has_work, h.retry_at>now() AS waiting
    FROM kommo_import.incremental_health h JOIN kommo_import.incremental_state s USING(account_id,kind)
    WHERE h.account_id=$1 ORDER BY kind`,[account,cutoff]);
  const eligible=rows.some(row=>row.has_work && !row.waiting);
  const waiting=rows.some(row=>row.has_work && row.waiting);
  const status=forcedStatus ?? (eligible ? 'more' : waiting ? 'backoff' : 'idle');
  return {...counters,status,hasMore:status==='more',streams:rows.map(({has_work,waiting,...record})=>record)};
}

export async function runKommoIncremental({
  query,transaction,origin,readKommo,
  budgetMs=10000,pageSize=250,windowSeconds=day,windowByKind={},overlapSeconds=900,initialOverlapSeconds=day,now=Date.now,
}) {
  const deadline=performance.now()+Math.min(budgetMs,20000);
  const cutoff=Math.floor(now()/1000)-settlementSeconds;
  const counters={processed:0,changed:0};
  const account=await findAccount(query,origin);
  if (!account) return {...counters,status:'error',hasMore:false,reason:'source_not_configured',streams:[]};
  const lease=randomUUID();
  if (!await acquireRun(query,account,lease)) {
    const {rows:[run]}=await query('SELECT pause_until>now() AS paused FROM kommo_import.incremental_runs WHERE account_id=$1',[account]);
    return report(query,account,cutoff,counters,run?.paused ? 'backoff' : 'busy');
  }
  try {
    await startStreams(query,account,cutoff,initialOverlapSeconds);
    let globalBackoff=false;
    while (counters.processed<maxRequests && deadline-performance.now()>1200) {
      const stream=await nextStream(query,account,cutoff);
      if (!stream || deadline-performance.now()<750) break;
      const window=makeWindow(stream,cutoff,overlapSeconds,windowByKind[stream.kind] ?? windowSeconds);
      const limit=pageSize;
      const timeout=Math.min(7000,Math.max(1,Math.floor(deadline-performance.now()-600)));
      let progress;
      counters.processed++;
      try {
        const response=await readKommo(requestPath(stream.kind,window,stream.next_page,limit),{
          signal:AbortSignal.timeout(timeout),
        });
        progress=nextCheckpoint(stream,window,inspectPage(response,account,stream,window,limit));
      } catch (error) {
        const failure=sourceFailure(error,stream);
        await noteFailure(transaction,account,lease,stream.kind,failure);
        if (failure.global) { globalBackoff=true; break; }
        continue;
      }
      counters.changed+=await checkpoint(transaction,account,lease,stream.kind,progress);
    }
    return await report(query,account,cutoff,counters,globalBackoff ? 'backoff' : undefined);
  } finally {
    await query(`UPDATE kommo_import.incremental_runs SET lease_id=NULL,lease_until=NULL
      WHERE account_id=$1 AND lease_id=$2`,[account,lease]);
  }
}
