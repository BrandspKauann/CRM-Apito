import {createHash, timingSafeEqual} from 'node:crypto';
import {
  claimConnectorJob, getAuthorizedXml, getDraftIssues, issueDraft, NfseIssuanceError,
  readIssuanceOptions, reconcileDraft, reportConnectorJob,
} from './nfse-issuance.mjs';

const defaults = {
  issuerTaxId: '12.401.276/0001-60',
  nbs: '125022000',
  taxCode: '12.13.01',
  portalUrl: 'https://www.nfse.gov.br/EmissorNacional/Login?ReturnUrl=%2femissornacional',
};
const maximumAmountCents = 9_999_999_999_999;
const table = 'crm_fiscal.nfse_drafts';
const fields = `id, operation_event_id AS "eventId", customer_name AS "customerName", customer_tax_id AS "customerTaxId",
  service_municipality AS "serviceMunicipality", municipal_tax_code AS "municipalTaxCode",
  competence, description, amount_cents::double precision AS "amountCents", nbs, tax_code AS "taxCode",
  revision, created_at AS "createdAt", updated_at AS "updatedAt"`;

class DraftInputError extends Error {}

function canPrepareInvoices(user) {
  if (!user) return false;
  const additionalUsers = (process.env.CRM_NFSE_USERS || '').split(',');
  return [process.env.CRM_ADMIN_USER, 'contato@apitodemestre.com.br', ...additionalUsers]
    .some(account => account?.trim().toLowerCase() === user.toLowerCase());
}

function textField(value, label, maxLength, {optional = false, multiline = false} = {}) {
  if (optional && value == null) return '';
  if (typeof value !== 'string') throw new DraftInputError(`Informe ${label}.`);
  const field = value.replace(/\r\n?/g, '\n').trim();
  const controlCharacters = multiline ? /[\x00-\x08\x0B-\x1F\x7F]/ : /[\x00-\x1F\x7F]/;
  if ((!field && !optional) || field.length > maxLength || controlCharacters.test(field)) {
    throw new DraftInputError(`Confira ${label}. O limite é de ${maxLength} caracteres.`);
  }
  return field;
}

function draftFields(body) {
  const customerName = textField(body?.customerName, 'o nome do tomador', 150);
  const customerTaxId = textField(body?.customerTaxId, 'o CPF ou CNPJ do tomador', 25)
    .toUpperCase().replace(/[.\/\s-]/g, '');
  if (!/^(?:\d{11}|[A-Z0-9]{12}\d{2})$/.test(customerTaxId)) {
    throw new DraftInputError('Informe CPF com 11 dígitos ou CNPJ com 14 caracteres.');
  }
  const serviceMunicipality = textField(body?.serviceMunicipality, 'o município da prestação', 120);
  const municipalTaxCode = textField(body?.municipalTaxCode, 'o código de tributação municipal', 40, {optional:true});
  const competence = body?.competence;
  const date = typeof competence === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(competence)
    ? new Date(competence + 'T00:00:00Z') : null;
  if (!date || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== competence) {
    throw new DraftInputError('Informe uma data de competência válida.');
  }
  const description = textField(body.description, 'a descrição do serviço', 2000, {multiline:true});
  const amount = body.amountCents;
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > maximumAmountCents) {
    throw new DraftInputError('Informe um valor de serviço maior que zero.');
  }
  const nbs = textField(body.nbs ?? defaults.nbs, 'o código NBS', 14).replace(/\./g, '');
  if (!/^\d{9}$/.test(nbs)) throw new DraftInputError('Informe o código NBS com 9 dígitos.');
  const taxCode = textField(body.taxCode ?? defaults.taxCode, 'o Código de Tributação Nacional', 8)
    .replace(/^(\d{2})(\d{2})(\d{2})$/, '$1.$2.$3');
  if (!/^\d{2}\.\d{2}\.\d{2}$/.test(taxCode)) {
    throw new DraftInputError('Informe o Código de Tributação Nacional no formato 00.00.00.');
  }
  return [customerName, customerTaxId, serviceMunicipality, municipalTaxCode, competence, description, amount, nbs, taxCode];
}

function isRevision(value) {
  return Number.isInteger(value) && value >= 1 && value < 2_147_483_647;
}

export async function handleNfseConnector(req, res, {transaction, query, json, readJson}) {
  const path = req.url.split('?', 1)[0];
  if (path !== '/api/nfse-connector/claim' && path !== '/api/nfse-connector/report') return false;
  const respond = (status, body) => {
    json(res, status, body);
    return true;
  };
  if (req.method !== 'POST') return respond(405, {error:'Método inválido.'});
  const token = process.env.CRM_NFSE_WORKER_TOKEN ?? '';
  if (process.env.CRM_NFSE_TRANSPORT !== 'windows' || token.length < 32) {
    return respond(503, {error:'Conector de certificados indisponível.'});
  }
  const digest = value => createHash('sha256').update(value).digest();
  const authorization = req.headers.authorization;
  if (typeof authorization !== 'string' || !timingSafeEqual(digest(authorization), digest('Bearer ' + token))) {
    return respond(401, {error:'Conector não autorizado.'});
  }
  if (!req.headers['content-type']?.startsWith('application/json')) {
    return respond(415, {error:'Formato inválido.'});
  }
  const body = await readJson(req, res, 1_200_000);
  if (body === undefined) return true;
  try {
    if (path.endsWith('/claim')) return respond(200, {job:await claimConnectorJob({transaction})});
    const {jobId, leaseToken, result} = body ?? {};
    if (!Number.isSafeInteger(Number(jobId)) || Number(jobId) < 1 ||
      typeof leaseToken !== 'string' || leaseToken.length > 128 || !result || typeof result !== 'object') {
      return respond(400, {error:'Resposta do conector inválida.'});
    }
    return respond(200, {issue:await reportConnectorJob({query, transaction, jobId, leaseToken, result})});
  } catch (error) {
    if (error instanceof NfseIssuanceError) return respond(error.status, {error:error.message});
    throw error;
  }
}

export async function handleNfse(req, res, {query, transaction, json, sameOrigin, readJson, username}) {
  const url = new URL(req.url, 'http://crm.local');
  const route = /^\/api\/nfse(?:\/([^/]+)(?:\/(issue|reconcile|xml))?)?$/.exec(url.pathname);
  if (!route) return false;
  const respond = (status, body) => {
    json(res, status, body);
    return true;
  };
  const actor = username(req);
  if (!canPrepareInvoices(actor)) return respond(403, {error:'Apenas a equipe fiscal tem acesso a esta área.'});

  const [, id, action] = route;
  if (!id && req.method === 'GET') {
    const [{rows:drafts}, issues, issuance] = await Promise.all([
      query(`SELECT ${fields} FROM ${table} ORDER BY updated_at DESC, id DESC`),
      getDraftIssues(query), readIssuanceOptions(),
    ]);
    return respond(200, {defaults, drafts, issues, issuance});
  }
  if (id && (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2_147_483_647)) {
    return respond(400, {error:'Rascunho inválido.'});
  }
  const expectedMethod = action === 'xml' ? 'GET' : action || !id ? 'POST' : 'PUT';
  if (req.method !== expectedMethod) return respond(405, {error:'Método inválido.'});

  if (action === 'xml') {
    const environment = url.searchParams.get('environment') ?? undefined;
    if (environment && !['homologacao','producao'].includes(environment)) {
      return respond(400, {error:'Ambiente inválido.'});
    }
    const document = await getAuthorizedXml(query, Number(id), environment);
    if (!document) return respond(404, {error:'XML de nota autorizada não encontrado.'});
    const key = String(document.accessKey).replace(/[^a-z\d]/gi, '');
    res.writeHead(200, {
      'Content-Type':'application/xml; charset=utf-8',
      'Content-Disposition':`attachment; filename="nfse-${key}.xml"`,
      'Cache-Control':'no-store',
    }).end(document.xml);
    return true;
  }

  if (!sameOrigin(req) || !req.headers['content-type']?.startsWith('application/json')) {
    return respond(403, {error:'Origem ou formato inválido.'});
  }
  const body = await readJson(req, res, 16000);
  if (body === undefined) return true;
  if (action) {
    try {
      const inputs = {query, transaction, draftId:Number(id), actor};
      if (action === 'reconcile') {
        if (body?.environment && !['homologacao','producao'].includes(body.environment)) {
          return respond(400, {error:'Ambiente inválido.'});
        }
        const issue = await reconcileDraft({...inputs, environment:body?.environment});
        return respond(200, {issue});
      }
      if (body?.confirm !== true || !isRevision(body?.revision) || !['homologacao','producao'].includes(body?.environment)) {
        return respond(400, {error:'Confirme a emissão da versão atual do rascunho.'});
      }
      const issue = await issueDraft({...inputs, revision:body.revision, fiscal:body.fiscal, environment:body.environment});
      return respond(['queued','pending','submitting'].includes(issue.status) ? 202 : 200, {issue});
    } catch (error) {
      if (error instanceof NfseIssuanceError) return respond(error.status, {error:error.message});
      throw error;
    }
  }
  let values;
  try {
    values = draftFields(body);
  } catch (error) {
    if (error instanceof DraftInputError) return respond(400, {error:error.message});
    throw error;
  }
  if (!id) {
    const eventId = body.eventId ?? null;
    if (eventId !== null && (!Number.isSafeInteger(eventId) || eventId <= 0)) return respond(400, {error:'Evento inválido.'});
    if (eventId && !(await query('SELECT id FROM crm.operation_events WHERE id=$1',[eventId])).rowCount) return respond(404,{error:'Evento não encontrado.'});
    const {rows:[draft]} = await query(`
      INSERT INTO ${table} (
        customer_name, customer_tax_id, service_municipality, municipal_tax_code,
        competence, description, amount_cents, nbs, tax_code, created_by, updated_by, operation_event_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11)
      RETURNING ${fields}`, [...values, actor, eventId]);
    return respond(201, {draft});
  }
  if (!isRevision(body.revision)) {
    return respond(400, {error:'Versão de rascunho inválida.'});
  }
  const update = await transaction(async client => {
    const {rows:[current]} = await client.query(`SELECT revision FROM ${table} WHERE id=$1 FOR UPDATE`, [Number(id)]);
    if (!current) return {status:404, body:{error:'Rascunho não encontrado.'}};
    if (current.revision !== body.revision) {
      return {status:409, body:{error:'Este rascunho foi alterado por outro usuário. Recarregue para ver a versão atual.'}};
    }
    const {rowCount:locked} = await client.query(`SELECT 1 FROM crm_fiscal.nfse_issuances
      WHERE draft_id=$1 AND environment='producao' AND status IN ('queued','submitting','pending','authorized') LIMIT 1`, [Number(id)]);
    if (locked) return {status:409, body:{error:'Este rascunho tem uma emissão autorizada ou em andamento.'}};
    const {rows:[draft]} = await client.query(`
      UPDATE ${table}
      SET customer_name=$1, customer_tax_id=$2, service_municipality=$3, municipal_tax_code=$4,
        competence=$5, description=$6, amount_cents=$7, nbs=$8, tax_code=$9,
        updated_by=$10, updated_at=now(), revision=revision+1
      WHERE id=$11 RETURNING ${fields}`, [...values, actor, Number(id)]);
    return {status:200, body:{draft}};
  });
  return respond(update.status, update.body);
}
