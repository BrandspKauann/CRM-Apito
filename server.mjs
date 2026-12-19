import {handleBrainSegments} from './brain-segments-api.mjs';
import {deleteContactSegment, listContactSegments, segmentData, validContactSegmentId, validSegment, saveSegment} from './contact-segments.mjs';
import {rulesApi,writeDeal} from './automations.mjs';
import {handleSmtpIntegration} from './smtp-integration.mjs';
import {handleAutomationFlows} from './automation-flow-api.mjs';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {query, transaction} from './db.mjs';
import {loadBrandRegister, provisionalBrandSource} from './brand-register.mjs';
import {commercialHistorySql, attachCommercialHistory} from './commercial-history.mjs';
import {secureApi} from "./security.mjs";
import {confirmPassword,handleAuth, requireAuth, authenticatedUsername, authenticatedSessionDigest, legacyAccountUsernames} from './auth.mjs';
import {handleTaskReminders} from './task-reminders.mjs';
import {handleStaffing, handleStaffingInvite} from './staffing.mjs';
import {handleStaffingCast} from './staffing-cast.mjs';
import {handleIntegration, readKommoChanges, readKommoIncoming, readMeEventos} from './integrations.mjs';
import {handleEventTravel} from './event-travel.mjs';
import {handleVoiceTasks} from './voice-tasks.mjs';
import {handleEventWorkflow} from './event-workflow.mjs';
import {handleEventProposals, handlePublicEventProposal} from './event-proposals.mjs';
import {handleDealProposals} from './deal-proposals.mjs';
import {handlePublicDealProposal} from './deal-response.mjs';
import {handleServiceOrders} from './service-orders.mjs';
import {handleEventTeam} from './event-team.mjs';
import {handleOperations} from './operations.mjs';
import {handleCommercialWorkspace, opportunityLinkRequired} from './commercial-workspace.mjs';
import {handleRecordActivity, normalizeLeadOriginOverride} from './record-activity.mjs';
import {handleDashboard} from './intelligent-dashboard.mjs';
import {handleTraffic} from './paid-traffic.mjs';
import {dealCardsSql,dealCard,archiveDealSql} from './lead-cards.mjs';
import {leadOrigins, leadOriginPeriods} from './lead-origins.mjs';
import {handleWebsiteLeads} from './website-leads.mjs';
import {financeDashboardMonth, financeDashboardSql, buildFinanceDashboard} from './finance-dashboard.mjs';
import {FinanceBalanceError, readFinanceBalance, saveFinanceBalance} from './finance-balance.mjs';
import {handleNfse, handleNfseConnector} from './nfse.mjs';
import {handleWhatsApp} from './whatsapp-api.mjs';
import {dashboardCommercial} from './dashboard-commercial.mjs';
import {dashboardMarketing} from './dashboard-marketing.mjs';
import {followUpError, writableFields} from './follow-up.mjs';
import {handleDeveloperManagement,handleDeveloperPublic} from './developer-api.mjs';
import {handleKommoSyncHealth,handleKommoSyncWorker} from './kommo-sync-worker-api.mjs';

const fields = {
  companies: ['name', 'city'],
  contacts: ['name', 'company', 'email', 'phone'],
  deals: ['name', 'contact', 'company', 'amount', 'stage', 'notes', 'next_action', 'follow_up_on'],
};
const assets = {
  '/security.js':['security.js','text/javascript'],
  '/mobile.css': ['mobile.css', 'text/css'],
  '/mobile-commercial.css': ['mobile-commercial.css', 'text/css'],
  '/mobile-dashboard.css': ['mobile-dashboard.css', 'text/css'],
  '/mobile-operations.css': ['mobile-operations.css', 'text/css'],
  '/mobile-whatsapp.css': ['mobile-whatsapp.css', 'text/css'],
  '/mobile.js': ['mobile.js', 'text/javascript'],
  '/security.css':['security.css','text/css'],
  '/manual-apito/05-Financeiro.png': ['manual-apito/05-Financeiro.png','image/png'],
  '/manual-apito/04-Convite.png': ['manual-apito/04-Convite.png','image/png'],
  '/manual-apito/03-Producao.png': ['manual-apito/03-Producao.png','image/png'],
  '/manual-apito/02-Proposta.png': ['manual-apito/02-Proposta.png','image/png'],
  '/manual-apito/01-Eventos.png': ['manual-apito/01-Eventos.png','image/png'],
  '/': ['index.html', 'text/html'],
  '/documentacao-api': ['documentacao-api.html','text/html'],
  '/documentacao-api.html': ['documentacao-api.html','text/html'],
  '/documentacao-api.css': ['documentacao-api.css','text/css'],
  '/documentacao-api.js': ['documentacao-api.js','text/javascript'],
  '/openapi.json': ['openapi.json','application/json'],
  '/smtp-settings.js': ['smtp-settings.js','text/javascript'],
  '/smtp-settings.css': ['smtp-settings.css','text/css'],
  '/developer-integrations.js': ['developer-integrations.js','text/javascript'],
  '/developer-integrations.css': ['developer-integrations.css','text/css'],
  '/favicon.png': ['favicon.png', 'image/png'],
  '/style.css': ['style.css', 'text/css'],
  '/executive-theme.css': ['executive-theme.css', 'text/css'],
  '/auth.css': ['auth.css', 'text/css'],
  '/dashboard.css': ['dashboard.css', 'text/css'],
  '/intelligent-dashboard.js': ['intelligent-dashboard.js', 'text/javascript'],
  '/intelligent-dashboard.css': ['intelligent-dashboard.css', 'text/css'],
  '/paid-dashboard.css': ['paid-dashboard.css', 'text/css'],
  '/paid-dashboard.js': ['paid-dashboard.js', 'text/javascript'],
  '/paid-metrics.js': ['paid-metrics.js', 'text/javascript'],
  '/lead-origins.js': ['lead-origins.js', 'text/javascript'],
  '/finance-dashboard.js': ['finance-dashboard.js', 'text/javascript'],
  '/finance-dashboard.css': ['finance-dashboard.css', 'text/css'],
  '/nfse.js': ['nfse.js', 'text/javascript'],
  '/nfse-issue.js': ['nfse-issue.js', 'text/javascript'],
  '/nfse.css': ['nfse.css', 'text/css'],
  '/nfse-connector.ps1': ['nfse-connector.ps1', 'text/plain'],
  '/whatsapp.js': ['whatsapp.js', 'text/javascript'],
  '/whatsapp.css': ['whatsapp.css', 'text/css'],
  '/pipeline.css': ['pipeline.css', 'text/css'],
  '/relationships.css': ['relationships.css', 'text/css'],
  '/record-dialog.css': ['record-dialog.css', 'text/css'],
  '/contact-methods.js': ['contact-methods.js', 'text/javascript'],
  '/record-dialog.js': ['record-dialog.js', 'text/javascript'],
  '/dialog-dismiss.js': ['dialog-dismiss.js', 'text/javascript'],
  '/brain-segments.js': ['brain-segments.js','text/javascript'],
  '/brain-segments.css': ['brain-segments.css','text/css'],
  '/segments.js': ['segments.js','text/javascript'],
  '/staffing-cast.js': ['staffing-cast.js','text/javascript'],
  '/staffing-cast.css': ['staffing-cast.css','text/css'],
  '/gestao-eventos.js': ['gestao-eventos.js','text/javascript'],
  '/event-team.js': ['event-team.js','text/javascript'],
  '/deal-proposals.js': ['deal-proposals.js','text/javascript'],
  '/deal-proposals.css': ['deal-proposals.css','text/css'],
  '/service-orders.js': ['service-orders.js','text/javascript'],
  '/service-orders.css': ['service-orders.css','text/css'],
  '/production-pricing.js': ['production-pricing.js','text/javascript'],
  '/gestao-eventos.css': ['gestao-eventos.css','text/css'],
  '/event-proposals.js': ['event-proposals.js','text/javascript'],
  '/event-travel.js': ['event-travel.js','text/javascript'],
  '/event-proposals.css': ['event-proposals.css','text/css'],
  '/voice-tasks.js': ['voice-tasks.js','text/javascript'],
  '/voice-tasks.css': ['voice-tasks.css','text/css'],
  '/event-travel.css': ['event-travel.css','text/css'],
  '/operations.js': ['operations.js','text/javascript'],
  '/operations.css': ['operations.css','text/css'],
  '/task-reminders.js': ['task-reminders.js','text/javascript'],
  '/task-reminders.css': ['task-reminders.css','text/css'],
  '/task-reminders-sw.js': ['task-reminders-sw.js','text/javascript'],
  '/commercial-workspace.js': ['commercial-workspace.js','text/javascript'],
  '/commercial-workspace.css': ['commercial-workspace.css','text/css'],
  '/integration-icons/kommo.png': ['integration-icons/kommo.png','image/png'],
  '/integration-icons/meeventos.png': ['integration-icons/meeventos.png','image/png'],
  '/integration-icons/google-analytics.svg': ['integration-icons/google-analytics.svg','image/svg+xml'],
  '/integration-icons/google-search-console.png': ['integration-icons/google-search-console.png','image/png'],
  '/integration-icons/google-ads.svg': ['integration-icons/google-ads.svg','image/svg+xml'],
  '/convite.html': ['convite.html','text/html'],
  '/convite.js': ['convite.js','text/javascript'],
  '/convite.css': ['convite.css','text/css'],
  '/directory.css': ['directory.css', 'text/css'],
  '/segments.css': ['segments.css', 'text/css'],
  '/automation-flows.js': ['automation-flows.js', 'text/javascript'],
  '/automation-flows.css': ['automation-flows.css', 'text/css'],
  '/relationships.js': ['relationships.js', 'text/javascript'],
  '/kommo-import.js': ['kommo-import.js', 'text/javascript'],
  '/stage-art.svg': ['stage-art.svg', 'image/svg+xml'],
  '/app.js': ['app.js', 'text/javascript'],
};
const stages = ['Prospecção', 'Em contato', 'Proposta', 'Perdido', 'Ganho', 'Clientes', 'Finalizado sem desfecho', 'Orçamento aprovado'];
function json(res, status, value) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store'}).end(JSON.stringify(value));
}
function sameOrigin(req) {
  if (!req.headers.origin) return true;
  try { return new URL(req.headers.origin).host === req.headers.host; }
  catch { return false; }
}
function isDatabaseInputError(error) {
  return typeof error?.code === 'string' && (/^23/.test(error.code) || /^22/.test(error.code));
}

async function readJson(req, res, maximumBytes = 32000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const part = Buffer.from(chunk);
    size += part.length;
    if (size > maximumBytes) { json(res, 413, {error:'Texto muito longo'}); return; }
    chunks.push(part);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { json(res, 400, {error:'Dados inválidos'}); }
}

async function financeDashboard(req, res, month) {
  if (req.method !== 'GET') return json(res, 405, {error:'Método inválido'});
  let period;
  try { period = financeDashboardMonth(month ?? undefined); }
  catch (error) {
    if (error instanceof RangeError) return json(res, 400, {error:error.message});
    throw error;
  }
  const [{rows}, balance] = await Promise.all([
    query(financeDashboardSql, [period.start, period.endExclusive, period.today, period.nextWeekEnd]),
    readFinanceBalance(query, period.today)
  ]);
  return json(res, 200, {
    ...buildFinanceDashboard(period, rows, balance?.amount ?? null),
    balanceUpdatedAt: balance?.updatedAt ?? null
  });
}

async function recordFinanceBalance(req, res) {
  if (req.method !== 'PUT') return json(res, 405, {error:'Método inválido'});
  if (!req.headers['content-type']?.startsWith('application/json') || !sameOrigin(req)) {
    return json(res, 403, {error:'Origem ou formato inválido'});
  }
  const body = await readJson(req, res);
  if (body === undefined) return;
  try {
    return json(res, 200, await saveFinanceBalance(query, financeDashboardMonth().today, body?.amount));
  } catch (error) {
    if (error instanceof FinanceBalanceError) return json(res, error.status, {error:error.message});
    throw error;
  }
}

async function decorateCompanies(companies){
      const {entries: brands} = await loadBrandRegister(query);
      for (const company of companies) {
        const brand = brands[company.id];
        if (!company.website && brand) company.website = 'https://' + brand.domain;
        if (brand?.source === provisionalBrandSource && company.name === brand.name) {
          company.name_pending_verification = true;
        }
        if (!company.website && /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i.test(company.name)) {
          company.website = 'https://' + company.name.toLowerCase();
        }
      }
}

// A bounded local burst guard. Provider webhooks use their own authentication and quotas.
const bursts=new Map();
function requestGuard(req){
 if(req.url.length>8192)return 414;
 if(!['GET','HEAD','OPTIONS','POST','PUT','PATCH','DELETE'].includes(req.method))return 405;
 const path=req.url.split('?')[0];
 if(!path.startsWith('/api/'))return 0;
 if(/[\\\x00-\x1f]|%(?:00|0a|0d|5c)/i.test(path))return 400;
 if(!/^\/api\/(login|register|auth|security|crm)(?:\/|$)/.test(path))return 0;
 const ip=process.env.VERCEL?req.headers['x-vercel-forwarded-for']:req.socket?.remoteAddress;
 if(!ip)return 0;
 const now=Date.now(),key=ip+'|'+(path.startsWith('/api/crm')?'records':'auth');
 const entry=bursts.get(key);
 if(!entry||entry.until<=now){
   if(bursts.size>=8192)bursts.delete(bursts.keys().next().value);
   bursts.set(key,{until:now+60000,count:1});return 0;
 }
 return ++entry.count>180?429:0;
}
export async function handler(req, res) {
  try {
    const blocked=requestGuard(req);
    if(blocked)return json(res,blocked,{error:'Requisição recusada.'});
    if (await handleAuth(req, res)) return;
    if (req.method === 'GET' && Object.hasOwn(assets, req.url)) {
      const [filename, mime] = assets[req.url];
      const content = await readFile(new URL('./public/' + filename, import.meta.url));
      res.writeHead(200, {'Content-Type':mime + '; charset=utf-8', 'Cache-Control':'no-cache'}).end(content);
      return;
    }
    if (await handleStaffingInvite(req, res, {query, transaction})) return;
    if (await handleWebsiteLeads(req, res, {transaction, readJson, json})) return;
    if (await handleNfseConnector(req, res, {query, transaction, readJson, json})) return;
    if (await handleKommoSyncWorker(req,res,{query,transaction})) return;
    if (await handleDeveloperPublic(req,res,{query,transaction,legacyUsers:legacyAccountUsernames()})) return;
    const eventDeps = {query, transaction, json, readJson, sameOrigin, username:authenticatedUsername, authenticatedUsername};
    if (await handlePublicEventProposal(req, res, eventDeps)) return;
    if (await handlePublicDealProposal(req,res,eventDeps)) return;
    if (!await requireAuth(req, res)) return;
    if(await secureApi(req,res,{user:authenticatedUsername(req),digest:authenticatedSessionDigest(req),
      readJson,json,sameOrigin,checkUser:confirmPassword}))return;
    if (await handleSmtpIntegration(req,res,eventDeps)) return;
    if (await handleEventTeam(req,res,eventDeps)) return;
    if (await handleDealProposals(req,res,eventDeps)) return;
    if (await handleServiceOrders(req,res,eventDeps)) return;
    if (await handleKommoSyncHealth(req,res,query)) return;
    if (await handleDeveloperManagement(req,res,{query,transaction,sameOrigin,username:authenticatedUsername})) return;
    if (await handleVoiceTasks(req,res,{...eventDeps,legacyUsers:legacyAccountUsernames()})) return;
    if (await handleTaskReminders(req, res, {
      query, json, sameOrigin, readJson, username:authenticatedUsername,
      sessionDigest:authenticatedSessionDigest, legacyUsers:legacyAccountUsernames(),
    })) return;
    if (await handleNfse(req, res, {query, transaction, json, sameOrigin, readJson, username:authenticatedUsername})) return;
    if (await handleAutomationFlows(req, res, {
      query, transaction, json, sameOrigin, readJson, username: authenticatedUsername, stages
    })) return;
    if (await handleWhatsApp(req, res, {
      query, transaction, json, sameOrigin, readJson, username: authenticatedUsername
    })) return;
    const [path, search] = req.url.split('?', 2);
    if (req.method==='GET' && path==='/api/crm/deals') {
      const {rows:[batch]}=await query(`WITH active AS MATERIALIZED (${dealCardsSql}),
        people AS MATERIALIZED (SELECT id,name,email,phone,company,emails,phones FROM brain.contacts
          WHERE merged_into IS NULL AND id IN (SELECT contact FROM active))
        SELECT coalesce((SELECT json_agg(a ORDER BY id DESC) FROM active a),'[]') deals,
          coalesce((SELECT json_agg(p) FROM people p),'[]') contacts,
          coalesce((SELECT json_agg(c) FROM brain.companies c WHERE id IN
            (SELECT company FROM active UNION SELECT company FROM people)),'[]') companies,
          json_build_object('contacts',(SELECT count(*) FROM brain.contacts WHERE merged_into IS NULL),
            'companies',(SELECT count(*) FROM brain.companies)) totals`);
      return json(res,200,{...batch,stages,deals:batch.deals.map(dealCard)});
    }
    if(req.method==='GET' && path==='/api/crm/events'){
      const {rows:[links]}=await query(`WITH linked AS MATERIALIZED (SELECT id,name,contact FROM crm.deals
        WHERE id IN (SELECT deal_id FROM crm.operation_events))
        SELECT coalesce((SELECT json_agg(d) FROM linked d),'[]') deals,
        coalesce((SELECT json_agg(p) FROM (SELECT id,name FROM brain.contacts WHERE merged_into IS NULL AND
          id IN (SELECT contact_id FROM crm.operation_events UNION SELECT contact FROM linked)) p),'[]') contacts`);
      return json(res,200,links);
    }
    if(req.method==='GET' && (path==='/api/crm/contacts'||path==='/api/crm/companies')){
      const params=new URLSearchParams(search);
      const offset=Number(params.get('offset')||0);
      if(!Number.isInteger(offset)||offset<0||offset>10000000)return json(res,400,{error:'Página inválida'});
      const people=path.endsWith('/contacts');
      const base=people?`SELECT p.id,p.name,p.phone,p.email,p.phones,p.emails,p.company,c.name AS company_name
          FROM brain.contacts p LEFT JOIN brain.companies c ON c.id=p.company WHERE p.merged_into IS NULL`
        :'SELECT * FROM brain.companies';
      const {rows:[batch]}=await query(`SELECT (SELECT count(*)::int FROM ${people?'brain.contacts WHERE merged_into IS NULL':'brain.companies'}) AS total,
        coalesce((SELECT json_agg(r ORDER BY id DESC) FROM (${base} ORDER BY 1 DESC LIMIT 50 OFFSET $1) r),'[]') AS rows`,[offset]);
      if(!people)await decorateCompanies(batch.rows);
      return json(res,200,batch);
    }
    if (path === '/api/lead-origins') {
      if (req.method !== 'GET') return json(res, 405, {error:'Método inválido.'});
      const params = new URLSearchParams(search);
      const period = params.get('period');
      if (period !== null) {
        if (!leadOriginPeriods.includes(period)) return json(res, 400, {error:'Período inválido.'});
        return json(res, 200, await leadOrigins(query, period));
      }
      const days = params.get('days') ?? '30';
      if (!['7','30','90'].includes(days)) return json(res, 400, {error:'Escolha 7, 30 ou 90 dias.'});
      return json(res, 200, await leadOrigins(query, Number(days)));
    }
    if (path === '/api/finance-dashboard') {
      return await financeDashboard(req, res, new URLSearchParams(search).get('month'));
    }
    if (path === '/api/finance-dashboard/balance') return await recordFinanceBalance(req, res);
    if (path.startsWith('/api/paid-traffic') && await handleTraffic(req,res,{query,json})) return;
    if (await handleDashboard(req, res, {query, readKommoChanges, commercial: dashboardCommercial, marketing: dashboardMarketing})) return;
    if (req.method === 'GET' && req.url === '/api/data-source') {
      const {rows: [source]} = await query("SELECT current_database() AS database, current_user AS application_role, current_setting('search_path') AS namespaces");
      json(res, 200, {name: source.database === 'brain_apito' ? 'Brain Apito' : 'Base configurada', ...source});
      return;
    }
    if (await handleBrainSegments(req,res)) return;
    if (await handleStaffingCast(req, res, {query, transaction})) return;
    if (await handleStaffing(req, res, {query, transaction})) return;
    if (await handleEventProposals(req, res, eventDeps)) return;
    if (await handleEventWorkflow(req, res, eventDeps)) return;
    if (await handleEventTravel(req, res, eventDeps)) return;
    if (await handleOperations(req, res, {query, transaction, readMeEventos, authenticatedUsername})) return;
    if (await handleRecordActivity(req, res, {query, json})) return;
    if (await handleCommercialWorkspace(req, res, stages, readKommoIncoming)) return;
    if (await handleIntegration(req, res)) return;
    if (req.method === 'GET' && path === '/api/commercial-history') {
      const selected = new URLSearchParams(search).get('ids');
      if(selected && !/^[0-9]{1,10}(,[0-9]{1,10}){0,49}$/.test(selected)) return json(res,400,{error:'Seleção inválida'});
      const imported = await query("SELECT to_regclass('crm_enrichment.crm_contact_sources') IS NOT NULL AND to_regclass('crm_enrichment.meeventos_crosswalk') IS NOT NULL AND to_regclass('kommo_import.sync_state') IS NOT NULL AS available");
      const evidence = imported.rows[0].available ? await transaction(async client => {
        await client.query("SET LOCAL statement_timeout='12s'");
        await client.query('SET LOCAL jit=off');
        await client.query('SET LOCAL enable_nestloop=off');
        return (await (selected ? client.query('SELECT * FROM ('+commercialHistorySql+') h WHERE contact_id=ANY($1::int[])',[selected.split(',')]) : client.query(commercialHistorySql))).rows;
      }) : [];
      const contacts = [...new Set(evidence.map(row => row.contact_id))].map(id => ({id}));
      attachCommercialHistory(contacts, evidence);
      json(res, 200, contacts);
      return;
    }
    if (req.method === 'GET' && req.url === '/api/crm') {
      const data = {stages};
      const results = await Promise.all([
        query('SELECT * FROM companies ORDER BY id DESC'),
        query('SELECT id,name,email,phone,company,address_book_id,emails,phones FROM brain.contacts WHERE merged_into IS NULL ORDER BY id DESC'),
        query(dealCardsSql),
      ]);
      results[2].rows=results[2].rows.map(dealCard);
      for (const person of results[1].rows) {
        if (!person.emails) delete person.emails;
        if (!person.phones) delete person.phones;
      }
      Object.keys(fields).forEach((table, index) => { data[table] = results[index].rows; });
      await decorateCompanies(data.companies);
      json(res, 200, data);
      return;
    }
    if (req.method === 'GET' && req.url === '/api/portfolio-history') return json(res,200,await segmentData(true));
    if (path === '/api/contact-segments/lists') {
      if (req.method !== 'GET') return json(res,405,{error:'Método inválido.'});
      return json(res,200,{lists:await listContactSegments()});
    }
    const segmentList = /^\/api\/contact-segments\/lists\/([^/]+)$/.exec(path);
    if (segmentList) {
      if (req.method !== 'DELETE') return json(res,405,{error:'Método inválido.'});
      if (!sameOrigin(req)) return json(res,403,{error:'Origem inválida.'});
      const id = segmentList[1];
      if (!validContactSegmentId(id)) return json(res,400,{error:'Identificador de lista inválido.'});
      const {deleted,dependency} = await deleteContactSegment(id);
      if (dependency !== undefined) return json(res,409,{error:`A lista está em uso na automação “${dependency}”. Remova o vínculo antes de excluir.`});
      if (!deleted) return json(res,404,{error:'Lista segmentada não encontrada.'});
      return json(res,200,{deleted:true});
    }
    const segments = req.url === '/api/contact-segments';
    if (segments && req.method === 'GET') return json(res,200,await segmentData());
    const match = /^\/api\/(companies|contacts|deals)(?:\/(\d+))?$/.exec(req.url);
    const automation = req.url === '/api/automations';
    if (automation && req.method === 'GET') return await rulesApi(req,res,null,stages,json);
    if (!match && !automation && !segments) { json(res, 404, {error:'Recurso não encontrado'}); return; }
    const [, table, id] = match || [];
    const moveDeal = table === 'deals' && id && req.method === 'PATCH';
    const deleteDeal = table === 'deals' && id && req.method === 'DELETE';
    if (!deleteDeal && !automation && !moveDeal && req.method !== (id ? 'PUT' : 'POST')) { json(res, 405, {error:'Método inválido'}); return; }
    if (!req.headers['content-type']?.startsWith('application/json') || !sameOrigin(req)) {
      json(res, 403, {error:'Origem ou formato inválido'}); return;
    }
    if (deleteDeal) {
      const result = await query(archiveDealSql, [id,authenticatedUsername(req)]);
      return json(res, result.rowCount ? 200 : 404, result.rows[0] || {error:'Oportunidade não encontrada.'});
    }
    const body = await readJson(req, res);
    if (body === undefined) return;
    if (segments) {
      if (!validSegment(body)) return json(res,400,{error:'Confira o nome, o período e os filtros da lista.'});
      try { return json(res,201,await saveSegment(body)); }
      catch (error) {
        if (error.code === '23505') return json(res,409,{error:'Já existe uma lista com esse nome.'});
        throw error;
      }
    }
    if (automation) return await rulesApi(req,res,body,stages,json);
    if (moveDeal) {
      if (!stages.includes(body?.stage)) { json(res, 400, {error:'Etapa inválida'}); return; }
      const result = await writeDeal(`
        UPDATE deals SET stage=$1 WHERE id=$2 AND (contact IS NOT NULL OR company IS NOT NULL) RETURNING id,stage
      `,[body.stage,id],id,null,authenticatedUsername(req));
      if (!result.rowCount) {
        const exists = await query('SELECT id FROM deals WHERE id=$1 AND NOT EXISTS (SELECT FROM crm.deal_archives WHERE deal_id=$1)',[id]);
        return exists.rowCount ? json(res,409,{error:opportunityLinkRequired}) : json(res,404,{error:'Negócio não encontrado'});
      }
      json(res, 200, result.rows[0]); return;
    }
    if (!body || typeof body.name !== 'string' || !body.name.trim()) {
      json(res, 400, {error:'Informe um nome'}); return;
    }
    if (table === 'deals') {
      const error = (!body.contact && !body.company) ? opportunityLinkRequired : followUpError(body);
      if (error) { json(res, 400, {error}); return; }
    }
    if (table==='deals' && body.contact && /^[1-9][0-9]{0,8}$/.test(String(body.contact))) {
      const {rows:[contact]}=await query('SELECT merged_into FROM brain.contacts WHERE id=$1',[body.contact]);
      if (contact?.merged_into) body.contact=contact.merged_into;
    }
    const cols = writableFields(fields[table], body, Boolean(id));
    if (table==='contacts') {
      for (const key of ['phones','emails']) {
        if (!Object.hasOwn(body,key)) continue;
        const list=body[key];
        if (!Array.isArray(list) || list.length>30 || list.some(value=>typeof value!=='string' ||
          (key==='phones' ? value.length>60 || !/^[+\d\s()[\].-]+$/.test(value) || !/^\d{8,17}$/.test(value.replace(/\D/g,''))
            : value.length>254 || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(value)))) {
          return json(res,400,{error:'Confira os telefones e e-mails do contato.'});
        }
        cols.push(key);
      }
    }
    let originOverride;
    if (table === 'deals' && Object.hasOwn(body, 'lead_origin_override')) {
      originOverride = normalizeLeadOriginOverride(body.lead_origin_override);
      if (originOverride === undefined) return json(res,400,{error:'Informe uma origem válida com até 100 caracteres.'});
      cols.push('lead_origin_override');
    }
    const values = cols.map(key => {
      if (key==='emails'||key==='phones') return body[key].map(value=>value.trim());
      if (key === 'contact' || key === 'company') return body[key] ? Number(body[key]) : null;
      if (key === 'amount') return Number(body[key] ?? 0);
      if (key === 'follow_up_on') return body[key] || null;
      if (key === 'lead_origin_override') return originOverride;
      return String(body[key] ?? '').trim();
    });
    if (cols.some((key, index) => (key === 'company' || key === 'contact') && values[index] !== null &&
        (!Number.isSafeInteger(values[index]) || values[index] < 1)) ||
        (table === 'deals' && (!stages.includes(body.stage) || !Number.isFinite(Number(body.amount)) || Number(body.amount) < 0))) {
      json(res, 400, {error:'Verifique o valor e a etapa'}); return;
    }
    const placeholders = cols.map((_, index) => '$' + (index + 1));
    const sql = id
      ? `UPDATE ${table} SET ${cols.map((key, index) => key + ' = ' + placeholders[index]).join(', ')} WHERE id = $${cols.length + 1} RETURNING id`
      : `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING id`;
    const params = id ? [...values, Number(id)] : values;
    if (table === 'contacts') {
      const company = body.company ? Number(body.company) : null;
      const normalizeName = value => value.normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase().replace(/\s+/g,' ');
      const name = normalizeName(body.name);
      const email = String(body.email || '').trim().toLowerCase();
      const result = await transaction(async client => {
        await client.query('SELECT pg_advisory_xact_lock(91372,$1::integer)',[company || 0]);
        const existing = id ? (await client.query('SELECT id,name,company,email,merged_into FROM brain.contacts WHERE id=$1 FOR UPDATE',[id])).rows[0] : null;
        if (existing?.merged_into) return {duplicate:existing.merged_into};
        const matches = await client.query(`SELECT DISTINCT contact_id AS id FROM brain.contact_identities
          WHERE ($1::int IS NULL OR contact_id<>$1) AND (
            (kind='phone' AND key IN (SELECT brain.phone_key(v) FROM unnest($2::text[]) v)) OR
            (kind='email' AND key IN (SELECT lower(trim(v)) FROM unnest($3::text[]) v))
          ) AND NOT EXISTS (SELECT FROM brain.contact_identities prior WHERE prior.contact_id=$1
             AND prior.kind=contact_identities.kind AND prior.key=contact_identities.key) LIMIT 1`,
          [id||null,[body.phone,...(body.phones||[])],[email,...(body.emails||[])]]);
        if (matches.rowCount) return {duplicate:matches.rows[0].id};
        if (!existing || normalizeName(existing.name)!==name || existing.company!==company) {
          const candidates = await client.query('SELECT id,name FROM contacts WHERE merged_into IS NULL AND company IS NOT DISTINCT FROM $1::integer AND ($2::integer IS NULL OR id<>$2)',[company,id || null]);
          const duplicate=candidates.rows.find(row=>normalizeName(row.name)===name);
          if (duplicate) return {duplicate:duplicate.id};
        }
        return client.query(sql,params);
      });
      if (result.duplicate) return json(res,409,{code:'duplicate_contact',id:result.duplicate,error:'Já existe um contato com este telefone, e-mail ou nome na empresa. Abra o cadastro existente (#'+result.duplicate+').'});
      return result.rowCount ? json(res,id ? 200 : 201,result.rows[0]) : json(res,404,{error:'Contato não encontrado.'});
    }
    const result = table === 'deals' ? await writeDeal(sql,params,id,!id && body.fromSegment === true && body.contact ? {contact:Number(body.contact),stage:body.stage} : null,authenticatedUsername(req)) : await query(sql,params);
    if (!result.rowCount) { json(res, 404, {error:'Registro não encontrado'}); return; }
    json(res, id || result.skipped ? 200 : 201, {id:result.rows[0].id, ...(result.skipped && {skipped:true})});
  } catch (error) {
    if (error.code==='23505' && error.constraint==='contact_identity_unique')
      return json(res,409,{code:'duplicate_contact',error:'Telefone ou e-mail já cadastrado. Abra o contato existente.'});
    console.error('Falha ao atender requisição do CRM:', error?.code || error?.name);
    json(res, isDatabaseInputError(error) ? 400 : 503, {
      error: isDatabaseInputError(error) ? 'Verifique os dados e os vínculos.' : 'Serviço temporariamente indisponível.',
    });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  http.createServer(handler).listen(Number(process.env.PORT || 4317), process.env.BIND_HOST || '127.0.0.1');
}
