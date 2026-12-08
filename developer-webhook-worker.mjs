import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import {Pool} from 'pg';
import {openDestinationAuthorization,signingKey,signWebhook,webhookSecret} from './developer-contract.mjs';
import {postWebhook,WebhookDestinationError} from './developer-webhook-transport.mjs';

const delays=[60,300,1200,3600];
const maximumAttempts=delays.length+1;

export async function claimWebhookDeliveries(query,limit=6) {
  const lease=randomUUID();
  const {rows}=await query(
    `WITH stale AS (
       UPDATE crm_developer.deliveries SET status='failed',last_error='worker_interrupted',lease_until=NULL,lease_id=NULL
       WHERE status='sending' AND lease_until<=now() AND attempts>=$2
     ), selected AS (
       SELECT d.id FROM crm_developer.deliveries d JOIN crm_developer.subscriptions s ON s.id=d.subscription_id
       WHERE s.active AND s.revoked_at IS NULL AND d.attempts<$2
         AND ((d.status='pending' AND d.next_attempt_at<=now()) OR (d.status='sending' AND d.lease_until<=now()))
       ORDER BY d.next_attempt_at,d.id FOR UPDATE OF d SKIP LOCKED LIMIT $1
     ), claimed AS (
       UPDATE crm_developer.deliveries d SET status='sending',attempts=d.attempts+1,lease_until=now()+interval '1 minute',lease_id=$3
       FROM selected WHERE d.id=selected.id RETURNING d.id,d.subscription_id,d.attempts,d.payload,d.lease_id
     )
     SELECT c.*,s.url,s.authorization_ciphertext FROM claimed c JOIN crm_developer.subscriptions s ON s.id=c.subscription_id`,
    [limit,maximumAttempts,lease]
  );
  return rows;
}

export async function processWebhookDelivery(query,master,delivery,post=postWebhook) {
  const body=JSON.stringify(delivery.payload);
  const timestamp=String(Math.floor(Date.now()/1000));
  const secret=webhookSecret(master,'outgoing',delivery.subscription_id);
  const signature=signWebhook(secret,timestamp,delivery.id,body);
  let status=null,error=null;
  try {
    const authorization=delivery.authorization_ciphertext
      ? openDestinationAuthorization(master,delivery.subscription_id,delivery.authorization_ciphertext) : null;
    status=await post(delivery.url,body,{signature,timestamp,deliveryId:delivery.id,event:delivery.payload.event,authorization});
    if (!Number.isInteger(status) || status<200 || status>=300) error=Number.isInteger(status)?'http_'+status:'network_error';
  } catch (problem) {
    error=problem instanceof WebhookDestinationError?problem.code:problem.name==='AbortError'?'timeout':'network_error';
  }
  const nextStatus=!error?'delivered':delivery.attempts>=maximumAttempts?'failed':'pending';
  const delay=delays[delivery.attempts-1] ?? 0;
  await query(
    `UPDATE crm_developer.deliveries SET status=$3,last_status=$4,last_error=$5,lease_id=NULL,lease_until=NULL,
      delivered_at=CASE WHEN $3='delivered' THEN now() ELSE NULL END,
      next_attempt_at=now()+$6*interval '1 second'
     WHERE id=$1 AND lease_id=$2`,
    [delivery.id,delivery.lease_id,nextStatus,status,error,delay]
  );
}

async function prune(query) {
  await query('DELETE FROM crm_developer.request_receipts WHERE expires_at<=now()');
  await query("DELETE FROM crm_developer.deliveries WHERE created_at<now()-interval '30 days' AND (status<>'sending' OR lease_until<=now())");
}

async function run() {
  const master=signingKey((await readFile('/run/secrets/webhook_signing_key','utf8')).trim());
  if (!master) throw Error('Configuração de assinatura inválida.');
  const connectionString=(await readFile('/run/secrets/database_url','utf8')).trim();
  const pool=new Pool({connectionString,max:6,connectionTimeoutMillis:5000,statement_timeout:12000});
  const query=pool.query.bind(pool);
  let running=true,nextPrune=0;
  for (const signal of ['SIGTERM','SIGINT']) process.once(signal,()=>{running=false;});
  pool.on('error',error=>console.error('Conexão da fila encerrada:',error.code || error.name));
  try {
    while (running) {
      try {
        if (Date.now()>nextPrune) {
          await prune(query);
          nextPrune=Date.now()+60*60*1000;
        }
        const deliveries=await claimWebhookDeliveries(query);
        const results=await Promise.allSettled(deliveries.map(delivery=>processWebhookDelivery(query,master,delivery)));
        if (results.some(result=>result.status==='rejected')) console.error('Falha temporária ao registrar entregas.');
        if (!deliveries.length) await sleep(2400);
      } catch (error) {
        console.error('Fila de webhooks temporariamente indisponível:',error.code || error.name);
        await sleep(5000);
      }
    }
  } finally {
    await pool.end();
  }
}

if (import.meta.main) run().catch(error=>{
  console.error('Não foi possível iniciar a fila de webhooks:',error.code || error.name);
  process.exitCode=1;
});
