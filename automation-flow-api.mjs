import {AutomationFlowError, changeAutomationFlow, listAutomationFlowRuns, listAutomationFlows, saveAutomationFlow, simulateAutomationFlow} from './automation-flow-engine.mjs';
import {listContactSegments} from './contact-segments.mjs';

const route = /^\/api\/automation-flows(?:\/(simulate|[1-9]\d*)(\/action)?)?$/;
const stageLabels = {'Prospecção':'Entrada', 'Em contato':'Em negociação', 'Proposta':'Orçamento enviado', 'Perdido':'Perda'};
const saveActions = ['draft', 'schedule', 'activate', 'run'];
const flowActions = ['schedule', 'activate', 'run', 'pause', 'resume'];

function validStages(body, stages) {
  const selected = [body.trigger?.stage];
  if (Array.isArray(body.steps)) selected.push(...body.steps.map(step => step?.config?.stage));
  return selected.every(stage => stage == null || stage === '' || stages.includes(stage));
}

export async function handleAutomationFlows(req, res, {
  query, transaction, json, readJson, sameOrigin, username, stages,
}) {
  const match = route.exec(req.url.split('?', 1)[0]);
  if (!match) return false;

  const [, selection, actionPath] = match;
  const simulate = selection === 'simulate' && !actionPath;
  const id = selection && !simulate ? Number(selection) : undefined;
  const db = {query, transaction};
  const actor = username(req);
  try {
    if (id !== undefined && (!Number.isSafeInteger(id) || id > 2147483647)) {
      json(res, 404, {error:'Automação não encontrada.'});
    } else if (req.method === 'GET' && !selection) {
      const [flows, runs, segments] = await Promise.all([
        listAutomationFlows(db), listAutomationFlowRuns(db), listContactSegments(query),
      ]);
      json(res, 200, {flows, runs, segments: segments.map(({id, name}) => ({id, name})),
        stages: stages.map(value => ({value, label: stageLabels[value] ?? value}))});
    } else if (req.method === 'DELETE' && id && !actionPath) {
      if (!sameOrigin(req)) json(res, 403, {error:'Origem inválida.'});
      else {
        await changeAutomationFlow(db, id, 'delete', {actor});
        json(res, 200, {deleted:true});
      }
    } else if ((req.method === 'POST' && (!selection || simulate || actionPath)) ||
      (req.method === 'PUT' && id && !actionPath)) {
      if (!sameOrigin(req) || !req.headers['content-type']?.startsWith('application/json')) {
        json(res, 403, {error:'Origem ou formato inválido.'});
        return true;
      }
      const body = await readJson(req, res);
      if (body === undefined) return true;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        json(res, 400, {error:'Confira os dados da automação.'});
      } else if (!actionPath && !validStages(body, stages)) {
        json(res, 400, {error:'Escolha uma etapa válida do funil.'});
      } else if (simulate) {
        json(res, 200, await simulateAutomationFlow(db, body, {dealId:body.dealId}));
      } else if (actionPath && flowActions.includes(body.action)) {
        json(res, 200, await changeAutomationFlow(db, id, body.action, {startAt:body.startAt, actor}));
      } else if (!actionPath && saveActions.includes(body.action ?? 'draft')) {
        const row = await saveAutomationFlow(db, body, {id, actor, action:body.action ?? 'draft'});
        json(res, id ? 200 : 201, row);
      } else {
        json(res, 400, {error:'Escolha uma ação válida.'});
      }
    } else {
      json(res, 405, {error:'Método inválido.'});
    }
  } catch (error) {
    if (!(error instanceof AutomationFlowError)) throw error;
    json(res, error.status, {error:error.message, ...(error.conflict ? {conflict:error.conflict} : {})});
  }
  return true;
}
