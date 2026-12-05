import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extname, relative, resolve, isAbsolute } from 'node:path';
import { followUpError, writableFields } from '../follow-up.mjs';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const stages = ['Prospecção', 'Em contato', 'Proposta', 'Perdido', 'Ganho', 'Clientes', 'Finalizado sem desfecho', 'Orçamento aprovado'];
const tables = { companies: [], contacts: [], deals: [] };
const rules = [];
const runs = [];
const lists = [], segmentEvents = [];
let nextSegmentId = 1;
const staffingEvents = [];
let staffingId = 1;

const previewLinks = new Map();
const linkForAssignment = new Map();

function revokePreviewLink(assignment) {
  const token = linkForAssignment.get(assignment.id);
  previewLinks.delete(token);
  linkForAssignment.delete(assignment.id);
}

function updatePreviewAssignment(role, assignment, status) {
  if (status === 'confirmed' && assignment.status !== status) {
    if (role.assignments.filter(entry => entry.status === status).length >= role.capacity) return 'As vagas desta função já foram preenchidas.';
    const event = staffingEvents.find(event => event.roles.includes(role));
    const overlaps = staffingEvents.some(other => other.starts_at < event.ends_at && event.starts_at < other.ends_at &&
      other.roles.some(item => item.assignments.some(entry => entry.contact_id === assignment.contact_id && entry.status === status)));
    if (overlaps) return 'O contato já confirmou participação neste horário.';
  }
  assignment.status = status;
  return null;
}

async function previewInvite(req, res) {
  if (req.method !== 'POST') return json(res,405,{error:'Método inválido.'});
  if (!req.headers['content-type']?.startsWith('application/json') ||
      (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host))
    return json(res,403,{error:'Origem ou formato inválido.'});
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 4096) return json(res,413,{error:'Conteúdo muito longo.'});
  }
  const {token,action} = JSON.parse(raw);
  if (!['view','confirm','decline'].includes(action)) return json(res,400,{error:'Ação inválida.'});
  const target = previewLinks.get(token);
  if (!target) return json(res,404,{error:'Convite indisponível.'});
  const {event,role,assignment} = target;
  if (Date.parse(event.starts_at) <= Date.now()) return json(res,410,{error:'Convite expirado.'});
  if (action !== 'view') {
    const status = action === 'confirm' ? 'confirmed' : 'declined';
    if (assignment.status !== 'invited' && assignment.status !== status) return json(res,409,{error:'Resposta já registrada.'});
    const error = updatePreviewAssignment(role,assignment,status);
    if (error) return json(res,409,{error});
  }
  return json(res,200,{event_name:event.name,role_name:role.name,starts_at:event.starts_at,ends_at:event.ends_at,
    location:event.location,status:assignment.status,group_url:assignment.status==='confirmed' ? event.group_url : null});
}

async function previewStaffing(req, res, path) {
  const fail = (status, error) => json(res, status, {error});
  if (req.method === 'GET' && path === '/api/staffing') {
    const events = [...staffingEvents].sort((a,b) => a.starts_at.localeCompare(b.starts_at) || a.id-b.id);
    return json(res, 200, {events});
  }
  const route = /^\/api\/staffing\/(?:events(?:\/(\d+)\/roles)?|roles\/(\d+)\/assignments|assignments\/(\d+)(\/link)?)$/u.exec(path);
  if (!route) return fail(404, 'Recurso não encontrado.');
  const [,eventId,roleId,assignmentId,link] = route;
  if (req.method !== (assignmentId && !link ? 'PATCH' : 'POST')) return fail(405, 'Método inválido.');
  if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return fail(403, 'Origem inválida.');
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 32_768) return fail(413, 'Conteúdo muito longo.');
  }
  const body = link ? null : JSON.parse(raw);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!eventId && !roleId && !assignmentId) {
    const start = Date.parse(body?.starts_at), end = Date.parse(body?.ends_at);
    const zoned = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/iu.test(value);
    if (!name || name.length > 160 || !zoned(body?.starts_at) || !zoned(body?.ends_at) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return fail(400, 'Confira o nome e o horário do evento.');
    const location = (body.location || '').trim();
    const group_url = (body.group_url || '').trim();
    if (location.length > 250) return fail(400, 'Local excede 250 caracteres.');
    if (group_url && !/^https:\/\/chat\.whatsapp\.com\/[a-zA-Z0-9_-]+\/?(?:\?[^\s#]*)?$/u.test(group_url)) return fail(400, 'Use um link de convite de grupo do WhatsApp.');
    const id = staffingId++;
    staffingEvents.push({id,name,starts_at:new Date(start).toISOString(),ends_at:new Date(end).toISOString(),location,group_url,roles:[]});
    return json(res, 201, {id});
  }
  if (eventId) {
    const event = staffingEvents.find(event => event.id === Number(eventId));
    if (!event) return fail(404, 'Evento não encontrado.');
    if (!name || name.length > 120 || !Number.isInteger(body.capacity) || body.capacity < 1 || body.capacity > 999) return fail(400, 'Confira a função e o número de vagas.');
    if (event.roles.some(role => role.name.toLowerCase() === name.toLowerCase())) return fail(409, 'Função já cadastrada neste evento.');
    const id = staffingId++;
    event.roles.push({id,name,capacity:body.capacity,assignments:[]});
    return json(res, 201, {id});
  }
  const roles = staffingEvents.flatMap(event => event.roles);
  if (roleId) {
    const role = roles.find(role => role.id === Number(roleId));
    const person = tables.contacts.find(person => person.id === Number(body?.contact_id));
    if (!role || !person) return fail(404, 'Função ou contato não encontrado.');
    if (role.assignments.some(entry => entry.contact_id === person.id)) return fail(409, 'Este contato já está na função.');
    const id = staffingId++;
    role.assignments.push({id,contact_id:person.id,contact_name:person.name,status:'invited'});
    return json(res, 201, {id});
  }
  const role = roles.find(role => role.assignments.some(entry => entry.id === Number(assignmentId)));
  if (!role) return fail(404, 'Convite não encontrado.');
  const assignment = role.assignments.find(entry => entry.id === Number(assignmentId));
  if (link) {
    const event = staffingEvents.find(item => item.roles.includes(role));
    if (Date.parse(event.starts_at) <= Date.now()) return fail(410, 'Evento já iniciado.');
    if (assignment.status !== 'invited') return fail(409, 'O parceiro já respondeu.');
    revokePreviewLink(assignment);
    const token = randomBytes(32).toString('hex');
    previewLinks.set(token,{event,role,assignment});
    linkForAssignment.set(assignment.id,token);
    return json(res,201,{token});
  }
  const status = body?.status;
  if (!['confirmed','declined','invited'].includes(status)) return fail(400, 'Resposta inválida.');
  const changed = assignment.status !== status;
  const error = updatePreviewAssignment(role,assignment,status);
  if (error) return fail(409,error);
  if (changed) revokePreviewLink(assignment);
  return json(res, 200, {id:assignment.id,status});
}
function trigger(deal,event) {
  for (const rule of rules.filter(rule=>rule.enabled && rule.event===event)) {
    if (rule.action==='followup') {
      const person=tables.contacts.find(c=>c.id===deal.contact);
      deal.next_action=rule.message.replace(/{{(contato|negocio)}}/g,(_,key)=>key==='contato'?person?.name || '':deal.name).slice(0,200);
    }
    runs.unshift({id:runs.length+1,deal_id:deal.id,name:rule.name,created_at:new Date(),status:rule.action==='followup'?'Próxima ação definida':'SMTP não configurado'});
  }
}
const fields = {
  companies: ['name', 'city'], contacts: ['name', 'company', 'email', 'phone'],
  deals: ['name', 'contact', 'company', 'amount', 'stage', 'notes', 'next_action', 'follow_up_on'],
};
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const emptySettings = { connected: false, baseUrl: '' };
function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}
function previewHtml(html) {
  return html.replace(/<input\b[^>]*\bname="(username|password)"[^>]*>/gu, (_, name) =>
      '<input name="' + name + '" type="' + (name === 'username' ? 'text' : 'password') + '" value="' +
      (name === 'username' ? 'demo@example.test' : 'demo') + '" readonly autocomplete="off">');
}
async function save(req, res, table, id) {
  const rows = tables[table];
  const row = id ? rows.find(item => item.id === Number(id)) : {};
  if (!row) return json(res, 404, { error: 'Registro não encontrado.' });
  if (req.method === 'DELETE') {
    rows.splice(rows.indexOf(row), 1);
    return json(res, 200, {id:row.id});
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32_768) return json(res, 413, { error: 'Conteúdo muito longo.' });
    chunks.push(chunk);
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (req.method === 'PATCH') {
    if (!stages.includes(body?.stage)) return json(res, 400, { error: 'Etapa inválida.' });
    const changed=row.stage!==body.stage;
    row.stage = body.stage;
    if (changed) addEvent(row,false);
    if(changed) trigger(row,row.stage);
    return json(res, 200, { id: row.id, stage: row.stage });
  }
  if (!body || typeof body.name !== 'string' || !body.name.trim()) return json(res, 400, { error: 'Informe o nome.' });
  if (table === 'deals') {
    const error = (!body.contact && !body.company) ? 'Vincule a oportunidade a um contato ou a uma empresa.' : followUpError(body);
    if (error) return json(res, 400, { error });
  }
  const values = Object.fromEntries(writableFields(fields[table], body, Boolean(id)).map(key => {
    if (key === 'contact' || key === 'company') return [key, Number(body[key]) || null];
    if (key === 'amount') return [key, Number(body[key]) || 0];
    if (key === 'follow_up_on') return [key, body[key] || null];
    return [key, String(body[key] ?? '').trim()];
  }));
  if (table === 'deals' && (!stages.includes(values.stage) || values.amount < 0 || !Number.isFinite(values.amount)))
    return json(res, 400, { error: 'Verifique a etapa e o valor.' });
  if (table === 'deals' && [['contact','contacts'],['company','companies']].some(([key, source]) =>
    body[key] && !tables[source].some(link => link.id === Number(body[key]))))
    return json(res, 400, {error:'Vínculo inválido.'});
  const previous=row.stage;
  Object.assign(row, values);
  if (!id) {
    row.id = Math.max(0, ...rows.map(item => item.id)) + 1;
    rows.unshift(row);
  }
  if(table==='deals' && (!id || previous!==row.stage)) {
    addEvent(row,!id);
    trigger(row,id?row.stage:'created');
  }
  return json(res, id ? 200 : 201, { id: row.id });
}

function addEvent(row,created) {
  const day = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const outcome = {Ganho:'won',Clientes:'won',Perdido:'lost','Orçamento aprovado':'approved'}[row.stage];
  for (const kind of [created && 'created',outcome].filter(Boolean))
    segmentEvents.push({deal:row,origin:'CRM Apito',reference:String(row.id),kind,day});
}
const port = Number(process.env.CRM_PREVIEW_PORT || 4318);
export const server = http.createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://127.0.0.1:4318').pathname;
    if (path.startsWith('/api/')) {
      const authenticated = !/(?:^|;\s*)apito_demo_logout=1(?:;|$)/u.test(req.headers.cookie || '');
      if (path === '/api/session') return json(res, 200, { authenticated });
      if (path === '/api/login' || path === '/api/logout') {
        if (req.method !== 'POST') return json(res, 405, { error: 'Método inválido.' });
        req.resume();
        const cookie = path === '/api/logout' ? 'apito_demo_logout=1' : 'apito_demo_logout=; Max-Age=0';
        return json(res, 200, { ok: true }, { 'Set-Cookie': cookie + '; HttpOnly; SameSite=Strict; Path=/' });
      }
      if (path === '/api/staffing-invite') return await previewInvite(req,res);
      if (!authenticated) return json(res, 401, { error: 'Entre na prévia.' });
      if (path === '/api/staffing' || path.startsWith('/api/staffing/')) return await previewStaffing(req,res,path);
      if(path==='/api/contact-segments/lists') {
        if(req.method!=='GET') return json(res,405,{error:'Método inválido.'});
        return json(res,200,{lists:[...lists].sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'))});
      }
      const segmentList=/^\/api\/contact-segments\/lists\/([^/]+)$/.exec(path);
      if(segmentList) {
        if(req.method!=='DELETE') return json(res,405,{error:'Método inválido.'});
        if(req.headers.origin && new URL(req.headers.origin).host!==req.headers.host) {
          return json(res,403,{error:'Origem inválida.'});
        }
        const index=lists.findIndex(list=>String(list.id)===segmentList[1]);
        if(index<0) return json(res,404,{error:'Lista segmentada não encontrada.'});
        lists.splice(index,1);
        return json(res,200,{deleted:true});
      }
      if(path==='/api/contact-segments') {
        if(req.method==='GET') return json(res,200,{lists,events:segmentEvents.filter(e=>tables.deals.includes(e.deal) && e.deal.contact)
          .map(({deal,...event})=>({...event,contact_id:deal.contact}))});
        if(req.method!=='POST') return json(res,405,{});
        if(req.headers.origin && new URL(req.headers.origin).host!==req.headers.host) return json(res,403,{});
        let raw=''; for await(const chunk of req){raw+=chunk;if(raw.length>32000)return json(res,413,{});}
        const body=JSON.parse(raw);
        if(!body.name?.trim() || !body.criteria) return json(res,400,{error:'Lista inválida.'});
        if(lists.some(l=>l.name===body.name.trim()))return json(res,409,{error:'Já existe uma lista com esse nome.'});
        const list={id:nextSegmentId++,name:body.name.trim(),criteria:body.criteria};lists.push(list);
        return json(res,201,list);
      }
      if(path==='/api/automations'){
        if(req.method==='GET') return json(res,200,{rules,runs:runs.slice(0,50),configured:false});
        if(req.headers.origin && new URL(req.headers.origin).host!==req.headers.host) return json(res,403,{});
        let raw=''; for await(const chunk of req){raw+=chunk;if(raw.length>32000)return json(res,413,{});}
        const b=JSON.parse(raw);
        const rule=rules.find(r=>r.id===b.id);
        if (req.method === 'POST' || req.method === 'PUT') {
          if (!['email','followup'].includes(b.action) || !['created',...stages].includes(b.event) ||
              ![b.name,b.subject,b.message].every(v=>typeof v==='string' && v.trim()) ||
              b.name.length>120 || b.subject.length>200 || b.message.length>(b.action==='followup'?200:8000) || /[\r\n]/.test(b.subject)) {
            return json(res,400,{error:'Confira o nome, o gatilho e a ação.'});
          }
          const values = {name:b.name.trim(), subject:b.subject.trim(), event:b.event, action:b.action, message:b.message.trim()};
          if (req.method === 'POST') {
            rules.push({...values,id:rules.length+1,enabled:true});
            return json(res,201,{});
          }
          if (!rule) return json(res,404,{error:'Regra não encontrada.'});
          Object.assign(rule,values);
          return json(res,200,{});
        }
        if(req.method==='PATCH' && rule && typeof b.enabled==='boolean'){rule.enabled=b.enabled;return json(res,200,{});}
        return json(res,400,{error:'Regra inválida'});
      }
      if (path === '/api/crm') return json(res, 200, { stages, ...tables });
      if (path === '/api/integrations') return json(res, 200, { kommo: emptySettings, meeventos: emptySettings });
      const match = /^\/api\/(companies|contacts|deals)(?:\/(\d+))?$/u.exec(path);
      if (match && (req.method === (match[2] ? 'PUT' : 'POST') ||
          (match[1] === 'deals' && match[2] && ['PATCH','DELETE'].includes(req.method)))) return await save(req, res, match[1], match[2]);
      return json(res, 501, { error: 'A consulta a serviços externos está desativada nesta prévia.' });
    }
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    const localPath = relative(root, file);
    if (localPath.startsWith('..') || isAbsolute(localPath)) return res.writeHead(403).end();
    const type = types[extname(file)];
    if (!type) return res.writeHead(404).end();
    const content = await readFile(file, 'utf8');
    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(localPath === 'index.html' ? previewHtml(content) : content);
  } catch (error) {
    if (error.code === 'ENOENT') return res.writeHead(404).end();
    return json(res, 400, { error: 'Não foi possível ler a solicitação.' });
  }
}).listen(port, '127.0.0.1', () => console.log('Prévia CRM: http://127.0.0.1:' + port));
