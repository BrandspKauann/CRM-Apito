const defaults = {
  issuerTaxId: '12.401.276/0001-60',
  nbs: '125022000',
  taxCode: '12.13.01',
  portalUrl: 'https://www.nfse.gov.br/EmissorNacional/Login?ReturnUrl=%2femissornacional',
};
const maximumAmountCents = 9_999_999_999_999;
const table = 'crm_fiscal.nfse_drafts';
const fields = `id, customer_name AS "customerName", customer_tax_id AS "customerTaxId",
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

export async function handleNfse(req, res, {query, json, sameOrigin, readJson, username}) {
  const route = /^\/api\/nfse(?:\/([^/]+))?$/.exec(req.url.split('?', 1)[0]);
  if (!route) return false;
  const respond = (status, body) => {
    json(res, status, body);
    return true;
  };
  const actor = username(req);
  if (!canPrepareInvoices(actor)) return respond(403, {error:'Apenas a equipe fiscal tem acesso a esta área.'});

  const id = route[1];
  if (!id && req.method === 'GET') {
    const {rows:drafts} = await query(`SELECT ${fields} FROM ${table} ORDER BY updated_at DESC, id DESC`);
    return respond(200, {defaults, drafts});
  }
  if (req.method !== (id ? 'PUT' : 'POST')) return respond(405, {error:'Método inválido.'});
  if (!sameOrigin(req) || !req.headers['content-type']?.startsWith('application/json')) {
    return respond(403, {error:'Origem ou formato inválido.'});
  }
  if (id && (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2_147_483_647)) {
    return respond(400, {error:'Rascunho inválido.'});
  }
  const body = await readJson(req, res, 16000);
  if (body === undefined) return true;
  let values;
  try {
    values = draftFields(body);
  } catch (error) {
    if (error instanceof DraftInputError) return respond(400, {error:error.message});
    throw error;
  }
  if (!id) {
    const {rows:[draft]} = await query(`
      INSERT INTO ${table} (
        customer_name, customer_tax_id, service_municipality, municipal_tax_code,
        competence, description, amount_cents, nbs, tax_code, created_by, updated_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)
      RETURNING ${fields}`, [...values, actor]);
    return respond(201, {draft});
  }
  if (!Number.isInteger(body.revision) || body.revision < 1 || body.revision >= 2_147_483_647) {
    return respond(400, {error:'Versão de rascunho inválida.'});
  }
  const {rows:[draft]} = await query(`
    UPDATE ${table}
    SET customer_name = $1, customer_tax_id = $2, service_municipality = $3, municipal_tax_code = $4,
      competence = $5, description = $6, amount_cents = $7, nbs = $8, tax_code = $9,
      updated_by = $10, updated_at = now(), revision = revision + 1
    WHERE id = $11 AND revision = $12
    RETURNING ${fields}`, [...values, actor, Number(id), body.revision]);
  if (draft) return respond(200, {draft});
  const {rowCount} = await query(`SELECT 1 FROM ${table} WHERE id = $1`, [Number(id)]);
  return rowCount
    ? respond(409, {error:'Este rascunho foi alterado por outro usuário. Recarregue para ver a versão atual.'})
    : respond(404, {error:'Rascunho não encontrado.'});
}
