import {readManual} from './manual.mjs'
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { Client } from 'pg';
import { readReferences, collection } from './advisor.mjs';
import { planAttachment, quotePdf, proposalCaption, finalizeQuote } from './quote.mjs';
import { calculateProduction } from './shared/public/production-pricing.js';
import { generate, segments } from './ai.mjs';
import { nextBatch, decision } from './batch.mjs';
import {randomUUID} from 'node:crypto';
import {eventPlan} from './event-plan.mjs';
import {buildProduction} from './shared/production-models.mjs';

const secret = name => readFileSync('/run/secrets/' + name,'utf8').trim();
const apiKey = secret('openai');
// Optional accumulated-token ceiling. Unset keeps the existing budget policy.
const rawTokenLimit=process.env.APITINHO_TOKEN_LIMIT;
if(rawTokenLimit!==undefined && !/^[1-9]\d{0,11}$/.test(rawTokenLimit)) throw Error('Limite de tokens inválido');
const tokenLimit=rawTokenLimit===undefined?null:Number(rawTokenLimit);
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

async function stillCurrent(rev,id){
  if(stop.signal.aborted)return false
  const {rows}=await db.query(
    `SELECT 1 FROM crm.apitinho_target WHERE revision=$1 AND
       (SELECT max(id) FROM crm.apitinho_messages WHERE fresh)=$2 AND
       EXISTS (SELECT FROM crm.apitinho_messages WHERE fresh AND id=$2 AND sent_at>now()-interval '5 minutes')`,
    [rev,id])
  return rows.length===1
}

// Retry only a rolled-back write. Neither the model nor the PDF generator
// runs a second time, and the database still checks the cursor and revision.
async function record(rev,id,result){
  const tokens=(result.usage?.input_tokens||0)+(result.usage?.output_tokens||0)
  const sql=result.document
    ? 'SELECT crm.apitinho_stage_event($1,$2,$3,$4,$5,$6,$7,$8) AS status'
    : 'SELECT crm.apitinho_finish($1,$2,$3,$4,$5,$6,$7,$8) AS status'
  const params=result.document
    ? [rev,id,result.reply,result.profile,result.summary,tokens,result.document,result.plan]
    : [rev,id,segments(result.reply).join('\x1f'),result.intent,decision(result),result.profile,result.summary,tokens]
  for(let i=0;i<2;i++){
    try{
      const {rows:[{status}]}=await db.query(sql,params)
      return status
    }catch(err){
      if(i || !['40001','40P01','55P03'].includes(err.code))throw err
      await wait(350)
      if(!await stillCurrent(rev,id))return 'stale'
    }
  }
}

async function runTurn(rev,batch,target,references){
  const isCurrent=()=>stillCurrent(rev,batch.id)
  const display=String(target.display_name||'').trim()
  const name=/^[\p{L}][\p{L} .’'-]{1,65}$/u.test(display)?display:target.profile.nome||''
  const profile={...target.profile,nome:name}
  const pulse=setInterval(()=>heartbeat().catch(offline),15_000)
  let phase='ia'
  try{
    if(tokenLimit!==null){
      const {rows:[budget]}=await db.query(`SELECT used FROM crm.apitinho_budget`);
      if(!budget || !/^\d+$/.test(String(budget.used)) || BigInt(budget.used)>=BigInt(tokenLimit)){
        await heartbeat('limite');return 'review';
      }
    }
    let result=await generate({
      apiKey,model:target.model,references,history:batch.history,messages:batch.messages,
      unreadable:batch.unreadable,unreadableAudio:batch.unreadableAudio,
      respostaComercial:target.sale_reply,profile,summary:target.summary,signal:stop.signal,isCurrent,
      waitForRetry:async(delay,code)=>{
        console.warn('Falha temporária da IA, nova tentativa antes do envio',code,delay)
        await heartbeat('ia')
        await wait(delay,undefined,{signal:stop.signal})
      }
    })
    if(!result||stop.signal.aborted)return 'stale'
    phase='envio'
    const attachment=target.sale_reply && target.sale_reply!=='changes'?null:planAttachment(result)
    if(attachment){
      if(!await isCurrent())return 'stale'
      try{
        // A segunda via preserva a validade, o código, o preço e os bytes do documento.
        const replay=attachment.action==='reenviar'
        const original=replay&&target.profile.quoteJourney&&target.profile.sentQuote
          ? (await db.query('SELECT * FROM crm.apitinho_original($1,$2,$3)',
            [rev,target.profile.quoteJourney,target.profile.sentQuote])).rows[0] : null
        if(replay&&!original)throw Error('Não há uma versão vigente para reenviar')
        const pricing=replay?[]:(await db.query('SELECT * FROM crm.apitinho_pricing($1)',[attachment.items.map(i=>i.name)])).rows
        const {items,caption,profile:priced}=finalizeQuote(attachment,pricing,calculateProduction,original?.plan.snapshot.items)
        if(!Array.isArray(items)||!items.length||items.length>3||items.some(item=>
          typeof item.name!=='string'||!item.name.trim()||!Number.isSafeInteger(item.cents)||item.cents<=0)||
          !Number.isSafeInteger(items.reduce((sum,item)=>sum+item.cents,0)))throw Error('Preço inválido')
        if(replay&&(priced.sentQuote!==target.profile.sentQuote||priced.quoteJourney!==target.profile.quoteJourney))
          throw Error('O escopo mudou. Gere uma nova versão.')
        const details={...priced,quoteJourney:priced.quoteJourney||randomUUID()}
        const plan=replay?original.plan:eventPlan(details,items,pricing,buildProduction)
        if(!plan.snapshot.startsAt||!plan.snapshot.endsAt||plan.snapshot.items.length!==items.length||!plan.snapshot.venue||!plan.snapshot.guests)throw Error('Confira os dados da produção')
        const code=replay?original.code:'AP-'+batch.id
        const document=replay?original.document:await quotePdf(details,items,code)
        result={...result,profile:details,reply:proposalCaption(caption,code),document,plan}
      }catch(err){
        // Keep the model's alternative response and the previous quote state.
        console.error('Falha no documento',err.code||err.name)
        result.trace.obstacle='pdf'
      }
    }
    if(stop.signal.aborted)return 'stale'
    const status=await record(rev,batch.id,result)
    const trace=result.trace||{}
    console.info('Apitinho',status,result.intent,result.document?'pdf':'texto',
      trace.manual||'-',trace.turns||0,trace.obstacle||'-',trace.sourceIds?.join(',')||'-')
    return status
  }catch(err){
    if(stop.signal.aborted)return 'stale'
    console.error('Falha no atendimento',phase,err.code||err.name)
    await heartbeat(phase)
    // Keep an explicit alert for a permanent failure or an unknown write
    // outcome. Never replay a model decision after an uncertain commit.
    return 'review'
  }finally{
    clearInterval(pulse)
  }
}

async function start() {
  await db.connect();
  const {rows:[lock]} = await db.query("SELECT pg_try_advisory_lock(hashtext('apitinho-test'),1) AS ok");
  if (!lock.ok) throw Error('Em uso');
  const health = createServer((req,res)=>res.writeHead(Date.now()-healthyAt<55_000 ? 200 : 503).end());
  health.listen(9090,'127.0.0.1');
  await heartbeat();
  const manual=readManual();
  const docs=collection(await readReferences(db),manual);
  console.info('Apitinho iniciado em teste restrito. Manual',manual.version,'Fichas',docs.length);
  let batch,rev,heldForReview,retryAt=0,syncAt=0;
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
    const {rows:[active]}=await db.query('SELECT revision FROM crm.apitinho_target');
    if (!active || active.revision!==rev) {
      batch=null; retryAt=0; rev=active?.revision;
    }
    if (!active) continue;
    const {rows}=await db.query('SELECT id::text AS id,sent_at,kind,transcript,fresh FROM crm.apitinho_messages m WHERE fresh ORDER BY m.id');
    const oldId=batch?.id;
    batch=nextBatch(rows,batch,Date.now());
    if (oldId!==batch?.id) retryAt=0;
    if (batch?.hasPendingAudio && Date.now()-batch.start>90_000 && Date.now()>retryAt) {
      await heartbeat('transcricao'); retryAt=Date.now()+15_000;
    }
    if (!batch?.ready || heldForReview===rev+':'+batch.id || Date.now()<retryAt || stop.signal.aborted) continue;
    // Fresh snapshot after the quiet period, scoped to the current conversation
    // and the last explicit memory reset. IDs remain strings (PostgreSQL bigint).
    const {rows:[target]}=await db.query(`
      SELECT a.*, (
        SELECT r.result FROM (
          SELECT id,result FROM crm.apitinho_sale_replies
          UNION ALL SELECT id,result FROM crm.apitinho_review_replies
          UNION ALL SELECT message_id,'awaiting_validation' FROM crm.apitinho_waiting_sale
        ) r
        JOIN crm.apitinho_messages w ON w.id=r.id WHERE w.fresh
        ORDER BY r.id DESC LIMIT 1
      ) AS sale_reply, (
        SELECT json_agg(m ORDER BY m.id::bigint) FROM (
          SELECT id::text AS id,sent_at,kind,transcript,direction,text,fresh
          FROM crm.apitinho_messages WHERE fresh AND sent_at>=a.memory_from
          UNION ALL
          (SELECT id::text AS id,sent_at,kind,transcript,direction,text,fresh
           FROM crm.apitinho_messages h
           WHERE NOT fresh AND h.sent_at>=a.memory_from AND nullif(trim(h.text),'') IS NOT NULL
           ORDER BY h.id DESC LIMIT 256)
        ) m
      ) AS messages
      FROM crm.apitinho_target a WHERE revision=$1 AND NOT EXISTS (
        SELECT FROM crm.apitinho_waiting_sale s JOIN crm.apitinho_messages m ON m.id=s.message_id
        WHERE m.fresh AND NOT s.timed_out
      )`,[rev]);
    if (!target?.messages) continue;
    const latest=nextBatch(target.messages,batch,Date.now());
    if (!latest?.ready || latest.id!==batch.id || stop.signal.aborted) continue;
    batch=latest;
    let references;
    try {
      references=await readReferences(db);
    } catch(err) {
      // No paid call and no reservation while the approved source is unreachable.
      console.error('Falha ao consultar referências',err.code||err.name);
      await heartbeat('ia');
      retryAt=Date.now()+20_000;
      continue;
    }
    const {rows:[slot]}=await db.query('SELECT crm.apitinho_reserve($1,$2) AS ok',[rev,batch.id]);
    if (!slot.ok) {
      // A new message or manual takeover can also invalidate the reservation.
      const {rows:[check]}=await db.query('SELECT revision,(SELECT max(id) FROM crm.apitinho_messages WHERE fresh) AS last FROM crm.apitinho_target');
      if (check?.revision===rev && String(check.last)===batch.id) { await heartbeat('limite'); retryAt=Date.now()+60_000; }
      continue;
    }
    const status=await runTurn(rev,batch,target,references);
    if(status==='processed')batch=null;
    else if(status==='review')heldForReview=rev+':'+batch.id;
    else if(status==='stale'){
      // Normally a newer message, a reset or a takeover invalidated this
      // result. If the database still sees the same turn, flag it for review.
      if(await stillCurrent(rev,batch.id)){
        await heartbeat('envio')
        heldForReview=rev+':'+batch.id
      }
    }
  }
  health.close();
  await db.end();
}
start().catch(offline);
