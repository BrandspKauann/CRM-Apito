import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { Client } from 'pg';
import { readReferences } from './advisor.mjs';
import { coach, quotePdf } from './quote.mjs';
import { generate, segments } from './ai.mjs';
import { nextBatch, decision, fallback } from './batch.mjs';
import {randomUUID} from 'node:crypto';
import {eventPlan} from './event-plan.mjs';
import {buildProduction} from './shared/production-models.mjs';

const secret = name => readFileSync('/run/secrets/' + name,'utf8').trim();
const apiKey = secret('openai');
const db = new Client({password:secret('postgres'),application_name:'apitinho-test',
  connectionTimeoutMillis:8000,statement_timeout:6000,query_timeout:8000});
let healthyAt = 0;
function offline() {
  console.error('Conexão de serviço interrompida.');
  process.exit(1);
}
db.on('error',offline);
const stop = new AbortController();
process.on('SIGTERM',()=>stop.abort());
process.on('SIGINT',()=>stop.abort());

async function heartbeat(code=null) {
  await db.query('SELECT crm.apitinho_heartbeat($1)',[code]);
  healthyAt = Date.now();
}

async function start() {
  await db.connect();
  const {rows:[lock]} = await db.query("SELECT pg_try_advisory_lock(hashtext('apitinho-test'),1) AS ok");
  if (!lock.ok) throw Error('Em uso');
  const health = createServer((req,res)=>res.writeHead(Date.now()-healthyAt<55_000 ? 200 : 503).end());
  health.listen(9090,'127.0.0.1');
  await heartbeat();
  console.info('Apitinho iniciado em teste restrito.');
  let batch,rev,failures=0,retryAt=0,syncAt=0;
  while (!stop.signal.aborted) {
    await wait(1500);
    if (Date.now()-healthyAt>12_000) await heartbeat();
    if(Date.now()>=syncAt){
      syncAt=Date.now()+6000;
      try {
        await db.query('SELECT crm.apitinho_apply_event()');
      } catch(err) {
        syncAt=Date.now()+30000;
        console.error('Falha ao integrar proposta ao evento',err.code||err.name);
      }
    }
    const {rows:[target]} = await db.query('SELECT * FROM crm.apitinho_target');
    if (!target || target.revision!==rev) {
      batch=null; failures=0; retryAt=0; rev=target?.revision;
    }
    if (!target) continue;
    const {rows}=await db.query('SELECT * FROM crm.apitinho_messages WHERE sent_at >= (SELECT memory_from FROM crm.apitinho_target) ORDER BY id DESC LIMIT 96');
    const display=String(target.display_name||'').trim()
    target.profile={...target.profile,nome:/^[\p{L}][\p{L} .’'-]{1,65}$/u.test(display)?display:''}
    const oldId=batch?.id;
    batch=nextBatch(rows.reverse(),batch,Date.now());
    if (oldId!==batch?.id) { failures=0; retryAt=0; }
    if (batch?.hasPendingAudio && Date.now()-batch.start>90_000 && Date.now()>retryAt) {
      await heartbeat('transcricao'); retryAt=Date.now()+15_000;
    }
    if (!batch?.ready || failures>=3 || Date.now()<retryAt || stop.signal.aborted) continue;
    const {rows:[slot]}=await db.query('SELECT crm.apitinho_reserve($1,$2) AS ok',[rev,batch.id]);
    if (!slot.ok) {
      // A new message or manual takeover can also invalidate the reservation.
      const {rows:[check]}=await db.query('SELECT revision,(SELECT max(id) FROM crm.apitinho_messages WHERE fresh) AS last FROM crm.apitinho_target');
      if (check?.revision===rev && check.last===batch.id) { await heartbeat('limite'); retryAt=Date.now()+60_000; }
      continue;
    }
    let result;
    try {
      result = batch.messages.length ? await generate({apiKey,model:target.model,references:await readReferences(db),history:batch.history,
        messages:batch.messages,profile:target.profile,summary:target.summary,signal:stop.signal})
        : fallback(batch,target);
      if (batch.messages.length) result=coach(result,batch.history,batch.messages,target.profile);
      if (result.items) {
        result.profile.quoteJourney ||= randomUUID();
        const {rows}=await db.query('SELECT * FROM crm.apitinho_pricing($1)',[result.items.map(i=>i.name)]);
        result.plan=eventPlan(result.profile,result.items,rows,buildProduction);
        result.document=await quotePdf(result.profile,result.items,'AP-'+batch.id);
      }
    } catch {
      if (stop.signal.aborted) break;
      await heartbeat('ia');
      retryAt=Date.now()+10_000*(++failures);
      continue;
    }
    if (stop.signal.aborted) break;
    const tokens=(result.usage?.input_tokens||0)+(result.usage?.output_tokens||0);
    const {rows:[{status}]}=result.document
      ? await db.query('SELECT crm.apitinho_stage_event($1,$2,$3,$4,$5,$6,$7,$8) AS status',
        [rev,batch.id,result.reply,result.profile,result.summary,tokens,result.document,result.plan])
      : await db.query(
      'SELECT crm.apitinho_finish($1,$2,$3,$4,$5,$6,$7,$8) AS status',
      [rev,batch.id,segments(result.reply).join('\x1f'),result.intent,decision(result),result.profile,result.summary,tokens]);
    if (status==='processed') { batch=null; console.info('Decisão registrada em teste.'); }
    else retryAt=Date.now()+3000;
  }
  health.close();
  await db.end();
}
start().catch(offline);
