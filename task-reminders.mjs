import {createHash} from 'node:crypto';
import {normalizeTaskPushEndpoint, normalizeTaskPushSubscription, validTaskPushPublicKey} from './task-push-target.mjs';

const base = '/api/task-reminders';
const dueForOwner = `
  t.assignee_username=$1 AND t.completed_at IS NULL
  AND t.remind_at BETWEEN statement_timestamp() - interval '24 hours' AND statement_timestamp()
`;
const readJoin = `LEFT JOIN crm.task_reminder_reads r
  ON (r.task_id,r.username,r.remind_at)=(t.id,t.assignee_username,t.remind_at)`;

export async function listTaskAssignees(query, legacyUsers, currentUser) {
  const {rows} = await query(`SELECT email AS username, name FROM crm_auth.accounts ORDER BY lower(name), email`);
  const roster = new Map(rows.map(user => [user.username.toLowerCase(), user]));
  for (const username of [...legacyUsers, currentUser]) {
    if (!roster.has(username.toLowerCase())) roster.set(username.toLowerCase(), {username, name: username});
  }
  return [...roster.values()];
}

export async function resolveTaskAssignee(query, legacyUsers, value) {
  if (typeof value !== 'string' || !value || value.length > 254) return null;
  const username = value.trim().toLowerCase();
  const legacy = legacyUsers.find(user => user.toLowerCase() === username);
  if (legacy) return {username:legacy, name:legacy};
  const {rows:[registered]} = await query(
    'SELECT email AS username, name FROM crm_auth.accounts WHERE email=$1', [username]);
  return registered ?? null;
}

function taskReference(id, at) {
  if (!['number','string'].includes(typeof id) || !/^[1-9][0-9]{0,9}$/.test(String(id)) ||
      Number(id)>2147483647 || typeof at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(at) ||
      !Number.isFinite(Date.parse(at)) || new Date(at).toISOString() !== at) return null;
  return [Number(id),at];
}

export async function handleTaskReminders(req, res, {
  query, json, sameOrigin, readJson, username, sessionDigest, legacyUsers,
  publicKey = process.env.CRM_TASK_PUSH_PUBLIC_KEY,
}) {
  const url = new URL(req.url,'http://crm.local');
  if (url.pathname !== base && !url.pathname.startsWith(base + '/')) return false;
  const action = url.pathname.slice(base.length+1);
  const user = username(req);
  const send = (status, value) => { json(res, status, value); return true; };
  if (!user) return send(401,{error:'Acesso não autorizado.'});
  const key = validTaskPushPublicKey(publicKey) ? publicKey : null;
  if (req.method === 'GET') {
    if (!action) {
      const {rows} = await query(`SELECT t.id,t.title,t.remind_at,r.task_id IS NOT NULL AS read,
        count(*) FILTER (WHERE r.task_id IS NULL) OVER ()::int AS "unreadCount"
        FROM crm.commercial_tasks t ${readJoin} WHERE ${dueForOwner}
        ORDER BY (r.task_id IS NOT NULL), t.remind_at DESC, t.id DESC LIMIT 40`, [user]);
      const unreadCount = rows[0]?.unreadCount ?? 0;
      return send(200,{user,publicKey:key,unreadCount,items:rows.map(({unreadCount:unused,...row}) => row)});
    }
    if (action === 'assignees') return send(200,{user, items:await listTaskAssignees(query,legacyUsers,user)});
    const ref = taskReference(action,url.searchParams.get('at'));
    const recipient = createHash('sha256').update(user).digest('hex');
    if (!ref || url.searchParams.get('recipient') !== recipient) {
      return send(404,{error:'Lembrete não encontrado.'});
    }
    const {rows:[item]} = await query(`SELECT t.id,t.title,t.remind_at,r.task_id IS NOT NULL AS read
      FROM crm.commercial_tasks t ${readJoin} WHERE ${dueForOwner}
      AND t.id=$2 AND t.remind_at=$3`, [user,...ref]);
    return item ? send(200,item) : send(404,{error:'Lembrete não encontrado.'});
  }
  const methods = action === 'read' ? ['POST'] : action === 'subscription' ? ['PUT','DELETE'] : [];
  if (!methods.includes(req.method)) return send(405,{error:'Método inválido.'});
  if (req.headers['sec-fetch-site'] === 'cross-site' || !sameOrigin(req) ||
      !req.headers['content-type']?.startsWith('application/json')) {
    return send(403,{error:'Origem ou formato inválido.'});
  }
  if (action === 'subscription' && req.headers['x-crm-reminder-user'] !== encodeURIComponent(user)) {
    return send(409,{error:'A conta mudou. Abra os lembretes e tente novamente.'});
  }
  const body = await readJson(req,res,8192);
  if (body === undefined) return true;
  if (action === 'read') {
    const ref = taskReference(body?.id,body?.remind_at);
    if (!ref) return send(400,{error:'Lembrete inválido.'});
    await query(`INSERT INTO crm.task_reminder_reads(task_id,username,remind_at)
      SELECT t.id,t.assignee_username,t.remind_at FROM crm.commercial_tasks t WHERE ${dueForOwner}
      AND t.id=$2 AND t.remind_at=$3 ON CONFLICT DO NOTHING`,[user,...ref]);
    return send(200,{ok:true});
  }
  if (req.method === 'DELETE') {
    const endpoint = normalizeTaskPushEndpoint(body?.endpoint);
    if (!endpoint) return send(400,{error:'Inscrição inválida.'});
    await query('DELETE FROM crm.task_push_subscriptions WHERE endpoint=$1 AND username=$2',
      [endpoint,user]);
    return send(200,{ok:true});
  }
  if (!key) return send(503,{error:'As notificações no computador estão indisponíveis.'});
  const subscription = normalizeTaskPushSubscription(body);
  if (!subscription) return send(400,{error:'Inscrição inválida.'});
  const digest = sessionDigest(req);
  if (!digest) return send(401,{error:'Entre novamente no CRM para ativar as notificações.'});
  const {rowCount} = await query(`INSERT INTO crm.task_push_subscriptions AS saved
    (username,endpoint,subscription,session_digest,expires_at)
    SELECT $1,$2,$3::jsonb,digest,expires_at FROM crm_auth.sessions
    WHERE digest=$4 AND username=$1 AND expires_at > statement_timestamp()
    ON CONFLICT (endpoint) DO UPDATE SET
      username=EXCLUDED.username, subscription=EXCLUDED.subscription,
      session_digest=EXCLUDED.session_digest, expires_at=EXCLUDED.expires_at,
      created_at=CASE WHEN saved.username=EXCLUDED.username THEN saved.created_at ELSE statement_timestamp() END,
      updated_at=statement_timestamp()`, [user,subscription.endpoint,JSON.stringify(subscription),digest]);
  return rowCount ? send(200,{ok:true}) : send(401,{error:'Entre novamente no CRM para ativar as notificações.'});
}
