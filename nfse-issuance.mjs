import {createHash, randomBytes} from 'node:crypto';
import {buildDps, NfseDpsError, prepareDps} from './nfse-dps.mjs';
import {readSefinConfig, reconcileDps, requestIssue, signDps,
  validateAuthorizedXml, validateSignedDps} from './nfse-sefin.mjs';

const issuanceTable = 'crm_fiscal.nfse_issuances';
const leaseSeconds = 120;
const maxDpsNumber = '999999999999999';
const maxXmlBytes = 2 * 1024 * 1024;
const actionNames = new Set(['submit', 'lookup']);
const environments = new Set(['homologacao', 'producao']);
const publicFields = `id, draft_id, draft_revision, environment, transport, status, queued_action,
  lease_expires_at, lease_expires_at > now() AS leased, dps_id, access_key, nfse_number,
  response_code, can_retry, created_at, updated_at`;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const validId = id => Number.isInteger(id) && id > 0 && id <= 2_147_483_647;
const token = () => randomBytes(32).toString('base64url');
const notConfigured = 'A emissão oficial ainda precisa ser configurada.';

export class NfseIssuanceError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function services(overrides) {
  return {readSefinConfig, prepareDps, buildDps, signDps, validateSignedDps, requestIssue,
    reconcileDps, validateAuthorizedXml, ...overrides};
}

function configured(env, readConfig) {
  try {
    const config = readConfig(env);
    if (config && environments.has(config.environment)) return config;
  } catch { /* Keep secret and certificate diagnostics on the server. */ }
  return null;
}

function requireConfig(env, readConfig, environment) {
  const config = configured(env, readConfig);
  if (!config) throw new NfseIssuanceError(503, notConfigured);
  if (environment && config.environment !== environment) {
    throw new NfseIssuanceError(409, 'A configuração atual não corresponde ao ambiente desta DPS.');
  }
  return config;
}

export function readIssuanceOptions(env = process.env) {
  const config = configured(env, readSefinConfig);
  return config
    ? {available:true, environment:config.environment, mode:config.transport === 'windows' ? 'windows' : 'server'}
    : {available:false, environment:null, mode:null, reason:notConfigured};
}

function canonicalJson(value, depth = 0) {
  if (depth > 12) throw new NfseIssuanceError(422, 'Confira os dados fiscais informados.');
  if (Array.isArray(value)) return '[' + value.map(item => canonicalJson(item, depth + 1)).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' +
      canonicalJson(value[key], depth + 1)).join(',') + '}';
  }
  return JSON.stringify(value);
}

function publicIssue(row) {
  const status = row.status === 'submitting' && !row.leased ? 'pending' : row.status;
  const messages = {
    queued: row.queued_action === 'lookup'
      ? 'Consulta à NFS-e aguardando o conector no Windows.'
      : 'A emissão aguarda a assinatura e o envio pelo conector no Windows.',
    submitting: 'A DPS está sendo enviada para autorização.',
    pending: row.can_retry
      ? 'A consulta oficial não encontrou a DPS. É possível reenviar a mesma declaração.'
      : 'A autorização ainda não foi confirmada. Consulte o resultado desta DPS antes de reenviar.',
    rejected: row.response_code ? 'O Emissor Nacional rejeitou a DPS. Código ' + row.response_code + '.'
      : 'O Emissor Nacional rejeitou a DPS. Confira os dados fiscais antes de preparar uma nova tentativa.',
    authorized: 'NFS-e autorizada pelo Emissor Nacional.',
  };
  return {
    draftId:row.draft_id, revision:row.draft_revision, environment:row.environment,
    status, dpsId:row.dps_id, accessKey:row.access_key, number:row.nfse_number,
    code:row.response_code, message:messages[status], canRetry:row.can_retry, busy:row.leased === true,
    createdAt:row.created_at, updatedAt:row.updated_at,
  };
}

export async function getDraftIssues(query, draftIds = null) {
  const {rows} = await query(`
    SELECT DISTINCT ON (draft_id, environment) ${publicFields}
    FROM ${issuanceTable}
    WHERE ($1::int[] IS NULL OR draft_id = ANY($1))
    ORDER BY draft_id, environment, id DESC`, [draftIds]);
  return rows.map(publicIssue);
}

export async function getAuthorizedXml(query, draftId, environment) {
  if (!validId(draftId) || (environment && !environments.has(environment))) {
    throw new NfseIssuanceError(400, 'Rascunho ou ambiente inválido.');
  }
  const {rows:[note]} = await query(`
    SELECT authorized_xml AS xml, access_key AS "accessKey"
    FROM ${issuanceTable}
    WHERE draft_id = $1 AND status = 'authorized' AND ($2::text IS NULL OR environment = $2)
    ORDER BY (environment = 'producao') DESC, id DESC LIMIT 1`, [draftId, environment || null]);
  return note ?? null;
}

async function lockDraft(client, draftId) {
  const {rows:[draft]} = await client.query(`
    SELECT id, revision, customer_name AS "customerName", customer_tax_id AS "customerTaxId",
      service_municipality AS "serviceMunicipality", municipal_tax_code AS "municipalTaxCode",
      competence::text, description, amount_cents::double precision AS "amountCents", nbs, tax_code AS "taxCode"
    FROM crm_fiscal.nfse_drafts WHERE id = $1 FOR UPDATE`, [draftId]);
  if (!draft) throw new NfseIssuanceError(404, 'Rascunho não encontrado.');
  return draft;
}

async function lockLatestIssue(client, draftId, environment) {
  const {rows:[row]} = await client.query(`
    SELECT *, lease_expires_at > now() AS leased FROM ${issuanceTable}
    WHERE draft_id = $1 AND environment = $2
    ORDER BY id DESC LIMIT 1 FOR UPDATE`, [draftId, environment]);
  return row;
}

function assertAvailable(row) {
  if (row.leased) throw new NfseIssuanceError(409, 'Já há uma operação em andamento para esta DPS.');
}

async function nextNumber(client, environment, series, startNumber) {
  const {rows:[counter]} = await client.query(`
    INSERT INTO crm_fiscal.nfse_dps_counters AS counters (environment, series, last_number)
    VALUES ($1, $2, $3)
    ON CONFLICT (environment, series) DO UPDATE SET last_number = counters.last_number + 1
    WHERE counters.last_number < $4
    RETURNING last_number::text AS number`, [environment, series, startNumber, maxDpsNumber]);
  if (!counter) throw new NfseIssuanceError(409, 'A numeração desta série de DPS foi esgotada.');
  return counter.number;
}

async function leaseIssue(client, id, action, actor) {
  const leaseToken = token();
  const {rows:[row]} = await client.query(`
    UPDATE ${issuanceTable}
    SET status = CASE WHEN $2 = 'submit' THEN 'submitting' ELSE 'pending' END,
      queued_action = NULL, lease_token_hash = $3, lease_action = $2,
      lease_expires_at = clock_timestamp() + make_interval(secs => $5),
      can_retry = false, updated_by = $4, updated_at = now()
    WHERE id = $1
    RETURNING *, true AS leased`, [id, action, sha256(leaseToken), actor, leaseSeconds]);
  return {row, leaseToken};
}

async function enqueueIssue(client, id, action, actor) {
  const {rows:[row]} = await client.query(`
    UPDATE ${issuanceTable}
    SET status = 'queued', queued_action = $2, lease_action = NULL, lease_token_hash = NULL,
      lease_expires_at = NULL, can_retry = false, updated_by = $3, updated_at = now()
    WHERE id = $1 RETURNING *, false AS leased`, [id, action, actor]);
  return row;
}

function validXml(xml) {
  return typeof xml === 'string' && xml.length > 0 && Buffer.byteLength(xml) <= maxXmlBytes;
}

function responseCode(value) {
  return typeof value === 'string' && /^[A-Z0-9_-]{1,24}$/.test(value) ? value : null;
}

function resultState(result, row, validate) {
  const code = responseCode(result?.code);
  if (result?.status === 'authorized' && row.signed_xml && validXml(result.xml)) {
    try {
      const document = validate(result.xml, {
        dpsId:row.dps_id, environment:row.environment, unsignedXml:row.unsigned_xml,
        accessKey:result.accessKey, number:result.number,
      });
      if (/^[A-Z0-9]{50}$/.test(document.accessKey) && /^[0-9]{1,13}$/.test(document.number) &&
        validXml(document.xml)) {
        return {status:'authorized', code:null, canRetry:false, ...document};
      }
    } catch { /* An incomplete or unrelated response must remain unconfirmed. */ }
  }
  if (result?.status === 'rejected' && row.lease_action === 'submit' && row.signed_xml &&
    /^E[0-9]{4}$/.test(code ?? '') && !['E0014', 'E9999'].includes(code)) {
    return {status:'rejected', code, canRetry:false};
  }
  const canRetry = result?.status === 'not_found' && row.lease_action === 'lookup';
  return {status:'pending', code, canRetry};
}

async function saveResult(query, row, leaseToken, actor, result, validate) {
  const {status, code, canRetry, accessKey, number, xml} = resultState(result, row, validate);
  const {rows:[saved]} = await query(`
    UPDATE ${issuanceTable}
    SET status = $3, response_code = $4, can_retry = $5, access_key = $6, nfse_number = $7,
      authorized_xml = $8, lease_token_hash = NULL, lease_expires_at = NULL, lease_action = NULL,
      updated_by = $9, updated_at = now()
    WHERE id = $1 AND lease_token_hash = $2
    RETURNING ${publicFields}`, [row.id, sha256(leaseToken), status, code, canRetry,
    accessKey ?? null, number ?? null, xml ?? null, actor]);
  if (!saved) throw new NfseIssuanceError(409, 'Esta operação expirou. Consulte o resultado da DPS.');
  return publicIssue(saved);
}

async function sendServerRequest(operation, config, query, actor, service) {
  const {row, leaseToken} = operation;
  let result;
  try {
    result = row.lease_action === 'submit'
      ? await service.requestIssue(config, {dpsId:row.dps_id, signedXml:row.signed_xml, unsignedXml:row.unsigned_xml})
      : await service.reconcileDps(config, row.dps_id, {unsignedXml:row.unsigned_xml});
  } catch {
    result = {status:'pending'};
  }
  return saveResult(query, row, leaseToken, actor, result, service.validateAuthorizedXml);
}

async function stageIssue(client, draft, fiscal, hash, config, actor, service) {
  let prepared;
  try {
    const {issuerTaxId, issuerMunicipalityCode, issuerMunicipalRegistration, series} = config;
    prepared = service.prepareDps(draft, fiscal, {
      issuerTaxId, issuerMunicipalityCode, issuerMunicipalRegistration, series,
      environment:config.environment === 'producao' ? 'production' : 'homologation',
    });
  } catch (error) {
    if (error instanceof NfseDpsError) throw new NfseIssuanceError(422, error.message);
    throw error;
  }
  const number = await nextNumber(client, config.environment, config.series, config.startNumber);
  let document;
  try {
    document = service.buildDps(prepared, {number, issuedAt:new Date()});
  } catch (error) {
    if (error instanceof NfseDpsError) throw new NfseIssuanceError(422, error.message);
    throw error;
  }
  const {dpsId, xml} = document;
  const windows = config.transport === 'windows';
  let signedXml = null;
  if (!windows) {
    try {
      signedXml = await service.signDps(config, {dpsId, xml});
    } catch {
      throw new NfseIssuanceError(503, 'A assinatura fiscal não está disponível. Confira o certificado configurado.');
    }
    if (!validXml(signedXml)) throw new NfseIssuanceError(503, 'A assinatura da DPS não foi validada.');
  }
  const {rows:[row]} = await client.query(`
    INSERT INTO ${issuanceTable} (draft_id, draft_revision, environment, transport, series, dps_number,
      dps_id, input_hash, unsigned_xml, signed_xml, status, queued_action, created_by, updated_by)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'queued', 'submit', $11, $11)
    RETURNING *, false AS leased`, [draft.id, draft.revision, config.environment, config.transport,
    config.series, number, dpsId, hash, xml, signedXml, actor]);
  return windows ? {row} : leaseIssue(client, row.id, 'submit', actor);
}

export async function issueDraft({query, transaction, draftId, revision, actor, fiscal,
  environment, env = process.env, dependencies}) {
  if (!validId(draftId) || !validId(revision)) throw new NfseIssuanceError(400, 'Rascunho ou versão inválida.');
  const service = services(dependencies);
  const config = requireConfig(env, service.readSefinConfig, environment);
  if (fiscal !== undefined && (!fiscal || typeof fiscal !== 'object' || Array.isArray(fiscal))) {
    throw new NfseIssuanceError(422, 'Informe os dados fiscais da emissão.');
  }
  const hash = fiscal === undefined ? null : sha256(canonicalJson(fiscal));
  const operation = await transaction(async client => {
    const draft = await lockDraft(client, draftId);
    if (draft.revision !== revision) throw new NfseIssuanceError(409, 'O rascunho mudou. Abra a versão atualizada.');
    const latest = await lockLatestIssue(client, draftId, config.environment);
    if (!latest || (latest.status === 'rejected' && latest.draft_revision < revision)) {
      if (!hash) throw new NfseIssuanceError(422, 'Informe os dados fiscais da emissão.');
      return stageIssue(client, draft, fiscal, hash, config, actor, service);
    }
    if (latest.draft_revision !== revision) {
      throw new NfseIssuanceError(409, 'Já existe uma emissão para este rascunho neste ambiente. Consulte a DPS existente.');
    }
    if (hash && latest.input_hash !== hash) {
      throw new NfseIssuanceError(409, 'Os dados fiscais divergem da DPS original. Consulte a emissão existente.');
    }
    if (!latest.can_retry) return {row:latest};
    assertAvailable(latest);
    if (latest.transport !== config.transport) {
      throw new NfseIssuanceError(409, 'O reenvio precisa usar o mesmo tipo de conexão da DPS original.');
    }
    return latest.transport === 'windows'
      ? {row:await enqueueIssue(client, latest.id, 'submit', actor)}
      : leaseIssue(client, latest.id, 'submit', actor);
  });
  return operation.leaseToken
    ? sendServerRequest(operation, config, query, actor, service)
    : publicIssue(operation.row);
}

export async function reconcileDraft({query, transaction, draftId, actor, environment,
  env = process.env, dependencies}) {
  if (!validId(draftId)) throw new NfseIssuanceError(400, 'Rascunho inválido.');
  const service = services(dependencies);
  const config = requireConfig(env, service.readSefinConfig, environment);
  const operation = await transaction(async client => {
    await lockDraft(client, draftId);
    const row = await lockLatestIssue(client, draftId, config.environment);
    if (!row) throw new NfseIssuanceError(404, 'Nenhuma DPS foi preparada para este ambiente.');
    if (['authorized', 'rejected', 'queued'].includes(row.status)) return {row};
    assertAvailable(row);
    if (row.transport !== config.transport) {
      throw new NfseIssuanceError(409, 'A consulta precisa usar o mesmo tipo de conexão da DPS original.');
    }
    return row.transport === 'windows'
      ? {row:await enqueueIssue(client, row.id, 'lookup', actor)}
      : leaseIssue(client, row.id, 'lookup', actor);
  });
  return operation.leaseToken
    ? sendServerRequest(operation, config, query, actor, service)
    : publicIssue(operation.row);
}

export async function claimConnectorJob({transaction, env = process.env, dependencies}) {
  const service = services(dependencies);
  const config = requireConfig(env, service.readSefinConfig);
  if (config.transport !== 'windows') throw new NfseIssuanceError(409, 'O conector Windows não está habilitado.');
  return transaction(async client => {
    const {rows:[row]} = await client.query(`
      SELECT id, queued_action FROM ${issuanceTable}
      WHERE environment = $1 AND transport = 'windows'
        AND (status = 'queued' OR (lease_expires_at <= clock_timestamp() AND lease_action IS NOT NULL))
      ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`, [config.environment]);
    if (!row) return null;
    const action = row.queued_action ?? 'lookup';
    const {row:job, leaseToken} = await leaseIssue(client, row.id, action, 'Conector Windows');
    return {
      jobId:job.id, leaseToken, leaseExpiresAt:job.lease_expires_at, action,
      environment:job.environment, dpsId:job.dps_id,
      ...(action === 'submit' ? {xml:job.unsigned_xml, signedXml:job.signed_xml} : {}),
    };
  });
}

export async function reportConnectorJob({transaction, jobId, leaseToken, result,
  env = process.env, dependencies}) {
  const service = services(dependencies);
  const config = requireConfig(env, service.readSefinConfig);
  if (config.transport !== 'windows') throw new NfseIssuanceError(409, 'O conector Windows não está habilitado.');
  if (!validId(jobId) || !/^[A-Za-z0-9_-]{43}$/.test(leaseToken ?? '')) {
    throw new NfseIssuanceError(400, 'Identificação da operação inválida.');
  }
  if (!['signed', 'authorized', 'rejected', 'pending', 'not_found'].includes(result?.status)) {
    throw new NfseIssuanceError(400, 'Resultado de operação inválido.');
  }
  return transaction(async client => {
    const query = client.query.bind(client);
    const {rows:[row]} = await query(`
      SELECT * FROM ${issuanceTable}
      WHERE id = $1 AND transport = 'windows' AND environment = $2
        AND lease_token_hash = $3 AND lease_expires_at > clock_timestamp()
      FOR UPDATE`, [jobId, config.environment, sha256(leaseToken)]);
    if (!row) throw new NfseIssuanceError(409, 'Esta operação expirou. Consulte o resultado da DPS.');
    if (!actionNames.has(row.lease_action)) throw new NfseIssuanceError(409, 'Operação indisponível.');
    if (result.status === 'signed') {
      if (row.lease_action !== 'submit' || !validXml(result.signedXml) ||
        (row.signed_xml && row.signed_xml !== result.signedXml)) {
        throw new NfseIssuanceError(409, 'A assinatura diverge da DPS reservada para envio.');
      }
      let signed;
      try {
        signed = row.signed_xml ?? service.validateSignedDps(result.signedXml, {
          dpsId:row.dps_id, unsignedXml:row.unsigned_xml,
        });
      } catch {
        throw new NfseIssuanceError(422, 'A assinatura da DPS não foi validada.');
      }
      const {rows:[current]} = await query(`
        UPDATE ${issuanceTable}
        SET signed_xml = $2, updated_at = now(), updated_by = 'Conector Windows'
        WHERE id = $1 RETURNING *, true AS leased`, [jobId, signed]);
      return publicIssue(current);
    }
    return saveResult(query, row, leaseToken, 'Conector Windows', result, service.validateAuthorizedXml);
  });
}
