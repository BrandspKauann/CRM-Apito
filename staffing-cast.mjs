// Register after authentication. Assignment and invitation records keep their contact IDs.
const path = '/api/casting';
// Keep the roster readable during a rolling upgrade. Writes of skills require migration 065.
const skillsSql = "coalesce(to_jsonb(m)->'skills','[]'::jsonb) AS skills";
const memberFields = 'm.id,m.contact_id,c.name,m.role,c.email,c.phone,m.active,' + skillsSql;
const castContacts = 'FROM crm.staffing_cast m JOIN brain.contacts c ON c.id=m.contact_id';
const membersSql = `SELECT ${memberFields} ${castContacts}`;
const rosterSql = `
  WITH month AS (
    SELECT date_trunc('month',statement_timestamp() AT TIME ZONE 'America/Sao_Paulo') AS start_local
  ), scheduled AS (
    SELECT DISTINCT a.contact_id FROM crm.staffing_assignments a
    JOIN crm.staffing_roles r ON r.id=a.role_id
    JOIN crm.staffing_events e ON e.id=r.event_id
    CROSS JOIN month
    WHERE a.status='confirmed'
      AND e.starts_at<((month.start_local+interval '1 month') AT TIME ZONE 'America/Sao_Paulo')
      AND e.ends_at>(month.start_local AT TIME ZONE 'America/Sao_Paulo')
  )
  SELECT ${memberFields},scheduled.contact_id IS NOT NULL AS scheduled_this_month,
    m.active AND scheduled.contact_id IS NULL AS available_this_month
  ${castContacts} LEFT JOIN scheduled ON scheduled.contact_id=m.contact_id
  ORDER BY m.active DESC,lower(c.name),m.id`;

class CastError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function textField(value, label, limit, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.trim().length > limit || (required && !value.trim())) {
    throw new CastError(400, 'Confira ' + label + '.');
  }
  return value.trim();
}

function emailField(value) {
  const email = textField(value, 'o e-mail', 254);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new CastError(400, 'Informe um e-mail válido.');
  return email;
}

function phoneField(value) {
  const phone = textField(value, 'o telefone', 40);
  if (phone && (!/^\+?[\d\s().-]+$/.test(phone) || !/^\d{8,15}$/.test(phone.replace(/\D/g, '').replace(/^00/, '')))) {
    throw new CastError(400, 'Informe um telefone válido.');
  }
  return phone;
}

function normalizedName(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function additionalSkills(values, role) {
  if (!Array.isArray(values)) throw new CastError(400, 'Confira as competências adicionais.');
  const seen = new Set([normalizedName(role)]);
  const skills = [];
  for (const value of values) {
    const title = textField(value, 'a competência', 120, true).replace(/\s+/g, ' ');
    const key = normalizedName(title);
    if (!key || /[\u0000-\u001f]/.test(title)) throw new CastError(400, 'Confira a competência.');
    if (!seen.has(key)) skills.push(title);
    seen.add(key);
  }
  return skills;
}

function phoneVariants(value) {
  const digits = value?.replace(/\D/g, '').replace(/^00/, '');
  if (!digits) return [];
  const international = !/^\s*(?:\+|00)/.test(value) && /^[1-9]\d{9,10}$/.test(digits) ? '55' + digits : digits;
  const variants = [international, '00' + international];
  if (/^55[1-9]\d{9,10}$/.test(international)) variants.push(international.slice(2));
  return variants;
}

function validId(value) {
  return Number.isInteger(value) && value > 0 && value <= 2147483647;
}

function sameOriginJson(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
      req.headers['sec-fetch-site'] === 'cross-site') return false;
  if (!req.headers.origin) return true;
  try { return new URL(req.headers.origin).host === req.headers.host; }
  catch { return false; }
}

async function jsonBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    const part = Buffer.from(chunk);
    size += part.length;
    if (size > 8192) throw new CastError(413, 'Solicitação muito longa.');
    chunks.push(part);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* Report the same validation error for malformed bodies. */ }
  throw new CastError(400, 'Dados inválidos.');
}

async function lockContacts(client, company) {
  // Coordinate with the CRM contact form and concurrent casting edits.
  await client.query('SELECT pg_advisory_xact_lock(91372,0)');
  if (company) await client.query('SELECT pg_advisory_xact_lock(91372,$1::integer)', [company]);
}

async function checkDuplicate(client, {name, email, phone}, company, contactId = null) {
  const normalizedEmail = email?.toLowerCase() || '';
  const phones = phoneVariants(phone);
  const {rows} = await client.query(
    'SELECT id,name,email,phone FROM brain.contacts WHERE merged_into IS NULL AND ($4::integer IS NULL OR id<>$4)' +
    ' AND (company IS NOT DISTINCT FROM $1::integer OR ($2::text<>\'\' AND lower(btrim(email))=$2)' +
    ' OR regexp_replace(phone,\'[^0-9]\',\'\',\'g\')=ANY($3::text[]))',
    [company, normalizedEmail, phones, contactId]
  );
  const duplicate = rows.some(row =>
    (name && normalizedName(row.name) === normalizedName(name)) ||
    (normalizedEmail && row.email?.trim().toLowerCase() === normalizedEmail) ||
    phones.includes(row.phone?.replace(/\D/g, ''))
  );
  if (duplicate) {
    throw new CastError(409, contactId
      ? 'Já existe outro contato com esse nome, e-mail ou telefone.'
      : 'Já existe um contato com esses dados. Selecione Vincular contato existente.');
  }
}

async function createMember(transaction, body) {
  const role = textField(body.role, 'a função', 120, true);
  const skills = additionalSkills(body.skills === undefined ? [] : body.skills, role);
  const linked = body.contact_id != null;
  if (linked && !validId(body.contact_id)) throw new CastError(400, 'Selecione um contato válido.');
  const fields = linked ? null : {
    name: textField(body.name, 'o nome', 200, true),
    email: emailField(body.email),
    phone: phoneField(body.phone)
  };

  return transaction(async client => {
    let contactId = body.contact_id;
    if (!linked) {
      await lockContacts(client, null);
      await checkDuplicate(client, fields, null);
      const {rows} = await client.query(
        'INSERT INTO brain.contacts(name,email,phone) VALUES ($1,$2,$3) RETURNING id',
        [fields.name, fields.email, fields.phone]
      );
      contactId = rows[0].id;
    }
    const {rows: [member]} = skills.length
      ? await client.query('INSERT INTO crm.staffing_cast(contact_id,role,skills) VALUES ($1,$2,$3::text[]) RETURNING id', [contactId,role,skills])
      : await client.query('INSERT INTO crm.staffing_cast(contact_id,role) VALUES ($1,$2) RETURNING id', [contactId,role]);
    const {rows} = await client.query(membersSql + ' WHERE m.id=$1', [member.id]);
    return rows[0];
  });
}

async function updateContact(client, contactId, body) {
  const {rows: [contact]} = await client.query('SELECT company FROM brain.contacts WHERE id=$1', [contactId]);
  await lockContacts(client, contact.company);
  const {rows: [current]} = await client.query(
    'SELECT company,name,email,phone FROM brain.contacts WHERE id=$1 FOR UPDATE', [contactId]
  );
  const changes = {};
  if (Object.hasOwn(body, 'name') && body.name !== current.name) changes.name = textField(body.name, 'o nome', 200, true);
  if (Object.hasOwn(body, 'email') && body.email !== current.email) changes.email = emailField(body.email);
  if (Object.hasOwn(body, 'phone') && body.phone !== current.phone) changes.phone = phoneField(body.phone);
  if (!Object.keys(changes).length) return;
  await checkDuplicate(client, changes, current.company, contactId);
  await client.query(
    'UPDATE brain.contacts SET name=coalesce($2,name),email=coalesce($3,email),phone=coalesce($4,phone) WHERE id=$1',
    [contactId, changes.name ?? null, changes.email ?? null, changes.phone ?? null]
  );
}

async function updateMember(transaction, id, body) {
  const role = Object.hasOwn(body, 'role') ? textField(body.role, 'a função', 120, true) : null;
  const hasActive = Object.hasOwn(body, 'active');
  if (hasActive && typeof body.active !== 'boolean') throw new CastError(400, 'Informe uma situação válida.');
  const editContact = ['name', 'email', 'phone'].some(key => Object.hasOwn(body, key));
  const editSkills = Object.hasOwn(body, 'skills');
  if (!role && !hasActive && !editContact && !editSkills) throw new CastError(400, 'Informe quais campos deseja atualizar.');

  return transaction(async client => {
    const {rows: [member]} = await client.query('SELECT m.contact_id,m.role,' + skillsSql + ' FROM crm.staffing_cast m WHERE m.id=$1 FOR UPDATE', [id]);
    if (!member) throw new CastError(404, 'Pessoa não encontrada no casting.');
    const skills = editSkills || (role && member.skills.length)
      ? additionalSkills(editSkills ? body.skills : member.skills, role || member.role) : null;
    if (editContact) await updateContact(client, member.contact_id, body);
    if (role || hasActive || skills) {
      await client.query(
        'UPDATE crm.staffing_cast SET role=coalesce($2,role),active=coalesce($3,active)' +
          (skills ? ',skills=$4::text[]' : '') + ' WHERE id=$1',
        [id, role, hasActive ? body.active : null, ...(skills ? [skills] : [])]
      );
    }
    const {rows} = await client.query(membersSql + ' WHERE m.id=$1', [id]);
    return rows[0];
  });
}

async function listCast(query) {
  const {rows: members}=await query(rosterSql);
  const metrics={active:0,roles:0,scheduled_this_month:0,available_this_month:0};
  const activeRoles=new Set();
  for (const member of members) {
    if (!member.active) continue;
    metrics.active++;
    activeRoles.add(normalizedName(member.role));
    for (const skill of member.skills ?? []) activeRoles.add(normalizedName(skill));
    if (member.scheduled_this_month) metrics.scheduled_this_month++;
    if (member.available_this_month) metrics.available_this_month++;
  }
  metrics.roles=activeRoles.size;
  return {members,metrics};
}

function reply(res, status, value) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}).end(JSON.stringify(value));
}

export async function handleStaffingCast(req, res, {query, transaction}) {
  const requestPath = req.url.split('?')[0];
  if (requestPath !== path && !requestPath.startsWith(path + '/')) return false;
  try {
    if (requestPath === path && req.method === 'GET') {
      reply(res, 200, await listCast(query));
      return true;
    }
    const memberPath = /^\/api\/casting\/(\d+)$/.exec(requestPath);
    if (requestPath !== path && !memberPath) throw new CastError(404, 'Rota de casting não encontrada.');
    if (req.method !== (memberPath ? 'PATCH' : 'POST')) throw new CastError(405, 'Método inválido.');
    if (!sameOriginJson(req)) throw new CastError(403, 'Origem ou formato inválido.');
    const id = memberPath ? Number(memberPath[1]) : null;
    if (memberPath && !validId(id)) throw new CastError(400, 'Identificador inválido.');
    const body = await jsonBody(req);
    const result = memberPath ? await updateMember(transaction, id, body) : await createMember(transaction, body);
    reply(res, memberPath ? 200 : 201, result);
  } catch (error) {
    if (error instanceof CastError) reply(res, error.status, {error:error.message});
    else if (error.code === '23503') reply(res, 404, {error:'Contato não encontrado.'});
    else if (error.code === '23505') reply(res, 409, {error:'Essa pessoa já faz parte do casting.'});
    else if (error.code === '42703' && error.message?.includes('skills')) reply(res, 503, {error:'Instale a atualização 065 do casting antes de salvar competências.'});
    else if (error.code === '42P01') reply(res, 503, {error:'A estrutura de casting ainda precisa ser instalada no banco de dados.'});
    else throw error;
  }
  return true;
}
