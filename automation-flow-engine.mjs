import {segmentHistorySql} from './commercial-history.mjs';
import {getAutomationEmailStatus, queueAutomationEmail} from './automation-email-outbox.mjs';
import {isAutomationEmail} from './automation-smtp.mjs';
import {getAutomationWhatsAppStatus, queueAutomationWhatsApp} from './automation-whatsapp.mjs';

const statuses = ['queued', 'waiting', 'retry'];
const stepTypes = ['wait', 'condition', 'task', 'update', 'whatsapp', 'email', 'end'];
const actions = ['draft', 'schedule', 'activate', 'run', 'pause', 'resume', 'delete'];
const units = {minutes: 60, hours: 3600, days: 86400};
const flowColumns = `id,name,status,trigger,steps,start_at AS "startAt",last_error AS "lastError",
  created_at AS "createdAt",updated_at AS "updatedAt"`;
const legacyListMarker = 'crm-apito/contact-segment/v1';

export class AutomationFlowError extends Error {
  constructor(message, status = 400, conflict) {
    super(message);
    this.status = status;
    if (conflict) this.conflict = conflict;
  }
}

function requireValue(ok, message, status) {
  if (!ok) throw new AutomationFlowError(message, status);
}

function text(value, limit, label) {
  if (value == null) return '';
  requireValue(typeof value === 'string' && value.length <= limit, `Confira ${label}.`);
  return value.trim();
}

function integer(value, minimum, maximum, label) {
  if (value == null || value === '') return undefined;
  requireValue(Number.isSafeInteger(value) && value >= minimum && value <= maximum, `Confira ${label}.`);
  return value;
}

function segmentKey(value) {
  if (value == null || value === '') return undefined;
  requireValue(typeof value === 'string' || Number.isSafeInteger(value), 'Selecione uma lista de contatos válida.');
  const id = String(value);
  requireValue(/^(?:lo-)?[1-9][0-9]{0,9}$/.test(id) &&
    Number(id.replace('lo-', '')) <= (id.startsWith('lo-') ? 4294967295 : 2147483647),
    'Selecione uma lista de contatos válida.');
  return id;
}

function position(item) {
  const coords = {};
  for (const key of ['x', 'y']) {
    if (Number.isFinite(item[key]) && Math.abs(item[key]) <= 10000) coords[key] = item[key];
  }
  return coords;
}

function normalizeFlow(body, strict) {
  requireValue(body && typeof body === 'object', 'Confira os dados da automação.');
  const name = text(body.name, 120, 'o nome da automação');
  requireValue(name, 'Dê um nome à automação.');
  const input = body.trigger ?? {};
  const event = input.event || 'created';
  requireValue(['created', 'stage', 'segment'].includes(event), 'Escolha um gatilho válido.');
  const trigger = {event, ...position(input)};
  const stage = text(input.stage, 120, 'a etapa do gatilho');
  const segmentId = segmentKey(input.segmentId);
  if (event === 'stage' && stage) trigger.stage = stage;
  if (segmentId) trigger.segmentId = segmentId;
  if (strict) {
    requireValue(event !== 'stage' || stage, 'Escolha a etapa que dispara a automação.');
    requireValue(event !== 'segment' || segmentId, 'Escolha uma lista para o gatilho de segmentação.');
  }
  requireValue(Array.isArray(body.steps) && body.steps.length <= 40, 'Use até 40 etapas por automação.');
  const steps = body.steps.map(step => {
    requireValue(step && typeof step.id === 'string' && /^[a-zA-Z0-9_-]{1,70}$/.test(step.id) &&
      stepTypes.includes(step.type), 'Há uma etapa inválida no fluxo.');
    const config = normalizeStep(step.type, step.config ?? {}, strict);
    const result = {id: step.id, type: step.type, config, ...position(step)};
    const links = step.type === 'condition' ? ['yes', 'no'] : step.type === 'end' ? [] : ['next'];
    for (const link of links) {
      if (step[link] === undefined) continue;
      requireValue(step[link] === null || typeof step[link] === 'string', 'Há uma conexão inválida entre etapas.');
      result[link] = step[link];
    }
    return result;
  });
  const indexes = new Map(steps.map((step, index) => [step.id, index]));
  requireValue(indexes.size === steps.length, 'Cada etapa deve ter um identificador único.');
  for (const [index, step] of steps.entries()) {
    for (const link of ['next', 'yes', 'no']) {
      if (typeof step[link] === 'string') {
        requireValue(indexes.get(step[link]) > index, 'Conecte cada etapa a uma etapa posterior do fluxo.');
      }
    }
  }
  if (strict) {
    requireValue(actionKeys(steps).length,
      'Conecte uma ação ao caminho do gatilho.');
  }
  return {name, trigger, steps};
}

function normalizeStep(type, input, strict) {
  if (type === 'wait') {
    const amount = integer(input.amount, 1, 525600, 'o tempo de espera');
    const unit = input.unit || 'days';
    requireValue(typeof unit === 'string' && Object.hasOwn(units, unit) &&
      (amount == null || amount * units[unit] <= units.days * 365),
      'Defina um tempo de espera de até 365 dias.');
    requireValue(!strict || amount != null, 'Defina o tempo de espera.');
    return {amount, unit};
  }
  if (type === 'condition') {
    const stage = text(input.stage, 120, 'a etapa da condição');
    const segmentId = segmentKey(input.segmentId);
    requireValue(!strict || stage || segmentId, 'Escolha uma etapa ou lista para a condição.');
    return {stage, segmentId};
  }
  if (type === 'task') {
    const title = text(input.title, 200, 'o título da tarefa');
    const responsible = text(input.responsible, 140, 'o responsável pela tarefa');
    const dueDays = integer(input.dueDays, 0, 365, 'o prazo da tarefa');
    requireValue(!strict || title, 'Preencha o título da tarefa.');
    return {title, responsible, dueDays};
  }
  if (type === 'update') {
    const nextAction = text(input.nextAction, 200, 'a próxima ação');
    const stage = text(input.stage, 120, 'a etapa de destino');
    requireValue(!strict || nextAction || stage, 'Defina uma próxima ação ou etapa de destino.');
    return {nextAction, stage};
  }
  if (type === 'whatsapp' || type === 'email') {
    const message = text(input.message, 4000, 'a mensagem');
    requireValue(!message.includes('\u0000') && (!strict || message), 'Preencha a mensagem.');
    if (type === 'whatsapp') return {message};
    const subject = text(input.subject, 200, 'o assunto');
    requireValue(!/[\r\n\u0000]/.test(subject) && (!strict || subject), 'Preencha o assunto do e-mail em uma linha.');
    return {subject, message};
  }
  return {};
}

function actionKeys(steps) {
  const keys = new Set();
  const reachable = new Set([0]);
  const indexes = new Map(steps.map((step, index) => [step.id, index]));
  for (const [index, step] of steps.entries()) {
    if (!reachable.has(index) || step.type === 'end') continue;
    if (step.type === 'task') keys.add('task');
    if (step.type === 'whatsapp' || step.type === 'email') keys.add(step.type);
    if (step.type === 'update' && step.config.nextAction) keys.add('next_action');
    if (step.type === 'update' && step.config.stage) keys.add('stage');
    if (step.type === 'condition') {
      reachable.add(indexes.get(step.yes));
      reachable.add(indexes.get(step.no));
    } else if (step.next !== null) {
      reachable.add(step.next === undefined ? index + 1 : indexes.get(step.next));
    }
  }
  return [...keys];
}

function triggerKey(trigger) {
  if (trigger.event === 'stage') return `stage:${trigger.stage}`;
  if (trigger.event === 'segment') return `segment:${trigger.segmentId}`;
  return 'created';
}

async function acquireClaims(client, flow) {
  const key = triggerKey(flow.trigger);
  const keys = actionKeys(flow.steps);
  const {rows: [existing]} = await client.query(`
    SELECT f.id,f.name FROM crm.automation_flow_claims c
    JOIN crm.automation_flows f ON f.id=c.flow_id
    WHERE c.trigger_key=$1 AND c.action_key=ANY($2::text[]) AND f.status='active' AND f.id<>$3
    ORDER BY f.id LIMIT 1`, [key, keys, flow.id]);
  let conflict = existing;
  const legacyActions = [keys.includes('next_action') && 'followup', keys.includes('email') && 'email'].filter(Boolean);
  if (!conflict && legacyActions.length && flow.trigger.event !== 'segment') {
    const {rows: [legacy]} = await client.query("SELECT to_regclass('crm.automation_rules') AS rules");
    if (legacy.rules) {
      const {rows: [rule]} = await client.query(`
        SELECT name FROM crm.automation_rules
        WHERE enabled AND template_key IS NULL AND action=ANY($2::text[]) AND event=$1 ORDER BY id LIMIT 1`,
      [flow.trigger.stage || 'created', legacyActions]);
      if (rule) conflict = {id: null, name: rule.name};
    }
  }
  if (conflict) throw new AutomationFlowError(
    `Já existe uma automação ativa com este gatilho e ação: “${conflict.name}”.`, 409, conflict);
  await client.query(`
    INSERT INTO crm.automation_flow_claims(flow_id,trigger_key,action_key)
    SELECT $1,$2,unnest($3::text[])`, [flow.id, key, keys]);
}

const transitionLock = client => client.query("SELECT pg_advisory_xact_lock(hashtext('crm-apito/automation-flow-transition'))");

async function currentFlow(client, id) {
  requireValue(Number.isSafeInteger(id) && id > 0 && id <= 2147483647, 'Automação inválida.');
  const {rows: [flow]} = await client.query(`
    SELECT ${flowColumns} FROM crm.automation_flows WHERE id=$1 AND status<>'deleted' FOR NO KEY UPDATE`, [id]);
  requireValue(flow, 'Automação não encontrada.', 404);
  return flow;
}

async function listCriteria(execute, id) {
  if (id.startsWith('lo-')) {
    const {rows: [list]} = await execute(`
      SELECT (convert_from(lo_get(m.oid),'UTF8')::jsonb)->'criteria' AS criteria
      FROM pg_largeobject_metadata m JOIN pg_description d ON d.objoid=m.oid
        AND d.classoid='pg_largeobject'::regclass AND d.objsubid=0
      WHERE m.oid=$1::oid AND m.lomowner=current_user::regrole AND d.description=$2`,
    [id.slice(3), legacyListMarker]);
    return list?.criteria;
  }
  const {rows: [table]} = await execute("SELECT to_regclass('crm.contact_segments') AS lists");
  if (!table.lists) return undefined;
  const {rows: [list]} = await execute('SELECT criteria FROM crm.contact_segments WHERE id=$1', [id]);
  return list?.criteria;
}

async function resolveSegments(execute, flow) {
  const criteria = new Map();
  const configs = [flow.trigger, ...flow.steps.filter(step => step.type === 'condition').map(step => step.config)];
  for (const config of configs) {
    if (!config.segmentId) continue;
    if (!criteria.has(config.segmentId)) criteria.set(config.segmentId, await listCriteria(execute, config.segmentId));
    requireValue(criteria.get(config.segmentId), 'Uma das listas de contatos selecionadas não está mais disponível.');
    config.segmentCriteria = criteria.get(config.segmentId);
  }
  return flow;
}

export async function listAutomationFlows({query}) {
  const {rows} = await query(`SELECT ${flowColumns} FROM crm.automation_flows
    WHERE status<>'deleted' ORDER BY updated_at DESC,id DESC`);
  return rows;
}

export async function listAutomationFlowRuns({query}) {
  const {rows} = await query(`SELECT r.id,r.flow_id AS "flowId",f.name AS "flowName",
    r.deal_id AS "dealId",r.status,r.created_at AS "createdAt",r.updated_at AS "updatedAt",r.error
    FROM crm.automation_flow_runs r JOIN crm.automation_flows f ON f.id=r.flow_id
    ORDER BY r.id DESC LIMIT 30`);
  return rows;
}

export async function saveAutomationFlow({transaction}, body, {id, actor, action = 'draft'} = {}) {
  requireValue(['draft', 'schedule', 'activate', 'run', 'resume'].includes(action), 'Ação inválida para salvar o fluxo.');
  const edited = normalizeFlow(body, action !== 'draft');
  return transaction(async client => {
    await transitionLock(client);
    const old = id == null ? null : await currentFlow(client, id);
    requireValue(old?.status !== 'active', 'Pause a automação antes de editar o fluxo.', 409);
    const execute = client.query.bind(client);
    if (action !== 'draft') await resolveSegments(execute, edited);
    const values = [edited.name, JSON.stringify(edited.trigger), JSON.stringify(edited.steps)];
    const {rows: [flow]} = old
      ? await execute(`UPDATE crm.automation_flows
        SET name=$1,trigger=$2,steps=$3,updated_at=NOW(),last_error=NULL,
          status=CASE WHEN status='scheduled' THEN 'draft' ELSE status END,
          start_at=NULL,next_check_at=NULL
        WHERE id=$4 RETURNING ${flowColumns}`, [...values, id])
      : await execute(`INSERT INTO crm.automation_flows(name,trigger,steps,created_by)
        VALUES ($1,$2,$3,$4) RETURNING ${flowColumns}`, [...values, actor || 'CRM Apito']);
    return action === 'draft' ? flow : applyAction(client, flow, action, body.startAt);
  });
}

export async function changeAutomationFlow({transaction}, id, action, {startAt} = {}) {
  requireValue(actions.includes(action) && action !== 'draft', 'Escolha uma ação válida para a automação.');
  return transaction(async client => {
    await transitionLock(client);
    const flow = await currentFlow(client, id);
    if (['activate', 'schedule', 'run', 'resume'].includes(action) && flow.status !== 'active') {
      const edited = normalizeFlow(flow, true);
      await resolveSegments(client.query.bind(client), edited);
      flow.trigger = edited.trigger;
      flow.steps = edited.steps;
      await client.query('UPDATE crm.automation_flows SET trigger=$2,steps=$3 WHERE id=$1',
        [id, JSON.stringify(flow.trigger), JSON.stringify(flow.steps)]);
    }
    return applyAction(client, flow, action, startAt);
  });
}

async function applyAction(client, flow, action, startAt) {
  if (action === 'delete') {
    requireValue(flow.status !== 'active', 'Pause a automação antes de excluir.', 409);
    await client.query(`UPDATE crm.automation_flow_runs SET status='cancelled',updated_at=NOW()
      WHERE flow_id=$1 AND status=ANY($2::text[])`, [flow.id, statuses]);
    return setFlowStatus(client, flow, 'deleted');
  }
  if (action === 'pause') {
    if (flow.status === 'paused') return flow;
    requireValue(['active', 'scheduled'].includes(flow.status), 'Somente automações ativas ou programadas podem ser pausadas.', 409);
    await client.query('DELETE FROM crm.automation_flow_claims WHERE flow_id=$1', [flow.id]);
    return setFlowStatus(client, flow, 'paused', flow.startAt);
  }
  if (flow.status === 'active') {
    requireValue(action !== 'schedule', 'Pause a automação antes de programar outro início.', 409);
    return flow;
  }
  if (action === 'schedule') {
    const when = typeof startAt === 'string' ? new Date(startAt) : null;
    requireValue(when && Number.isFinite(+when) && +when > Date.now(), 'Informe uma data e hora futuras para programar.');
    return setFlowStatus(client, flow, 'scheduled', when, when);
  }
  if (action === 'resume') {
    requireValue(flow.status === 'paused', 'Somente automações pausadas podem ser retomadas.', 409);
    if (flow.startAt && +new Date(flow.startAt) > Date.now()) {
      return setFlowStatus(client, flow, 'scheduled', flow.startAt, flow.startAt);
    }
  }
  const active = await activateFlow(client, flow);
  if (action === 'run' || (action === 'resume' && flow.startAt)) await enqueueCurrentDeals(client, active);
  return active;
}

async function setFlowStatus(client, flow, status, startAt = null, nextCheckAt = null) {
  const {rows: [row]} = await client.query(`UPDATE crm.automation_flows
    SET status=$2,start_at=$3,next_check_at=$4,last_error=NULL,updated_at=NOW()
    WHERE id=$1 RETURNING ${flowColumns}`, [flow.id, status, startAt, nextCheckAt]);
  return row;
}

async function activateFlow(client, flow) {
  await acquireClaims(client, flow);
  return setFlowStatus(client, flow, 'active');
}

async function enqueueCurrentDeals(client, flow) {
  await client.query(`INSERT INTO crm.automation_flow_runs(flow_id,deal_id,trigger,steps)
    SELECT $1,d.id,$2,$3 FROM crm.deals d
    WHERE ($4::text IS NULL OR d.stage=$4) AND ($5::boolean IS FALSE OR d.contact IS NOT NULL)`,
  [flow.id, JSON.stringify(flow.trigger), JSON.stringify(flow.steps), flow.trigger.stage || null,
    Boolean(flow.trigger.segmentId)]);
}

function needsEvidence(rule) {
  return Boolean(rule.kind || rule.origin || rule.from || rule.to);
}

function profileMatches(rule, person) {
  const hasEmail = Boolean(person.email?.trim());
  const hasPhone = Boolean(person.phone?.trim());
  if (rule.profile === 'both') return hasEmail && hasPhone;
  if (rule.profile === 'email') return hasEmail;
  if (rule.profile === 'phone') return hasPhone;
  if (rule.profile === 'company') return Boolean(person.company);
  return true;
}

async function segmentMatches(execute, contactId, criteria) {
  if (!contactId || !criteria) return false;
  const {rows: [person]} = await execute('SELECT company,email,phone FROM brain.contacts WHERE id=$1', [contactId]);
  if (!person) return false;
  const rules = Array.isArray(criteria.groups) ? criteria.groups : [criteria];
  const usable = rules.filter(rule => profileMatches(rule, person));
  const requireAll = criteria.mode === 'all';
  if (!usable.length || (requireAll && usable.length !== rules.length)) return false;
  if (!requireAll && usable.some(rule => !needsEvidence(rule))) return true;
  const events = [];
  const origins = usable.filter(needsEvidence).map(rule => rule.origin);
  if (origins.includes('CRM Apito') || origins.some(origin => !origin)) {
    const {rows} = await execute(`
      SELECT 'CRM Apito' AS origin,e.kind,to_char(h.occurred_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS day
      FROM crm.deals d LEFT JOIN crm.deal_stage_history h ON h.deal_id=d.id
      CROSS JOIN LATERAL (VALUES
        (CASE WHEN h.created OR h.deal_id IS NULL THEN 'created' END),
        (CASE coalesce(h.stage,d.stage) WHEN 'Ganho' THEN 'won' WHEN 'Clientes' THEN 'won'
          WHEN 'Perdido' THEN 'lost' WHEN 'Orçamento aprovado' THEN 'approved' END)
      ) e(kind) WHERE d.contact=$1 AND e.kind IS NOT NULL`, [contactId]);
    events.push(...rows);
  }
  if (origins.some(origin => origin !== 'CRM Apito')) {
    const {rows: [sources]} = await execute(`
      SELECT to_regclass('crm_enrichment.meeventos_crosswalk') IS NOT NULL
        AND to_regclass('crm_enrichment.crm_contact_sources') IS NOT NULL
        AND to_regclass('kommo_import.records') IS NOT NULL AS available`);
    if (sources.available) {
      const {rows} = await execute(`SELECT origin,kind,day FROM (${segmentHistorySql}) evidence WHERE contact_id=$1`, [contactId]);
      events.push(...rows);
    }
  }
  const matches = rule => !needsEvidence(rule) || events.some(event =>
    (!rule.kind || event.kind === rule.kind) && (!rule.origin || event.origin === rule.origin) &&
    (!rule.from || event.day && event.day >= rule.from) && (!rule.to || event.day && event.day <= rule.to));
  return requireAll ? usable.every(matches) : usable.some(matches);
}

async function conditionMatches(execute, deal, config) {
  if (config.stage && config.stage !== deal.stage) return false;
  return !config.segmentId || segmentMatches(execute, deal.contact, config.segmentCriteria);
}

function stepAfter(steps, index, branch) {
  const step = steps[index];
  if (step.type === 'end') return -1;
  if (step.type === 'condition' && !step[branch]) return -1;
  if (step.next === null) return -1;
  const target = step.type === 'condition' ? step[branch] : step.next;
  return target === undefined ? index + 1 : steps.findIndex(candidate => candidate.id === target);
}

export async function simulateAutomationFlow({query}, body, {dealId} = {}) {
  const flow = normalizeFlow(body, true);
  await resolveSegments(query, flow);
  if (dealId == null || dealId === '') {
    return {matched: null, steps: flow.steps.map(({id,type}) => ({id,type})), dealId: null};
  }
  const reference = typeof dealId === 'string' && /^[1-9][0-9]*$/.test(dealId) ? Number(dealId) : dealId;
  const id = integer(reference, 1, 2147483647, 'a oportunidade');
  const {rows: [deal]} = await query('SELECT id,stage,contact,company FROM crm.deals WHERE id=$1', [id]);
  requireValue(deal, 'Oportunidade não encontrada.', 404);
  const matched = await conditionMatches(query, deal, flow.trigger);
  const steps = [];
  for (let index = matched ? 0 : -1; index >= 0 && index < flow.steps.length;) {
    const {id,type,config} = flow.steps[index];
    const outcome = type === 'condition' ? await conditionMatches(query, deal, config) ? 'yes' : 'no' : undefined;
    steps.push({id,type,outcome});
    if (type === 'update' && config.stage) deal.stage = config.stage;
    index = stepAfter(flow.steps, index, outcome);
  }
  return {matched, steps, dealId: deal.id};
}

async function activateDueFlow(client) {
  await transitionLock(client);
  const {rows: [flow]} = await client.query(`
    SELECT ${flowColumns} FROM crm.automation_flows
    WHERE status='scheduled' AND next_check_at<=NOW()
    ORDER BY next_check_at,id LIMIT 1 FOR NO KEY UPDATE SKIP LOCKED`);
  if (!flow) return false;
  await client.query('SAVEPOINT automation_flow_activation');
  try {
    const active = await activateFlow(client, flow);
    await enqueueCurrentDeals(client, active);
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT automation_flow_activation');
    const message = error instanceof AutomationFlowError ? error.message :
      'O início programado será tentado novamente.';
    await client.query(`UPDATE crm.automation_flows
      SET last_error=$2,next_check_at=NOW()+INTERVAL '1 minute',updated_at=NOW() WHERE id=$1`,
    [flow.id, message]);
  }
  await client.query('RELEASE SAVEPOINT automation_flow_activation');
  return true;
}

async function finishRun(client, run, status, error = null) {
  await client.query(`UPDATE crm.automation_flow_runs SET status=$2,error=$3,attempts=0,updated_at=NOW() WHERE id=$1`,
    [run.id, status, error]);
}

async function advanceRun(client, run, next, seconds = 0) {
  if (!seconds && (next < 0 || next >= run.steps.length)) return finishRun(client, run, 'done');
  // A terminal wait must still appear as pending until its deadline.
  await client.query(`UPDATE crm.automation_flow_runs
    SET step_index=$2,status=$3,due_at=NOW()+$4::integer*INTERVAL '1 second',attempts=0,error=NULL,updated_at=NOW()
    WHERE id=$1`, [run.id, next < 0 ? run.steps.length : next, seconds ? 'waiting' : 'queued', seconds]);
}

function formatMessage(template, fields) {
  return template.replace(/\{\{\s*(contato|negocio|empresa)\s*\}\}/gi,
    (_, name) => fields[name.toLowerCase()] ?? '').trim();
}

async function messageDelivery(client, run, deal, type, config) {
  const execute = client.query.bind(client);
  const key = {runId:run.id, stepIndex:run.step_index};
  const prior = type === 'email' ? await getAutomationEmailStatus(execute, key) :
    await getAutomationWhatsAppStatus(execute, key);
  if (prior) return prior;
  if (!deal.contact) return {status:'skipped', error:'O negócio está sem um contato vinculado.'};
  const {rows:[contact]} = await execute(`
    SELECT p.name AS contato,p.email,p.phone,d.name AS negocio,c.name AS empresa
    FROM brain.contacts p CROSS JOIN crm.deals d LEFT JOIN brain.companies c ON c.id=COALESCE(d.company,p.company)
    WHERE p.id=$1 AND d.id=$2`, [deal.contact,deal.id]);
  if (!contact) return {status:'skipped', error:'O contato vinculado está indisponível.'};
  const message = formatMessage(config.message, contact);
  if (!message || message.length > 4000) {
    return {status:'skipped', error:'A mensagem com os dados do contato precisa ter até 4.000 caracteres.'};
  }
  if (type === 'whatsapp') return queueAutomationWhatsApp(client, {
    ...key, contactId:deal.contact, phone:contact.phone, message, actor:run.created_by,
  });
  const recipient = contact.email?.trim();
  if (!isAutomationEmail(recipient)) return {status:'skipped', error:'O contato está sem um endereço de e-mail válido.'};
  const subject = formatMessage(config.subject, contact).replace(/[\r\n]+/g,' ');
  if (!subject || subject.length > 200) {
    return {status:'skipped', error:'O assunto com os dados do contato precisa ter até 200 caracteres.'};
  }
  return queueAutomationEmail(execute, {...key, contactId:deal.contact, recipient, subject, message});
}

async function runMessageStep(client, run, deal, type, config, next) {
  const result = await messageDelivery(client, run, deal, type, config);
  const channel = type === 'email' ? 'e-mail' : 'WhatsApp';
  if (result.status === 'sent' || result.status === 'accepted') return advanceRun(client, run, next);
  const pending = {
    queued:`Aguardando envio por ${channel}.`,
    sending:`Envio por ${channel} em andamento.`,
    retry:`Nova tentativa de envio por ${channel} programada.`,
    disconnected:'Aguardando a conexão do WhatsApp no CRM.',
  };
  if (Object.hasOwn(pending, result.status)) {
    await client.query(`UPDATE crm.automation_flow_runs SET status='waiting',error=$2,
      due_at=NOW()+INTERVAL '20 seconds',updated_at=NOW() WHERE id=$1`,
    [run.id, result.error || pending[result.status]]);
    return;
  }
  const fallback = result.status === 'unknown' ? `O ${channel} não confirmou o envio. Confira o histórico do canal.` :
    `Não foi possível enviar por ${channel}.`;
  return finishRun(client, run, 'skipped', result.error || fallback);
}

async function processStep(client, run) {
  if (run.step_index >= run.steps.length) return finishRun(client, run, 'done');
  const execute = client.query.bind(client);
  const {rows: [deal]} = await execute('SELECT id,stage,contact,company FROM crm.deals WHERE id=$1 FOR NO KEY UPDATE',
    [run.deal_id]);
  if (!deal) return finishRun(client, run, 'skipped', 'A oportunidade foi excluída.');
  if (run.step_index === 0 && run.status !== 'waiting' && run.trigger.segmentId &&
      !await segmentMatches(execute, deal.contact, run.trigger.segmentCriteria)) {
    return finishRun(client, run, 'skipped', 'O contato não atende à segmentação.');
  }
  const {type, config} = run.steps[run.step_index];
  if (type === 'condition') {
    const branch = await conditionMatches(execute, deal, config) ? 'yes' : 'no';
    return advanceRun(client, run, stepAfter(run.steps, run.step_index, branch));
  }
  const next = stepAfter(run.steps, run.step_index);
  if (type === 'wait') return advanceRun(client, run, next, config.amount * units[config.unit]);
  if (type === 'whatsapp' || type === 'email') return runMessageStep(client, run, deal, type, config, next);
  if (type === 'task') {
    await execute(`INSERT INTO crm.commercial_tasks(title,kind,responsible,due_on,deal_id,contact_id,company_id,created_by)
      VALUES ($1,'task',$2,(CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date+$3::integer,$4,$5,$6,$7)`,
    [config.title, config.responsible || run.created_by, config.dueDays ?? 0, deal.id, deal.contact, deal.company, run.created_by]);
  } else if (type === 'update') {
    await execute("SET LOCAL crm.automation_flow_step='on'");
    await execute(`UPDATE crm.deals SET next_action=COALESCE($2,next_action),stage=COALESCE($3,stage) WHERE id=$1`,
      [deal.id, config.nextAction || null, config.stage || null]);
  }
  return advanceRun(client, run, next);
}

async function processDueRun(client) {
  const {rows: [run]} = await client.query(`SELECT r.*,f.created_by FROM crm.automation_flow_runs r
    JOIN crm.automation_flows f ON f.id=r.flow_id
    WHERE f.status='active' AND r.status IN ('queued','waiting','retry') AND r.due_at<=NOW()
    ORDER BY r.due_at,r.id LIMIT 1 FOR NO KEY UPDATE OF f,r SKIP LOCKED`);
  if (!run) return false;
  await client.query('SAVEPOINT automation_flow_step');
  try {
    await processStep(client, run);
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT automation_flow_step');
    const code = /^[A-Z0-9]{5}$/.test(error.code) ? ` (${error.code})` : '';
    const delay = Math.min(3600, 15 * 2 ** Math.min(run.attempts, 8));
    await client.query(`UPDATE crm.automation_flow_runs
      SET status='retry',attempts=least(attempts,999)+1,error=$2,
        due_at=NOW()+$3::integer*INTERVAL '1 second',updated_at=NOW() WHERE id=$1`,
    [run.id, `Falha ao executar a etapa${code}. Uma nova tentativa foi programada.`, delay]);
  }
  await client.query('RELEASE SAVEPOINT automation_flow_step');
  return true;
}

export async function runAutomationWork({transaction}, {limit = 20} = {}) {
  const maximum = integer(limit, 1, 100, 'o limite de processamento') ?? 20;
  let activated = 0;
  let steps = 0;
  while (activated < maximum && await transaction(activateDueFlow)) activated += 1;
  while (steps < maximum && await transaction(processDueRun)) steps += 1;
  return {activated, steps};
}
