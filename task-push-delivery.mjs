import {createECDH, createHash} from 'node:crypto';
import {normalizeTaskPushSubscription, validTaskPushPublicKey} from './task-push-target.mjs';

const deliveryLifetime = 86_400;
const attemptLimit = 5;
const providerTimeout = 7_000;
const eligible = `t.completed_at IS NULL AND t.remind_at <= statement_timestamp()
  AND t.remind_at > statement_timestamp() - interval '24 hours'
  AND s.created_at <= greatest(t.remind_at,t.created_at) AND s.expires_at > statement_timestamp()`;

export function createTaskPushTransport(config, {webPush, fetcher = fetch}) {
  const {publicKey, privateKey, subject} = config;
  const keyPair = createECDH('prime256v1');
  try {
    if (!validTaskPushPublicKey(publicKey) || !/^[A-Za-z0-9_-]{43}$/.test(privateKey) ||
        typeof subject !== 'string' || subject.length > 254 || !/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(subject)) throw Error();
    keyPair.setPrivateKey(Buffer.from(privateKey,'base64url'));
    if (keyPair.getPublicKey().toString('base64url') !== publicKey) throw Error();
  } catch {
    throw Error('Confira as chaves Web Push e o contato do serviço de lembretes.');
  }
  return async (storedSubscription, notice) => {
    const subscription = normalizeTaskPushSubscription(storedSubscription);
    if (!subscription) return {status:400};
    const elapsed = Math.max(0, Math.floor((Date.now()-Date.parse(notice.remind_at))/1000));
    const topic = createHash('sha256').update(JSON.stringify(notice)).digest('base64url').slice(0,32);
    const message = webPush.generateRequestDetails(subscription, JSON.stringify(notice), {
      vapidDetails:{subject,publicKey,privateKey}, TTL:Math.max(0, deliveryLifetime-elapsed), topic,
    });
    const response = await fetcher(subscription.endpoint, {
      method:'POST', headers:message.headers, body:message.body, redirect:'error',
      signal:AbortSignal.timeout(providerTimeout),
    });
    const retryAfter = response.headers.get('retry-after');
    await response.body?.cancel().catch(() => {});
    return {status:response.status, retryAfter};
  };
}

async function enqueueDueDeliveries(query) {
  await query(`
    INSERT INTO crm.task_push_deliveries(task_id,subscription_id,remind_at,status,attempts,next_attempt_at)
    SELECT t.id,s.id,t.remind_at,'pending',0,statement_timestamp()
    FROM crm.commercial_tasks t JOIN crm.task_push_subscriptions s ON s.username=t.assignee_username
    WHERE ${eligible} AND NOT EXISTS (
      SELECT FROM crm.task_push_deliveries d WHERE (d.task_id,d.subscription_id,d.remind_at)=(t.id,s.id,t.remind_at)
    )
    ORDER BY t.remind_at,s.id,t.id LIMIT 100
    ON CONFLICT (task_id,subscription_id,remind_at) DO NOTHING`);
}

async function claimDelivery(query) {
  const {rows:[claim]} = await query(`
    WITH next_delivery AS (
      SELECT d.task_id,d.subscription_id,d.remind_at
      FROM crm.task_push_deliveries d
      JOIN crm.commercial_tasks t ON t.id=d.task_id AND t.remind_at=d.remind_at
      JOIN crm.task_push_subscriptions s ON s.id=d.subscription_id AND s.username=t.assignee_username
      WHERE d.status='pending' AND d.next_attempt_at<=statement_timestamp() AND ${eligible}
      ORDER BY d.next_attempt_at,d.task_id,d.subscription_id
      LIMIT 1 FOR UPDATE OF d SKIP LOCKED
    )
    UPDATE crm.task_push_deliveries d
    SET status='sending', attempts=d.attempts+1, claim_until=statement_timestamp()+interval '1 minute'
    FROM next_delivery n WHERE (d.task_id,d.subscription_id,d.remind_at)=(n.task_id,n.subscription_id,n.remind_at)
    RETURNING d.task_id,d.subscription_id,d.remind_at,d.attempts`);
  return claim;
}

function backoffSeconds(retryAfter, attempts) {
  if (retryAfter) {
    const seconds = /^\d+$/.test(retryAfter) ? Number(retryAfter) : Math.ceil((Date.parse(retryAfter)-Date.now())/1000);
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(deliveryLifetime, seconds);
  }
  return 30 * 2 ** (attempts-1);
}

async function dispatchDelivery(query, send, {task_id, subscription_id, remind_at, attempts}) {
  const key = [task_id,subscription_id,remind_at];
  const {rows:[recipient]} = await query(`
    SELECT s.subscription,s.username,s.updated_at::text AS revision
    FROM crm.commercial_tasks t JOIN crm.task_push_subscriptions s ON s.username=t.assignee_username
    WHERE t.id=$1 AND s.id=$2 AND t.remind_at=$3 AND ${eligible}`,key);
  let result;
  if (recipient) {
    const recipientHash = createHash('sha256').update(recipient.username).digest('hex');
    // A timeout may follow delivery, so retry only a response that explicitly rejected admission.
    try { result = await send(recipient.subscription,{id:task_id,remind_at:new Date(remind_at).toISOString(),recipient:recipientHash}); }
    catch { result = undefined; }
    if (result?.status === 404 || result?.status === 410) {
      await query(`DELETE FROM crm.task_push_subscriptions WHERE id=$1 AND updated_at=$2::timestamptz`,
        [subscription_id,recipient.revision]);
    }
  }
  const accepted = result?.status >= 200 && result?.status < 300;
  const wait = result?.status === 429 && attempts < attemptLimit ? backoffSeconds(result.retryAfter, attempts) : 0;
  await query(`
    UPDATE crm.task_push_deliveries SET status=$5, claim_until=NULL,
      next_attempt_at=statement_timestamp()+$6::integer*interval '1 second'
    WHERE (task_id,subscription_id,remind_at)=($1,$2,$3) AND status='sending' AND attempts=$4`,
  [...key,attempts,accepted ? 'sent' : wait ? 'pending' : 'failed',wait]);
}

export async function runTaskPushWork({query, send, signal}) {
  // Interrupted sends have an unknown result. Recording failure prevents a second desktop alert.
  await query(`UPDATE crm.task_push_deliveries SET status='failed', claim_until=NULL
    WHERE status='sending' AND claim_until<=statement_timestamp()`);
  await enqueueDueDeliveries(query);
  for (let index=0; index<8 && !signal?.aborted; index++) {
    const claim = await claimDelivery(query);
    if (!claim) break;
    await dispatchDelivery(query, send, claim);
  }
}
