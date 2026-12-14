import {timingSafeEqual} from 'node:crypto';
import {openKommoIncrementalReader} from './integrations.mjs';
import {runKommoIncremental} from './kommo-incremental.mjs';

const path='/api/internal/kommo-sync';

function authorized(req,secret) {
  const header=req.headers.authorization;
  if (typeof secret!=='string' || !/^[a-f0-9]{64}$/.test(secret) ||
      typeof header!=='string' || !/^Bearer [a-f0-9]{64}$/.test(header)) return false;
  return timingSafeEqual(Buffer.from(secret,'hex'),Buffer.from(header.slice(7),'hex'));
}

function response(res,status,body,headers={}) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers})
    .end(JSON.stringify(body));
}

export async function handleKommoSyncWorker(req,res,{query,transaction}) {
  if (req.url.split('?',1)[0]!==path) return false;
  if (req.method!=='POST') {
    response(res,405,{status:'method_not_allowed'},{Allow:'POST'});
    return true;
  }
  if (!authorized(req,process.env.CRM_KOMMO_SYNC_WORKER_TOKEN)) {
    response(res,401,{status:'unauthorized'});
    return true;
  }
  try {
    const {origin,readKommo}=await openKommoIncrementalReader();
    const day=86400;
    const result=await runKommoIncremental({
      query,transaction,origin,readKommo,budgetMs:16000,withInbox:true,
      windowByKind:{companies:7*day,tasks:7*day,contacts:2*day,leads:2*day,events:6*3600},
    });
    response(res,200,result);
  } catch (error) {
    console.error('Falha na sincronização incremental da Kommo:',error.code || error.name);
    response(res,503,{status:'temporarily_unavailable'},{'Retry-After':'120'});
  }
  return true;
}

export async function handleKommoSyncHealth(req,res,query) {
  if (req.url.split('?',1)[0]!=='/api/integrations/kommo/sync-health') return false;
  if (req.method!=='GET') {
    response(res,405,{error:'Método inválido.'},{Allow:'GET'});
    return true;
  }
  const {rows}=await query(`SELECT h.kind,h.covered_through,h.last_attempt_at,h.last_success_at,
    h.consecutive_failures,h.last_error_code,h.retry_at,h.records_seen,h.records_changed
    FROM kommo_import.incremental_health h
    WHERE h.account_id=(
      SELECT s.account_id FROM kommo_import.sync_state s
      JOIN crm.integration_configs c ON c.provider='kommo' AND s.cursor->>'origin'=rtrim(c.base_url,'/')
      WHERE s.stream='@source' ORDER BY s.updated_at DESC LIMIT 1
    )
    ORDER BY h.kind`);
  response(res,200,{streams:rows});
  return true;
}
