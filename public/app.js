const $ = selector => document.querySelector(selector);
const pages = {
  dashboard: 'Dashboard',
  finance: 'Financeiro',
  nfse: 'Notas fiscais',
  companies: 'Empresas',
  contacts: 'Contatos',
  segments: 'Segmentação de contatos',
  deals: 'Negócios',
  commercialPipelines: 'Funis de vendas',
  commercialTasks: 'Tarefas e retornos',
  commercialInbox: 'Novos leads',
  leadOrigins: 'Origem dos leads',
  commercialConversations: 'Conversas',
  whatsapp: 'WhatsApp',
  eventManagement: 'Gestão de Eventos',
  serviceOrders: 'Ordens de serviço',
  operations: 'Produção e cadastros',
  venueList: 'Locais de eventos',
  inventoryList: 'Estoque',
  partnerList: 'Parceiros e fornecedores',
  casting: 'Casting / equipe',
  automations: 'Automações',
  manualApito: 'MANUAL APITO',
  integrations: 'Integrações'
};
const navigationGroups = [
  {title: 'CRM', pages: ['dashboard']},
  {title: 'Comercial', pages: ['commercialInbox', 'leadOrigins', 'deals', 'commercialPipelines', 'commercialTasks', 'commercialConversations', 'whatsapp', 'contacts', 'companies', 'segments']},
  {title: 'Operação', pages: ['eventManagement', 'serviceOrders', 'operations', 'venueList', 'inventoryList', 'partnerList', 'casting']},
  {title: 'Gestão', pages: ['finance', 'nfse', 'integrations', 'automations', 'manualApito']}
];
const commercialPages = ['commercialPipelines', 'commercialTasks', 'commercialInbox', 'commercialConversations'];
const operationViews = {
  operations: 'operations', venueList: 'operations:venues',
  inventoryList: 'operations:inventory', partnerList: 'operations:partners'
};
const pageAnchors = {
  contacts:'#contacts', companies:'#companies', manualApito: '#manual-apito/pos-venda', eventManagement: '#gestao-de-eventos', dashboard: '#dashboard', leadOrigins: '#origem-dos-leads', finance: '#financeiro', operations: '#operacao', venueList: '#locais', inventoryList: '#estoque',
  serviceOrders: '#ordens-de-servico',
  partnerList: '#parceiros', casting: '#casting', whatsapp: '#whatsapp', automations: '#automacoes',
  segments: '#segmentacao-de-contatos', nfse: '#notas-fiscais', deals: '#negocios', commercialTasks: '#tarefas'
};
function taskFromHash() {
  const id = Number(location.hash.match(/^#tarefas\/([1-9]\d*)$/)?.[1]);
  return Number.isSafeInteger(id) ? id : undefined;
}
const singular = { companies: 'empresa', contacts: 'contato', deals: 'oportunidade' };
const labels = {
  name: 'Nome', city: 'Cidade', email: 'E-mail', phone: 'Telefone',
  company: 'Empresa', amount: 'Valor (R$)', contact: 'Contato',
  stage: 'Etapa', notes: 'Observações', next_action: 'Próxima ação', follow_up_on: 'Data de acompanhamento',
  lead_origin_override: 'Origem do lead'
};
const keys = {
  companies: ['name', 'city'],
  contacts: ['name', 'company', 'email', 'phone'],
  deals: ['name', 'contact', 'company', 'amount', 'stage', 'next_action', 'follow_up_on', 'notes']
};
const iconPaths = {
  building: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 21v-4h6v4M8 7h2m4 0h2M8 11h2m4 0h2"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v2"/>',
  chart: '<path d="M4 20V4m0 16h16M8 16l4-5 3 2 5-7"/><path d="M17 6h3v3"/>',
  plug: '<path d="M9 3v5m6-5v5M7 8h10v4a5 5 0 0 1-10 0V8Zm5 9v4"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14-5L3 9m0-5v5h5m-4 4a8 8 0 0 0 14 5l3-3m0 5v-5h-5"/>',
  panel: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M15 5v14"/>',
  briefcase: '<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V4h8v3M3 13h18"/>',
  history: '<path d="M3 12a9 9 0 1 1 3 6.7M3 5v7h7m2-5v5l3 2"/>',
  send: '<path d="m21 3-6.5 18-4-7.5L3 9.5 21 3Zm0 0-10.5 10.5"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  drop: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  close: '<path d="m5 5 14 14M19 5 5 19"/>',
  edit: '<path d="m14 6 4 4M4 16v4h4L20 8a2.8 2.8 0 0 0-4-4Z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a16 16 0 0 1 0 18 16 16 0 0 1 0-18Z"/>',
  envelope: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  phone: '<path d="M5 3h4l2 5-3 2a13 13 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2Z"/>',
  pin: '<path d="M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2"/>',
  check: '<path d="m5 12 4 4L19 6"/>'
};
// Solid silhouettes and a second ink for the navigation emblems.
const navEmblems = {
  manualApito: '<path d="M2 4q5-1 9 2v15q-4-3-9-2zm20 0q-5-1-9 2v15q4-3 9-2z"/>',

  automations: '<path d="M14 1 3 14h8l-1 9L22 9h-9z"/>',
  dashboard: '<path d="M2 3h2v17h18v2H2zM7 13h3v5H7zm5-4h3v9h-3z"/><path class="ink-accent" d="M17 5h4v13h-4z"/>',
  finance: '<path d="M2 5h19v4H2zm0 5h20v11H2z"/><path class="ink-accent" d="M14 12h9v7h-9z"/><circle class="ink-cut" cx="17" cy="15.5" r="1.2"/>',
  nfse: '<path d="M5 2h14v20l-3-2-4 2-4-2-3 2z"/><path class="ink-cut" d="M8 6h8v2H8zm0 4h8v2H8zm0 4h5v2H8z"/>',
  companies: '<path d="m2 7 12-5v19H2z"/><path class="ink-accent" d="m16 8 6 3v10h-6z"/><path class="ink-cut" d="M5 9h2v3H5zm5-2h2v3h-2zm-5 7h2v3H5zm5-2h2v3h-2zm-2 6h3v3H8zm10-5h2v3h-2z"/>',
  segments: '<path d="M2 3h20l-7 8H9z"/><path class="ink-accent" d="M9 13h6v6l-6 3z"/>',
  contacts: '<path class="ink-accent" d="m5 4 14-3 3 16-4 1V6H5z"/><path d="M2 7h16v15H2z"/><circle class="ink-cut" cx="10" cy="12" r="2.3"/><path class="ink-cut" d="M5.5 19c0-5.5 9-5.5 9 0z"/>',
  deals: '<path d="M1 4h22l-4 5H5z"/><path class="ink-accent" d="M5.7 11h12.6l-3.5 4H9.2z"/><path d="M9.6 17h4.8v3.2l-4.8 2z"/>',
  commercialPipelines: '<path d="M2 3h5v18H2zm7 0h6v13H9zm8 0h5v8h-5z"/><path class="ink-accent" d="M9 18h6v3H9zm8-5h5v3h-5z"/>',
  commercialTasks: '<path d="M4 4h16v18H4z"/><path class="ink-accent" d="M8 2h8v5H8z"/><path class="ink-cut" d="m7 13 2.8 3 6.4-7 1.8 1.7-8.2 8.8-4.5-4.8z"/>',
  commercialInbox: '<path d="M4 4h16l3 10v7H1v-7z"/><path class="ink-cut" d="M6 7h12l2 6h-4l-2 3h-4l-2-3H4z"/><path class="ink-accent" d="M7 8h10v2H7z"/>',
  commercialConversations: '<path class="ink-accent" d="M8 7h14v11h-3v4l-5-4H8z"/><path d="M2 2h15v12H9l-5 4v-4H2z"/><path class="ink-cut" d="M5 6h9v2H5zm0 4h6v1H5z"/>',
  whatsapp: '<path d="M12 2a9 9 0 0 0-7.8 13.5L2 22l6.7-1.9A9.1 9.1 0 1 0 12 2z"/><path class="ink-cut" d="m8 6-1 2c0 4 4 8 8 8l2-1v-2l-3-1-1 1c-1.5-.5-2.5-1.5-3-3l1-1-1-3z"/>',
  eventManagement: '<path d="M3 5h18v16H3z"/><path class="ink-cut" d="M5 10h14v9H5z"/><path class="ink-accent" d="M6 2h3v5H6zm9 0h3v5h-3zM7 12h4v3H7z"/>',
  operations: '<path d="m2 6 4-4h12l4 4v15H2z"/><path class="ink-cut" d="M4 10h16v9H4z"/><path class="ink-accent" d="M8 12h8v3H8z"/>',
  venueList: '<path d="M12 2a7 7 0 0 1 7 7c0 4.4-7 12-7 12S5 13.4 5 9a7 7 0 0 1 7-7z"/><circle class="ink-cut" cx="12" cy="9" r="2.5"/><path class="ink-accent" d="M5 21h14v2H5z"/>',
  inventoryList: '<path d="M3 4h18v5H3zm1 7h16v11H4z"/><path class="ink-accent" d="M8 14h8v2H8z"/>',
  partnerList: '<path d="M1 6h22v14H1z"/><path class="ink-accent" d="M8 3h8v3H8z"/><path class="ink-cut" d="M3 11h18v2H3z"/><path d="M10 10h4v5h-4z"/>',
  casting: '<circle cx="8" cy="7" r="4"/><path d="M1 21v-3a7 7 0 0 1 14 0v3z"/><circle class="ink-accent" cx="18" cy="9" r="3"/><path class="ink-accent" d="M17 21v-3a9 9 0 0 0-1.3-4.6A5 5 0 0 1 23 18v3z"/>',
  integrations: '<path d="m2 13 4-4 2 2 3-3 1.6 1.6-3 3 1.8 1.8 3-3L16 13l-3 3 1 1-3.5 3.5a5 5 0 0 1-7-7z"/><path class="ink-accent" d="m22 10-3 3-8-8 3-3a5 5 0 0 1 7 0l1 1a5 5 0 0 1 0 7z"/>'
};
function navIcon(page) {
  if(page==='serviceOrders')return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="4" width="14" height="17" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1"/><path d="M9 11h6m-6 4h6"/></svg>';
  return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">' + (page === 'leadOrigins' ? navEmblems.dashboard : navEmblems[page]) + '</svg>';
}
function icon(name, size = 20) {
  return '<svg aria-hidden="true" focusable="false" width="' + size + '" height="' + size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    iconPaths[name] + '</svg>';
}
const money = amount => Number(amount || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
let pageContextId = taskFromHash();
if (location.hash === '#escalas') history.replaceState(null, '', pageAnchors.eventManagement);
let page = pageContextId ? 'commercialTasks' : Object.keys(pageAnchors).find(key => pageAnchors[key] === location.hash) || 'dashboard';
let data, editing, search = '';
let crmDataLoad, crmRecordsLoad;
let crmSession = 0;

function loadCrmRecords() {
  if (crmRecordsLoad) return crmRecordsLoad;
  const request = apiFetch('/api/crm').then(response => {
    if (!response.ok) throw Error('Falha ao carregar o CRM.');
    return response.json();
  });
  crmRecordsLoad = request;
  const clear = () => { if (crmRecordsLoad === request) crmRecordsLoad = undefined; };
  void request.then(clear,clear);
  return request;
}

function ensureCrmData() {
  if (data && !data.partial) return Promise.resolve();
  if (crmDataLoad) return crmDataLoad;
  const request = refresh(false);
  crmDataLoad = request;
  const clear = () => { if (crmDataLoad === request) crmDataLoad = undefined; };
  void request.then(clear,clear);
  return request;
}

async function segmentContext() {
  if (data && !data.partial) return {data,directory};
  const records = await loadCrmRecords();
  return {data:records,directory:{companies:new Map(records.companies.map(row => [row.id,row]))}};
}

async function openSegmentContact(table, id, stillOpen) {
  const session = crmSession;
  const alert = $('#alert');
  const loading = 'Carregando ficha do contato…';
  if (!data || data.partial) {
    alert.textContent = loading;
    try { await ensureCrmData(); }
    catch (error) {
      if (crmSession === session && stillOpen()) alert.textContent = error.message;
      return;
    } finally {
      if (alert.textContent === loading) alert.textContent = '';
    }
  }
  if (crmSession === session && stillOpen()) form(table,id);
}

const directoryPageSize = 50;
let directoryPage = 1, directoryFilter = '', directory;

function normalizeSearch(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
}
function contactValues(row, key) {
  const extra = row[key + 's'];
  return [...new Set([row[key], ...(Array.isArray(extra) ? extra : [])].filter(value => typeof value === 'string' && value.trim()))];
}
function searchDigits(value) {
  return String(value || '').replace(/\D/g, '').replace(/^0055/, '55');
}
function entryPhones(phones) {
  // Keep numbers separate so a search cannot match the end of one and the start of another.
  return phones.map(value => {
    const digits = searchDigits(value);
    return !String(value).trim().startsWith('+') && /^[1-9]\d{9,10}$/.test(digits) ? '55' + digits : digits;
  }).filter(Boolean).join(' ');
}
function buildDirectory(records) {
  const companies = new Map(records.companies.map(row => [row.id, row]));
  const contacts = new Map(records.contacts.map(row => [row.id, row]));
  const contactCounts = new Map();
  const entries = new Map();
  for (const row of records.contacts) {
    if (row.company != null) contactCounts.set(row.company, (contactCounts.get(row.company) || 0) + 1);
    const company = companies.get(row.company);
    const emails = contactValues(row, 'email');
    const phones = contactValues(row, 'phone');
    entries.set(row, {
      text: normalizeSearch([row.name, company?.name, ...emails, ...phones, ...(row.commercial_tags || [])].filter(Boolean).join(' ')),
      digits: entryPhones(phones),
      hasEmail: emails.length > 0
    });
  }
  for (const row of records.companies) {
    entries.set(row, { text: normalizeSearch([row.name, row.city, RecordRelationships.websiteDomain(row.website)].filter(Boolean).join(' ')), digits: '' });
  }
  return { companies, contacts, contactCounts, entries };
}

const directoryFilters = {
  contacts: [['', 'Todos os contatos'], ['phone', 'Com telefone'], ['email', 'Com e-mail'],
    ['sharedPhone', 'Telefone compartilhado'], ['sharedEmail', 'E-mail compartilhado'],
    ['missingEmail', 'Sem e-mail'], ['withoutCompany', 'Sem empresa vinculada'],
    ...['Cliente', 'Orçamento aprovado', 'Oportunidade perdida', 'Perda sem fechamento identificado',
      'Oportunidade em aberto', 'Orçamento finalizado sem desfecho', 'Cancelamento registrado'].map(tag => ['tag/' + tag, tag])],
  companies: [['', 'Todas as empresas'], ['hasContacts', 'Com contatos vinculados'],
    ['noContacts', 'Sem contatos vinculados']]
};
function directoryMatch(query) {
  const term = normalizeSearch(query);
  const digits = /^[+\d\s()\[\].-]+$/.test(term) ? searchDigits(term) : '';
  return row => {
    const entry = directory.entries.get(row);
    return Boolean(entry && (entry.text.includes(term) || (digits && entry.digits.includes(digits))));
  };
}
function directoryRows() {
  const matches = directoryMatch(search);
  if(page==='contacts' && ['sharedPhone','sharedEmail'].includes(directoryFilter)) {
    const group=directory[directoryFilter] ??= ContactMethods.shared(data.contacts,directoryFilter==='sharedPhone'?'phone':'email');
    return data.contacts.filter(row=>group.has(row.id) && matches(row))
      .sort((a,b)=>group.get(a.id).key.localeCompare(group.get(b.id).key) || a.id-b.id);
  }
  return data[page].filter(row => {
    if (!matches(row)) return false;
    if (directoryFilter.startsWith('tag/')) return row.commercial_tags?.includes(directoryFilter.slice(4));
    switch (directoryFilter) {
      case 'phone': return Boolean(directory.entries.get(row).digits);
      case 'email': return directory.entries.get(row).hasEmail;
      case 'missingEmail': return !directory.entries.get(row).hasEmail;
      case 'withoutCompany': return row.company == null;
      case 'hasContacts': return directory.contactCounts.has(row.id);
      case 'noContacts': return !directory.contactCounts.has(row.id);
      default: return true;
    }
  });
}
function parseContactsCsv(input) {
  const text = input.replace(/^\uFEFF/,'');
  const header = text.split(/\r?\n/,1)[0];
  const delimiter = header.includes(';') ? ';' : ',';
  const rows = [];
  let row = [], field = '', quoted = false, closed = false;
  for (let i=0;i<text.length;i++) {
    const char=text[i];
    if (quoted) {
      if (char!=='"') field+=char;
      else if (text[i+1]==='"') { field+='"'; i++; }
      else { quoted=false; closed=true; }
    } else if (char===delimiter) { row.push(field.trim()); field=''; closed=false; }
    else if (char==='\n' || char==='\r') {
      if (char==='\r' && text[i+1]==='\n') i++;
      row.push(field.trim()); if (row.some(Boolean)) rows.push(row);
      row=[]; field=''; closed=false;
    } else if (char==='"' && !field && !closed) quoted=true;
    else if (char==='"' || (closed && char.trim())) throw Error('Aspas inválidas no CSV.');
    else field+=char;
  }
  if (quoted) throw Error('Campo entre aspas incompleto no CSV.');
  row.push(field.trim()); if (row.some(Boolean)) rows.push(row);
  return rows;
}

function mountContactImport(toolbar) {
  const box=document.createElement('details');
  const summary=document.createElement('summary');
  summary.textContent='Importar CSV';
  const help=document.createElement('p');
  help.textContent='Use Nome, Empresa, E-mail e Telefone. Nome é obrigatório. Informe o nome de uma empresa cadastrada ou use a coluna ID da empresa.';
  const file=document.createElement('input');
  file.type='file'; file.accept='.csv,text/csv'; file.setAttribute('aria-label','Arquivo CSV de contatos');
  const status=document.createElement('p');
  status.setAttribute('role','status');
  box.append(summary,help,file,status);
  toolbar.after(box);
  const key=value=>String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim().replace(/\s+/g,' ');
  file.onchange=async () => {
    const selected=file.files[0];
    if (!selected) return;
    let created=0, duplicates=0, rejected=0;
    let issues=[];
    file.disabled=true;
    try {
      await ensureCrmData();
      const [header,...rows]=parseContactsCsv(await selected.text());
      const cols=(header || []).map(key);
      const idx=(...names)=>cols.findIndex(col=>names.includes(col));
      const name=idx('nome','name','nome do contato'), company=idx('empresa','company'), companyId=idx('id da empresa','company_id'), email=idx('email','e-mail'), phone=idx('telefone','phone','celular');
      if (name<0 || !rows.length) throw Error('Inclua o cabeçalho Nome e pelo menos um contato.');
      if (!window.confirm('Importar '+rows.length+' registros do arquivo '+selected.name+'?')) return;
      const byName=new Map();
      for (const item of data.companies) {
        const k=key(item.name);
        byName.set(k,byName.has(k) ? null : item.id);
      }
      for (const [index,row] of rows.entries()) {
        const ref=row[companyId], label=row[company];
        const id=ref ? Number(ref) : label ? byName.get(key(label)) : null;
        const invalidCompany=(ref || label) && (!id || !directory.companies.has(id) || (ref && label && key(directory.companies.get(id).name)!==key(label)));
        if (row.length!==cols.length || !row[name] || invalidCompany) {
          rejected++; if (issues.length<8) issues.push('Registro '+(index+1)+': '+(invalidCompany?'empresa ausente ou ambígua':'nome ou colunas inválidos')); continue;
        }
        const person={name:row[name],company:id,email:row[email] || '',phone:row[phone] || ''};
        const res=await apiFetch('/api/contacts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(person)});
        const result=await res.json();
        if (res.status===409 && result.code==='duplicate_contact') duplicates++;
        else if (res.ok) created++;
        else throw Error('Registro '+(index+1)+': '+(result.error || 'Falha ao importar.'));
        status.textContent='Processados '+(index+1)+' de '+rows.length;
      }
    } catch(error) { issues.push(error.message); }
    finally {
      const message=created+' criados, '+duplicates+' duplicados ignorados, '+rejected+' inválidos. '+issues.join(' · ');
      file.value=''; file.disabled=false; status.textContent=message;
      if (created) {
        try { await refresh(); } catch { /* Imported contacts are already saved. */ }
        if (page==='contacts') $('#alert').textContent=message;
      }
    }
  };
}

function mountDirectoryFilter() {
  const searchBox = $('.search-box');
  $('#search').placeholder = page === 'contacts' ? 'Nome, empresa, e-mail ou telefone' : 'Nome, cidade ou domínio';
  searchBox.insertAdjacentHTML('afterend', '<label class="directory-filter"><span class="sr-only">Filtrar ' +
    pages[page].toLowerCase() + '</span><select id="directory-filter">' +
    directoryFilters[page].map(([value, label]) => '<option value="' + value + '">' + label + '</option>').join('') +
    '</select></label>');
  if (page === 'contacts') mountContactImport(searchBox);
  const select = $('#directory-filter');
  select.value = directoryFilter;
  select.onchange = () => { directoryFilter = select.value; directoryPage = 1; renderRows(); };
}
function directoryPager(start, end, total) {
  if (total <= directoryPageSize) return '';
  return '<div class="directory-pager" role="group" aria-label="Paginação">' +
    '<span aria-live="polite">' + (start + 1) + '–' + end + ' de ' + total.toLocaleString('pt-BR') + '</span>' +
    '<button type="button" data-directory-step="-1"' + (start === 0 ? ' disabled' : '') + '>Anterior</button>' +
    '<button type="button" data-directory-step="1"' + (end === total ? ' disabled' : '') + '>Próxima</button></div>';
}

function mountLinkPicker(key, id) {
  const table = key === 'contact' ? 'contacts' : 'companies';
  const records = data[table];
  const select = $('#fields select[name="' + key + '"]');
  const label = select.closest('label');
  const status = document.createElement('small');
  status.className = 'link-picker-count';
  status.setAttribute('aria-live', 'polite');
  let selected = directory[table].get(id);
  function fill(query) {
    const matches = query.trim() ? records.filter(directoryMatch(query)) : records;
    const options = matches.slice(0, directoryPageSize);
    if (selected && !options.includes(selected)) options.unshift(selected);
    select.replaceChildren(new Option('Sem vínculo', ''));
    for (const row of options) {
      const detail = table === 'contacts' ? [linked('companies', row.company), row.phone || row.email] : [row.city];
      const title = [row.name, ...detail].filter(Boolean).join(' · ');
      select.add(new Option(title, String(row.id), false, row === selected));
    }
    status.textContent = matches.length > directoryPageSize
      ? 'Exibindo os primeiros ' + directoryPageSize + ' de ' + matches.length.toLocaleString('pt-BR') + '. Refine a busca.'
      : matches.length ? '' : 'Nenhum resultado para esta busca.';
  }
  if (records.length > directoryPageSize) {
    const filterLabel = document.createElement('label');
    filterLabel.textContent = key === 'contact' ? 'Buscar contato para vincular' : 'Buscar empresa para vincular';
    const input = document.createElement('input');
    input.type = 'search';
    input.placeholder = key === 'contact' ? 'Nome, e-mail ou telefone' : 'Nome ou cidade';
    input.addEventListener('input', () => {
      selected = directory[table].get(Number(select.value));
      fill(input.value);
    });
    input.addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
    filterLabel.append(input, status);
    label.before(filterLabel);
  }
  fill('');
}

function mountOpportunityPicker(key, id) {
  const isContact = key === 'contact';
  const table = isContact ? 'contacts' : 'companies';
  const entity = isContact ? 'contato' : 'empresa';
  const newLabel = isContact ? 'Novo contato' : 'Nova empresa';
  const select = $('#fields select[name="' + key + '"]');
  const label = select.closest('label');
  label.hidden = true;
  const panel = document.createElement('section');
  panel.className = 'opportunity-picker';
  panel.innerHTML = '<div class="opportunity-picker-heading"><label>Buscar ' + entity +
    '<input type="search" autocomplete="off" maxlength="180"></label><button type="button" class="record-outline" data-link-new>' +
    icon('plus',16) + ' ' + newLabel + '</button></div>' +
    '<div class="opportunity-selection"></div><div class="opportunity-results"></div>' +
    '<fieldset class="opportunity-create" hidden><legend>' + newLabel + '</legend><div class="opportunity-create-fields">' +
    '<label>Nome ' + (isContact ? 'do contato' : 'da empresa') + '<input form="record-link-form" data-new-field="name" maxlength="200" required></label>' +
    (isContact ? '<label>E-mail<input form="record-link-form" type="email" data-new-field="email"></label>' +
      '<label>Telefone<input form="record-link-form" type="tel" data-new-field="phone"></label>' : '<label>Cidade<input form="record-link-form" data-new-field="city"></label>') +
    '</div><div class="opportunity-create-actions"><button type="button" data-link-cancel>Cancelar cadastro</button>' +
    '<button type="button" class="record-outline" data-link-create>Cadastrar e vincular</button></div></fieldset><small role="status"></small>';
  label.after(panel);
  const input = panel.querySelector('input');
  const selection = panel.querySelector('.opportunity-selection');
  const results = panel.querySelector('.opportunity-results');
  const status = panel.querySelector('[role="status"]');
  const draft = panel.querySelector('.opportunity-create');
  const newButton = panel.querySelector('[data-link-new]');
  const createButton = draft.querySelector('[data-link-create]');
  const inputs = [...draft.querySelectorAll('[data-new-field]')];
  const nameInput = inputs[0];
  input.placeholder = isContact ? 'Nome, e-mail ou telefone' : 'Nome da empresa ou cidade';

  function button(text, action) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.onclick = action;
    return element;
  }

  function choose(row) {
    select.replaceChildren(new Option(row?.name || 'Sem vínculo', row?.id ?? '', true, true));
    selection.replaceChildren();
    if (row) selection.append(document.createTextNode(row.name + ' '), button('Remover vínculo', () => {
      choose(null);
      input.focus();
    }));
    input.value = '';
    draft.hidden = true;
    newButton.setAttribute('aria-expanded','false');
    render();
    select.dispatchEvent(new Event('change'));
  }

  function openCreate() {
    if (recordEditorBusy()) return;
    if (draft.hidden) {
      for (const field of inputs) field.value = '';
      nameInput.value = input.value.trim();
    }
    draft.hidden = false;
    newButton.setAttribute('aria-expanded','true');
    nameInput.focus();
  }

  async function create() {
    if (recordEditorBusy()) return;
    nameInput.value = nameInput.value.trim();
    if (inputs.some(field => !field.reportValidity())) return;
    const fields = Object.fromEntries(inputs.map(field => [field.dataset.newField,field.value.trim()]));
    if (isContact) {
      fields.company = Number(select.form.elements.company.value) || null;
    }
    draft.dataset.saving = 'true';
    draft.disabled = input.disabled = newButton.disabled = true;
    updateRecordSave();
    results.replaceChildren();
    status.textContent = 'Cadastrando…';
    try {
      const response = await apiFetch('/api/' + table, {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(fields)
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        if (result?.code === 'duplicate_contact') {
          const match = directory[table].get(Number(result.id));
          if (match) {
            results.append(button('Vincular ' + match.name, () => choose(match)));
            status.textContent = 'Esse contato já existe. Confira o cadastro para vincular.';
            return;
          }
        }
        throw Error(result?.error || 'Falha ao cadastrar.');
      }
      if (!Number.isInteger(result?.id) || result.id < 1) throw Error('O servidor não confirmou o cadastro.');
      if (!panel.isConnected || !data) return;
      const row = {...fields, id:result.id};
      data[table].push(row);
      directory = buildDirectory(data);
      directory.portfolio = portfolioRanks(data);
      choose(row);
      status.textContent = 'Cadastro criado e selecionado. Salve a oportunidade para confirmar o vínculo.';
      newButton.disabled = false;
      newButton.focus({preventScroll:true});
    } catch (error) {
      status.textContent = error.message;
    } finally {
      delete draft.dataset.saving;
      draft.disabled = input.disabled = newButton.disabled = false;
      if (panel.isConnected) updateRecordSave();
    }
  }

  function render() {
    results.replaceChildren();
    status.textContent = '';
    const query = input.value.trim();
    if (!query) return;
    const matches = data[table].filter(directoryMatch(query));
    for (const row of matches.slice(0, 12)) {
      const detail = isContact ? [row.company_name ?? (row.paged ? '' : linked('companies', row.company)), ...contactValues(row,'email'), ...contactValues(row,'phone')] : [row.city];
      const option = button([row.name, ...detail].filter(Boolean).join(' · '), () => {
        choose(row);
        input.focus();
      });
      results.append(option);
    }
    if (!matches.length) status.textContent = 'Nenhum resultado.';
    else if (matches.length > 12) status.textContent = 'Refine a busca para encontrar mais resultados.';
  }

  newButton.setAttribute('aria-expanded','false');
  newButton.onclick = openCreate;
  createButton.onclick = () => void create();
  draft.querySelector('[data-link-cancel]').onclick = () => {
    draft.hidden = true;
    newButton.setAttribute('aria-expanded','false');
    render();
    newButton.focus({preventScroll:true});
  };
  draft.addEventListener('keydown',event=>{
    if (event.key === 'Enter' && event.target.matches('input')) {
      event.preventDefault();
      void create();
    }
  });
  input.addEventListener('input', render);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      results.firstElementChild?.focus();
    }
  });
  choose(directory[table].get(id));
}

const authForms = {login: $('#login-form'), register: $('#register-form'), verify: $('#verify-form')};
const rememberedLoginKey = 'crm-apito:last-login';
const authTitles = {login: 'Acesse sua conta', register: 'Criar conta', verify: 'Confirme o código'};
let pendingAuth;

function fillRememberedLogin() {
  let username = '';
  try { username = localStorage.getItem(rememberedLoginKey) || ''; } catch { /* Storage can be disabled. */ }
  authForms.login.elements.username.value = username;
  authForms.login.elements.remember.checked = Boolean(username);
}

function storeRememberedLogin(username, remember) {
  try {
    if (remember) localStorage.setItem(rememberedLoginKey, username);
    else localStorage.removeItem(rememberedLoginKey);
  } catch { /* The session can still work without local storage. */ }
}

function showAuthForm(step) {
  for (const [key, form] of Object.entries(authForms)) {
    form.hidden = key !== step;
    form.querySelector('[role=alert]').textContent = '';
  }
  $('#login-title').textContent = authTitles[step];
  authForms[step].querySelector('input').focus();
}

function showLogin(message = '') {
  document.querySelector('#security-dialog')?.close();
  crmSession++;
  clearPageCache();
  crmDataLoad = crmRecordsLoad = undefined;
  TaskReminders.stop();
  KommoImport.endSession();
  data = undefined;
  directory = undefined;
  setAccountDisplay('');
  $('#crm-search').value = '';
  closeCrmSearch();
  $('.account-menu').open = false;
  if ($('dialog').open) $('dialog').close();
  window.CrmMobile?.close();
  $('.frame').hidden = true;
  $('#content').replaceChildren();
  $('#login-screen').hidden = false;
  pendingAuth = undefined;
  Object.values(authForms).forEach(form => form.reset());
  fillRememberedLogin();
  showAuthForm('login');
  $('#login-error').textContent = message;
}
const pageCache=new Map();
function clearPageCache(){pageCache.clear();}
async function pageData(url){
  const found=pageCache.get(url);
  if(found && performance.now()-found.at<15000)return found.promise;
  const entry={at:performance.now()};
  entry.promise=apiFetch(url).then(res=>{
    if(!res.ok)throw Error('Não foi possível abrir os dados.');
    return res.json();
  }).catch(error=>{if(pageCache.get(url)===entry)pageCache.delete(url);throw error;});
  if(pageCache.size>=18)pageCache.delete(pageCache.keys().next().value);
  pageCache.set(url,entry);
  return entry.promise;
}
async function apiFetch(url, options) {
  if(options?.method && options.method!=='GET')clearPageCache();
  const response = await fetch(url, options);
  if (response.status === 401) {
    if ($('#login-screen').hidden) showLogin('Sua sessão expirou. Entre novamente.');
    throw Error('Sessão expirada');
  }
  return response;
}
async function enterCrm(username, name) {
  const session = crmSession;
  setAccountDisplay(username, name);
  $('#login-screen').hidden = true;
  $('.frame').hidden = false;
  draw(); KommoImport.resume();
  if (session !== crmSession) return;
  TaskReminders.start({username, apiFetch,
    openTask: id => changePage('commercialTasks', id),
    openTasks: () => changePage('commercialTasks')
  });
}
async function start() {
  try {
    const response = await fetch('/api/session', {cache: 'no-store'});
    if (!response.ok) throw Error('Não foi possível verificar sua sessão.');
    const session = await response.json();
    if (!session.authenticated) { showLogin(); return; }
    await enterCrm(session.user, session.name);
  } catch (error) {
    if (!$('#login-screen').hidden) return;
    showLogin(error.message || 'Não foi possível conectar ao CRM.');
  }
}

async function postAuth(url, values) {
  const response = await fetch(url, {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(values)
  }).catch(() => null);
  if (!response) throw Error('Não foi possível conectar ao CRM. Tente novamente.');
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw Error(result?.error || 'Não foi possível concluir. Tente novamente.');
  return result;
}

function onAuthSubmit(form, submit) {
  form.onsubmit = async event => {
    event.preventDefault();
    if (form.getAttribute('aria-busy') === 'true') return;
    const values = Object.fromEntries(new FormData(form));
    const feedback = form.querySelector('[role=alert]');
    const buttons = Array.from(form.querySelectorAll('button'));
    const submitButton = form.querySelector('[type=submit]');
    const label = submitButton.textContent;
    form.setAttribute('aria-busy', 'true');
    buttons.forEach(button => { button.disabled = true; });
    submitButton.textContent = 'Aguarde…';
    feedback.textContent = '';
    try {
      await submit(values);
    } catch (error) {
      if (!form.hidden && !$('#login-screen').hidden) feedback.textContent = error.message;
    } finally {
      form.removeAttribute('aria-busy');
      buttons.forEach(button => { button.disabled = false; });
      submitButton.textContent = label;
    }
  };
}

async function completeAuth(result, {username, name, remember}) {
  if (!result.ok) throw Error('Não foi possível confirmar o acesso. Tente novamente.');
  const user = result.user || username;
  storeRememberedLogin(user, remember);
  pendingAuth = undefined;
  Object.values(authForms).forEach(form => form.reset());
  try {
    await enterCrm(user, result.name || name);
  } catch (error) {
    showLogin(error.message || 'Não foi possível carregar o CRM.');
  }
}

function requestAuthCode(result, details) {
  if (typeof result.challengeId !== 'string' || !result.challengeId) {
    throw Error('Não foi possível confirmar o envio do código. Tente novamente.');
  }
  pendingAuth = {...details, challengeId: result.challengeId};
  const form = authForms[details.kind];
  form.elements.password.value = '';
  if (details.kind === 'register') form.elements.inviteCode.value = '';
  authForms.verify.reset();
  showAuthForm('verify');
}

$('#show-register').onclick = () => {
  authForms.login.elements.password.value = '';
  showAuthForm('register');
};
$('#show-login').onclick = () => {
  authForms.register.reset();
  showAuthForm('login');
};
$('#back-auth').onclick = () => {
  const previous = pendingAuth?.kind ?? 'login';
  pendingAuth = undefined;
  authForms.verify.reset();
  showAuthForm(previous);
};

onAuthSubmit(authForms.login, async ({username, password, remember,otp}) => {
  username = username.trim();
  remember = Boolean(remember);
  const values={username,password,remember,otp:otp?.trim(),supportsKey:!!window.PublicKeyCredential?.parseRequestOptionsFromJSON};
  let result=await postAuth('/api/login',values);
  if(result.requiresOtp){
    $('#otp-label').hidden=false;
    authForms.login.elements.otp.focus();
    if(!result.options)return;
    const publicKey=PublicKeyCredential.parseRequestOptionsFromJSON(result.options);
    const key=await navigator.credentials.get({publicKey}).catch(()=>null);
    if(!key)return;
    result=await postAuth('/api/login',{...values,passkey:key.toJSON()});
    if(result.requiresOtp)return;
  }
  $('#otp-label').hidden=true;
  authForms.login.elements.otp.value='';
  if (result.requiresCode) requestAuthCode(result, {kind: 'login', username, remember});
  else await completeAuth(result, {username, remember});
});
onAuthSubmit(authForms.register, async ({name, email, password, inviteCode, twoFactor, remember}) => {
  name = name.trim();
  email = email.trim();
  remember = Boolean(remember);
  const result = await postAuth('/api/register', {
    name, email, password, inviteCode: inviteCode.trim(), twoFactor: Boolean(twoFactor), remember
  });
  requestAuthCode(result, {kind: 'register', username: email, name, remember});
});
onAuthSubmit(authForms.verify, async ({code}) => {
  if (!pendingAuth) throw Error('Volte à etapa anterior para solicitar um código.');
  const {challengeId, kind} = pendingAuth;
  const result = await postAuth('/api/auth/verify', {challengeId, kind, code});
  await completeAuth(result, pendingAuth);
});
$('#logout').onclick = async () => {
  try {
    const response = await fetch('/api/logout', { method: 'POST' });
    if (!response.ok) throw Error('Não foi possível encerrar a sessão.');
    showLogin();
  } catch (error) {
    $('#alert').textContent = error.message;
  }
};

function setAccountDisplay(username, displayName) {
  const login = String(username || '');
  const words = (displayName || login.split('@')[0]).split(/[._\s-]+/).filter(Boolean);
  const name = words.map(word => word[0].toLocaleUpperCase('pt-BR') + word.slice(1)).join(' ');
  const initials = words.slice(0, 2).map(word => word[0].toLocaleUpperCase('pt-BR')).join('');
  document.querySelectorAll('[data-account-name]').forEach(node => { node.textContent = name; });
  document.querySelectorAll('[data-account-initial]').forEach(node => { node.textContent = initials; });
  $('#account-username').textContent = login;
  $('.sidebar-account').hidden = !login;
}

function closeCrmSearch() {
  const results = $('#crm-search-results');
  if (results.hidden) return;
  results.hidden = true;
  results.replaceChildren();
  $('#crm-search-status').textContent = '';
}

function drawCrmSearch() {
  const query = $('#crm-search').value.trim();
  if (query.length < 2) { closeCrmSearch(); return; }
  if (!data || data.partial) {
    const input = $('#crm-search');
    if (crmDataLoad) return;
    const session = crmSession;
    void ensureCrmData().then(() => {
      if (crmSession === session && document.activeElement === input) drawCrmSearch();
    }).catch(() => {
      if (crmSession === session) $('#crm-search-status').textContent = 'Não foi possível carregar a busca. Tente novamente.';
    });
    return;
  }
  const term = normalizeSearch(query);
  const inDirectory = directoryMatch(query);
  const searches = [
    ['contacts', 'Contato', inDirectory],
    ['companies', 'Empresa', inDirectory],
    ['deals', 'Negócio', row => normalizeSearch([row.name, linked('companies', row.company), row.stage].join(' ')).includes(term)]
  ];
  const results = $('#crm-search-results');
  const items = [];
  for (const [table, label, matches] of searches) {
    let count = 0;
    for (const row of data[table]) {
      if (!matches(row)) continue;
      const button = document.createElement('button');
      button.type = 'button';
      const name = document.createElement('span');
      name.textContent = row.name;
      const kind = document.createElement('small');
      kind.textContent = label;
      button.append(name, kind);
      button.onclick = () => {
        $('#crm-search').value = '';
        changePage(table);
        form(table, row.id);
      };
      items.push(button);
      if (++count === 3) break;
    }
  }
  if (items.length) results.replaceChildren(...items);
  else {
    const empty = document.createElement('p');
    empty.textContent = 'Nenhum contato, empresa ou negócio encontrado.';
    results.replaceChildren(empty);
  }
  results.hidden = false;
  $('#crm-search-status').textContent = items.length ? items.length + ' resultados na busca.' : 'Nenhum resultado.';
}

$('.crm-search').onsubmit = event => {
  event.preventDefault();
  drawCrmSearch();
  $('#crm-search-results button')?.click();
};
$('#crm-search').addEventListener('input', drawCrmSearch);
$('#crm-search').addEventListener('focus', drawCrmSearch);
$('.crm-search').addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    $('#crm-search').focus();
    closeCrmSearch();
  } else if (event.key === 'ArrowDown' && event.target === $('#crm-search')) {
    const first = $('#crm-search-results button');
    if (first) { event.preventDefault(); first.focus(); }
  }
});
document.addEventListener('click', event => {
  if (!event.target.closest('.crm-search')) closeCrmSearch();
  if (!event.target.closest('.account-menu')) $('.account-menu').open = false;
});
$('.account-menu').addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('.account-menu').open) {
    $('.account-menu').open = false;
    $('.account-menu summary').focus();
  }
});

async function openWorkspaceRecord(table, id) {
  const sourcePage = page;
  const session = crmSession;
  const stillOpen = () => page === sourcePage && crmSession === session;
  const recordId = Number(id);
  const exists = () => table === 'deals' ? data?.deals.some(row => row.id === recordId) :
    directory?.[table]?.has(recordId);
  try {
    if (!exists() || data?.partial) await refresh(false);
    if (!stillOpen()) return;
    if (!exists()) throw Error(table === 'deals' ?
      'O negócio não está mais disponível.' : 'O contato não está mais disponível.');
    form(table, recordId);
  } catch (error) {
    if (stillOpen()) $('#alert').textContent = error.message;
  }
}

function linked(table, id) {
  return directory[table].get(id)?.name || '';
}
function dealContactLabel(deal) {
  const contact = directory.contacts.get(deal.contact);
  return [contact?.name, linked('companies', deal.company ?? contact?.company)].filter(Boolean).join(' · ');
}
function summary(row, table) {
  if (table === 'companies') {
    return [row.name_pending_verification && 'Nome a confirmar', row.city, RecordRelationships.websiteDomain(row.website)]
      .filter(Boolean).join(' · ') || 'Cidade não informada';
  }
  if (table === 'contacts') {
    return [...(row.commercial_tags || []), row.company_name ?? (row.paged ? '' : linked('companies', row.company)), ...contactValues(row,'email'), ...contactValues(row,'phone')].filter(Boolean).join(' · ');
  }
  return [dealContactLabel(row), money(row.amount)].filter(Boolean).join(' · ');
}
function initials(value) {
  return String(value || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toLocaleUpperCase('pt-BR');
}
function stageTone(stage) {
  if (stage === 'Ganho') return 'is-won';
  if (stage === 'Perdido') return 'is-lost';
  if (stage === 'Proposta') return 'is-proposal';
  return 'is-progress';
}
function stagePill(stage) {
  return '<span class="stage-pill ' + stageTone(stage) + '">' + esc(stageLabel(stage)) + '</span>';
}
const followUpFilters = {
  all: 'Todos', overdue: 'Em atraso', today: 'Hoje', unscheduled: 'Sem data', future: 'Futuros'
};
const followUpOrder = { overdue: 0, today: 1, unscheduled: 2, future: 3, closed: 4 };
const dayFormatter = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
let pipelineFocus = 'all';
let boardView = 'deals';
const boardPages = new Map();
const boardPageSize = 15;
const portfolioColumns = ['Entrada','Em negociação','Orçamento enviado','Perda','Ganho','Clientes','Finalizado sem desfecho','Orçamento aprovado'];
const stageLabel = stage => ({'Prospecção':'Entrada','Em contato':'Em negociação','Proposta':'Orçamento enviado','Perdido':'Perda'})[stage] || stage;
const closedStage = stage => ['Perda','Ganho','Clientes','Finalizado sem desfecho'].includes(stageLabel(stage));
const priority = [5,4,7,2,1,3,6,0];
function strongest(a,b) { return priority.indexOf(a) <= priority.indexOf(b) ? a : b; }
function portfolioRanks(records) {
  const contacts = new Map(), companies = new Map();
  const tags = {'Cliente':5,'Orçamento aprovado':7,'Oportunidade em aberto':1,'Oportunidade perdida':3,
    'Orçamento finalizado sem desfecho':6};
  for (const person of records.contacts) {
    contacts.set(person.id,(person.commercial_tags || []).reduce((best,tag)=>strongest(best,tags[tag] ?? 0),0));
  }
  for (const deal of records.deals) {
    const index = portfolioColumns.indexOf(stageLabel(deal.stage));
    if (index >= 0 && deal.company != null) companies.set(deal.company, strongest(companies.get(deal.company) ?? 0, index));
    if (index >= 0 && contacts.has(deal.contact)) contacts.set(deal.contact,strongest(contacts.get(deal.contact),index));
  }
  for (const person of records.contacts) {
    if (person.company != null) companies.set(person.company,strongest(companies.get(person.company) ?? 0,contacts.get(person.id)));
  }
  return {contacts,companies};
}

function boardControls() {
  return '<div class="board-views" role="group" aria-label="Visualização do funil">' +
    ['contacts','companies','deals'].map(key =>
      '<button type="button" data-board-view="' + key + '" aria-pressed="' + (boardView === key) + '">' +
      (key === 'deals' ? 'Oportunidades' : pages[key]) + ' <b>' + (data.totals?.[key] ?? data[key].length).toLocaleString('pt-BR') +
      '</b></button>').join('') + '</div>';
}

const commercialDateFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'America/Sao_Paulo', year:'numeric', month:'2-digit', day:'2-digit'
});
function currentCommercialDay(now = new Date()) {
  return commercialDateFormatter.format(now);
}
function loadPortfolioDates(records) {
  const cutoff = currentCommercialDay();
  if (records.portfolioDatesCutoff !== cutoff) {
    records.portfolioDatesCutoff = cutoff;
    records.portfolioDatesRequest = collectPortfolioDates(records,cutoff);
  }
  return records.portfolioDatesRequest;
}
function commercialDay(value, cutoff = currentCommercialDay()) {
  const raw = String(value || '');
  const day = raw.slice(0,10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return '';
  const date = new Date(day+'T00:00:00Z');
  if (!Number.isFinite(+date) || !date.toISOString().startsWith(day)) return '';
  // Imported history already uses local day strings; normalize explicitly zoned timestamps.
  const instant = /[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw) ? new Date(raw) : null;
  const localDay = instant && Number.isFinite(+instant) ? currentCommercialDay(instant) : day;
  return localDay <= cutoff ? localDay : '';
}
async function collectPortfolioDates(records,cutoff) {
  const dates = records.portfolioDates = {contacts:new Map(), companies:new Map()};
  const latest = (map, id, day) => {
    if (id != null && day && day > (map.get(id) || '')) map.set(id,day);
  };
  try {
    const response = await apiFetch('/api/portfolio-history');
    if (!response.ok) throw Error();
    const {events} = await response.json();
    dates.events = events.filter(event => commercialDay(event.day,cutoff));
    for (const event of dates.events) latest(dates.contacts,event.contact_id,event.day);
    for (const event of dates.events) latest(dates.companies,event.company_id,event.day);
    for (const person of records.contacts) latest(dates.contacts,person.id,commercialDay(person.updated_at,cutoff));
    for (const company of records.companies) latest(dates.companies,company.id,commercialDay(company.updated_at,cutoff));
    for (const person of records.contacts) latest(dates.companies,person.company,dates.contacts.get(person.id));
    dates.ready = true;
  } catch { dates.failed = true; }
  if (records === data && page === 'deals' && boardView !== 'deals') renderRows();
}
function renderPortfolio(board) {
  void loadPortfolioDates(data);
  const dates = data.portfolioDates[boardView];
  const person = boardView === 'contacts';
  const matches = directoryMatch(search);
  const groups = portfolioColumns.map(() => []);
  for (const row of data[boardView]) {
    if (matches(row)) groups[directory.portfolio[boardView].get(row.id) ?? 0].push(row);
  }
  board.innerHTML = groups.map((rows, index) => {
    rows.sort((a,b) => (dates.get(b.id) || '').localeCompare(dates.get(a.id) || '') || b.id-a.id);
    const title = portfolioColumns[index];
    const last = Math.max(0, Math.ceil(rows.length / boardPageSize) - 1);
    const current = Math.min(boardPages.get(index) || 0, last);
    const start = current * boardPageSize;
    const cards = rows.slice(start, start + boardPageSize).map(row => {
      const count = directory.contactCounts.get(row.id) || 0;
      const detail = person ? [linked('companies', row.company), row.email || row.phone] :
        [count + (count === 1 ? ' contato vinculado' : ' contatos vinculados'), row.city];
      const day = dates.get(row.id);
      detail.push(day ? 'Data comercial: ' + day.split('-').reverse().join('/') :
        data.portfolioDates.ready ? 'Sem data comercial' : data.portfolioDates.failed ? 'Data indisponível' : 'Carregando data…');
      return '<button type="button" class="record portfolio-card" data-table="' + boardView + '" data-id="' +
        row.id + '"><strong>' + esc(row.name) + '</strong><small>' +
        esc(detail.filter(Boolean).join(' · ')) + '</small></button>';
    }).join('');
    const pager = last ? '<div class="portfolio-pages"><button type="button" data-column="' + index +
      '" data-page-number="' + (current - 1) + '" aria-label="Página anterior de ' + title + '"' +
      (current === 0 ? ' disabled' : '') + '>‹</button><span>' + (start + 1) + '–' +
      Math.min(start + boardPageSize, rows.length) + '</span><button type="button" data-column="' + index +
      '" data-page-number="' + (current + 1) + '" aria-label="Próxima página de ' + title + '"' +
      (current === last ? ' disabled' : '') + '>›</button></div>' : '';
    return '<article class="stage-column"><div class="stage-column-header"><div class="stage-column-title"><h2>' +
      title + '</h2><span class="stage-count">' + rows.length.toLocaleString('pt-BR') +
      '</span></div>' + pager + '</div><div class="stage-column-body">' +
      (cards || '<p class="stage-empty">Nenhum cadastro.</p>') + '</div></article>';
  }).join('');
  window.CrmMobile?.board(board);
}

function localCalendarDay() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0')].join('-');
}
function followUpStatus(row, today) {
  if (closedStage(row.stage)) return 'closed';
  if (!row.follow_up_on) return 'unscheduled';
  if (row.follow_up_on < today) return 'overdue';
  return row.follow_up_on === today ? 'today' : 'future';
}
function followUpLine(row, status) {
  if (status === 'closed') return '';
  const date = row.follow_up_on ? dayFormatter.format(new Date(row.follow_up_on + 'T00:00:00Z')) : '';
  const statusText = { overdue: 'Em atraso · ' + date, today: 'Hoje', future: 'Agendado · ' + date, unscheduled: 'Sem data' };
  return '<span class="deal-followup"><span class="followup-state followup-' + status + '">' +
    icon('calendar', 14) + statusText[status] + '</span>' +
    (row.next_action ? '<span class="followup-action">' + esc(row.next_action) + '</span>' : '') + '</span>';
}
function renderPipelineFilters(board, counts) {
  let filters = $('#pipeline-filters');
  if (!filters) {
    filters = document.createElement('fieldset');
    filters.id = 'pipeline-filters';
    filters.innerHTML = '<legend class="sr-only">Filtrar por acompanhamento</legend>' +
      Object.entries(followUpFilters).map(([value, label]) =>
        '<label><input type="radio" name="pipeline-focus" value="' + value + '">' +
        '<span>' + label + ' <b data-count></b></span></label>').join('');
    board.previousElementSibling.append(filters);
    filters.onchange = event => {
      pipelineFocus = event.target.value;
      renderRows();
    };
  }
  for (const radio of filters.querySelectorAll('input')) {
    radio.checked = radio.value === pipelineFocus;
    radio.parentElement.querySelector('[data-count]').textContent = counts[radio.value];
  }
}
function leadWhatsAppPhone(raw) {
  const value = String(raw || '').trim();
  if (!/^\+?[0-9 .()\[\]-]+$/.test(value)) return '';
  const digits = entryPhones([value]);
  if (/^55[1-9]\d{9,10}$/.test(digits)) return digits;
  return value.startsWith('+') && /^[1-9]\d{7,14}$/.test(digits) ? digits : '';
}

function leadCard(row, contact, {hideOrigin = false, fallback = ''} = {}) {
  const email = row.email || contact?.email || contact?.emails?.[0];
  const phone = row.phone || contact?.phone || contact?.phones?.[0];
  const origin = row.lead_origin_override || row.originLabel || fallback;
  const channel = row.channelLabel;
  const same = (a, b) => normalizeSearch(a) === normalizeSearch(b);
  const knownMedia = {cpc:'Custo por clique',ppc:'Pagamento por clique',organic:'Busca orgânica',
    referral:'Referência',paidsearch:'Busca paga',email:'E-mail',social:'Redes sociais',
    paid:'Mídia paga',paid_social:'Redes sociais pagas','paid-social':'Redes sociais pagas','google-ads':'Google Ads'};
  const key = normalizeSearch(row.medium);
  const medium = Object.hasOwn(knownMedia, key) ? knownMedia[key] : row.medium;
  const redundant = same(channel, origin) || (same(origin, 'Mensagem no WhatsApp') && same(channel, 'WhatsApp'));
  const properties = [
    ['Origem', !hideOrigin && origin],
    ['Origem capturada', hideOrigin && !same(row.capturedOrigin, origin) && !same(row.capturedOrigin, channel) && row.capturedOrigin],
    ['Canal', !redundant && channel],
    ['Meio', !same(medium, channel) && !same(medium, origin) && medium],
    ['Campanha', row.campaign]
  ].filter(([, value]) => value);
  const contactFields = [['envelope', 'E-mail', email], ['phone', 'Telefone', phone]].filter(([, , value]) => value);
  const info = properties.length || contactFields.length ? '<span class="lead-info">' +
    properties.map(([caption, value]) => '<span class="lead-source"><small>'+caption+'</small><span>'+
      esc(value)+'</span></span>').join('') +
    contactFields.map(([glyph, caption, value]) => '<span class="lead-address">'+icon(glyph,14)+
      '<span class="sr-only">'+caption+'</span><span>'+esc(value)+'</span></span>').join('') + '</span>' : '';
  const phoneDigits = leadWhatsAppPhone(phone);
  const thread = /^[1-9]\d{0,9}$/.test(row.conversationId) ? row.conversationId : '';
  const action = thread || phoneDigits ? '<button type="button" class="lead-whatsapp" data-lead-phone="'+
    phoneDigits+'" data-lead-thread="'+thread+'">'+navIcon('whatsapp')+'Chamar no WhatsApp</button>' : '';
  return {info, action};
}

function openLeadWhatsApp(button) {
  const {leadThread, leadPhone} = button.dataset;
  if (leadThread) changePage('whatsapp', leadThread);
  else if (leadPhone) changePage('whatsapp', {phone:leadPhone});
}

function recordButton(row, table, variant = '', status) {
  const target = 'type="button" data-table="' + table + '" data-id="' + esc(row.id) + '"';
  if (variant === 'deal') {
    const contact = linked('contacts', row.contact);
    const separator = row.name.indexOf(' · ');
    const nameIncludesContact = separator > 0 && contact !== '' &&
      normalizeSearch(row.name.slice(0, separator)) === normalizeSearch(contact);
    const title = nameIncludesContact ? row.name.slice(0, separator) : row.name;
    const relationship = dealContactLabel(row);
    const detail = nameIncludesContact ? row.name.slice(separator + 3) : relationship || 'Vínculo pendente';
    const lead = leadCard(row, directory.contacts.get(row.contact));
    return '<article class="record deal-card" data-table="deals" data-id="'+esc(row.id)+'">' +
      '<button type="button" class="deal-card-main"><span class="deal-card-top">' +
      '<strong>' + esc(title) + '</strong>' + icon('chevron', 16) + '</span>' +
      '<span class="deal-card-contact"' + (nameIncludesContact && relationship ? ' title="' + esc(relationship) + '"' : '') +
      '>' + esc(detail) + '</span><span class="deal-card-bottom"><b>' +
      (row.amount == null || row.amount === '' ? 'A definir' : money(row.amount)) + '</b></span>' +
      lead.info + followUpLine(row, status) + (row.proposalStatus?'<span class="deal-reply" title="'+esc(row.proposalCode)+'">'+esc(row.proposalStatus)+'</span>':'') + '</button>' + lead.action +
      '<button type="button" class="deal-offer" data-deal-offer="'+esc(row.id)+'">'+icon('send',15)+
      (row.stage==='Ganho'?'Ver proposta e evento':'Enviar proposta')+'</button></article>';
  }
  if (variant === 'recent') {
    return '<button ' + target + ' class="record recent-row"><span class="recent-row-copy"><strong>' +
      esc(row.name) + '</strong><small>' + esc(dealContactLabel(row) || 'Vínculo pendente') +
      '</small></span><span class="recent-row-side"><b>' + money(row.amount) + '</b>' +
      stagePill(row.stage) + '</span></button>';
  }
  if (variant === 'company') {
    const contacts = directory.contactCounts.get(row.id) || 0;
    return '<button ' + target + ' class="record company-row"><span class="company-mark">' +
      esc(initials(row.name)) + '</span><span class="company-row-name"><strong>' + esc(row.name) +
      '</strong><small>' + esc(summary(row, table)) + '</small></span>' +
      '<span class="company-row-count">' + contacts + ' ' + (contacts === 1 ? 'contato' : 'contatos') +
      '</span>' + icon('chevron', 17) + '</button>';
  }
  const shared = table==='contacts' && ['sharedPhone','sharedEmail'].includes(directoryFilter) && directory[directoryFilter]?.get(row.id);
  return '<button ' + target + ' class="record collection-row"><span class="collection-icon">' +
    (table === 'companies' ? icon('building', 19) : icon('users', 19)) + '</span>' +
    '<span class="collection-row-copy"><strong>' + esc(row.name) + '</strong><small>' +
    (shared ? esc(shared.key+' · '+shared.count+' cadastros · ') : '')+
    esc(summary(row, table)) + '</small></span>' + icon('chevron', 18) + '</button>';
}
function emptyState(title, description, table) {
  return '<div class="content-empty"><span class="empty-icon">' +
    icon(table === 'deals' ? 'chart' : table === 'contacts' ? 'users' : 'building', 25) +
    '</span><strong>' + title + '</strong><p>' + description + '</p>' +
    (table ? '<button type="button" class="text-link" data-new="' + table + '">' +
      icon('plus', 16) + ' Adicionar ' + singular[table] + '</button>' : '') + '</div>';
}
function sectionHeading(kicker, title, target, linkText, keepBoard = false) {
  return '<div class="section-heading"><div>' +
    (kicker ? '<p class="section-kicker">' + kicker + '</p>' : '') +
    '<h2>' + title + '</h2></div>' +
    (target ? '<button class="text-link" type="button"' + (keepBoard ? ' data-current-board' : '') + ' data-go="' + target + '">' +
      linkText + ' ' + icon('arrow', 16) + '</button>' : '') + '</div>';
}
function renderRows() {
  if (page === 'deals' && boardView !== 'deals') {
    renderPortfolio($('#rows'));
    return;
  }
  const term = normalizeSearch(search);
  const matches = directoryMatch(term);
  const phoneTerm = /^[+\d\s()\[\].-]+$/.test(term) ? searchDigits(term) : '';
  const rows = page === 'deals' ? data.deals.filter(row => !term || matches(directory.contacts.get(row.contact)) ||
    (phoneTerm && row.phone && entryPhones([row.phone]).includes(phoneTerm)) || normalizeSearch(
    [row.name, row.stage, row.next_action, summary(row, page), row.originLabel, row.lead_origin_override,
      row.channelLabel, row.campaign, row.email, row.phone].join(' ')).includes(term)) : directoryRows();
  const target = $('#rows');
  if (page === 'deals') {
    const today = localCalendarDay();
    const counts = { all: rows.length, overdue: 0, today: 0, unscheduled: 0, future: 0 };
    const byStage = new Map(data.stages.map(stage => [stageLabel(stage), []]));
    for (const row of rows) {
      const status = followUpStatus(row, today);
      if (status !== 'closed') counts[status]++;
      if (pipelineFocus === 'all' || pipelineFocus === status) byStage.get(stageLabel(row.stage))?.push({ row, status });
    }
    renderPipelineFilters(target, counts);
    target.innerHTML = data.stages.map(stage => {
      const label = stageLabel(stage);
      const current = byStage.get(label).sort((a, b) => followUpOrder[a.status] - followUpOrder[b.status] ||
        String(a.row.follow_up_on || '').localeCompare(String(b.row.follow_up_on || '')) || b.row.id - a.row.id);
      const total = current.reduce((sum, item) => sum + Number(item.row.amount || 0), 0);
      const empty = term || pipelineFocus !== 'all'
        ? '<p class="stage-empty">Nenhum resultado nesta etapa.</p>'
        : '<p class="stage-drop-empty">' + icon('drop', 29) + '<span>' +
          (label === 'Perda' ? 'Arraste uma oportunidade para registrar a perda.' : 'Arraste uma oportunidade para esta etapa.') +
          '</span></p>';
      return '<article class="stage-column" data-stage="' + esc(stage) + '"><div class="stage-column-header"><div class="stage-column-title">' +
        '<span class="stage-dot ' + stageTone(stage) + '"></span><h2>' + esc(label) +
        '</h2><span class="stage-count" title="Total nesta etapa: ' + esc(money(total)) + '">' +
        current.length.toLocaleString('pt-BR') + '</span></div></div><div class="stage-column-body">' +
        (current.map(({ row, status }) => recordButton(row, 'deals', 'deal', status)).join('') || empty) +
        '</div></article>';
    }).join('');
    window.CrmMobile?.board(target);
    return;
  }
  directoryPage = Math.max(1, Math.min(directoryPage, Math.ceil(rows.length / directoryPageSize)));
  const start = (directoryPage - 1) * directoryPageSize;
  const end = Math.min(start + directoryPageSize, rows.length);
  const filtered = Boolean(search.trim() || directoryFilter);
  target.innerHTML = '<article class="collection-card" tabindex="-1" aria-label="' + pages[page] + '">' +
    sectionHeading('', pages[page] + ' <span class="collection-count">' +
      rows.length.toLocaleString('pt-BR') + '</span>') +
    (rows.slice(start, end).map(row => recordButton(row, page)).join('') ||
      emptyState(filtered ? 'Nenhum resultado encontrado' : 'Sua base começa aqui',
        filtered ? 'Ajuste o filtro ou tente outra busca.' : 'Cadastre o primeiro registro para começar.', filtered ? '' : page)) +
    directoryPager(start, end, rows.length) + '</article>';
}
function drawDirectoryPage(){
  const host=$('#content'),kind=page,session=crmSession;
  host.innerHTML='<div class="records-toolbar"><label class="search-box">'+icon('search',19)+'<input id="search" type="search" aria-label="Buscar"></label><span class="records-hint"></span></div><div id="rows" class="list"></div>';
  mountDirectoryFilter();
  const target=$('#rows'),input=$('#search'),select=$('#directory-filter');
  const current=()=>target.isConnected&&session===crmSession;
  let revision=0,timer;
  async function show(){
    const ticket=++revision;
    const valid=()=>current()&&ticket===revision;
    target.innerHTML='<p role="status" class="crm-skeleton">Carregando registros…</p>';
    try{
      if(search||directoryFilter){
        await ensureCrmData();
        if(valid()){const focus=document.activeElement===input;draw();if(focus){$('#search').focus();$('#search').setSelectionRange(search.length,search.length);}}
        return;
      }
      const start=(directoryPage-1)*directoryPageSize;
      const {rows,total}=await pageData('/api/crm/'+kind+'?offset='+start);
      if(!valid())return;
      if(!rows.length&&start){directoryPage=1;return show();}
      $('.records-hint').textContent=total.toLocaleString('pt-BR')+' registros';
      const cards=tags=>rows.map(row=>recordButton({...row,paged:true,...tags?.get(row.id)},kind)).join('');
      target.innerHTML='<article class="collection-card" tabindex="-1">'+sectionHeading('',pages[kind]+' <span class="collection-count">'+total.toLocaleString('pt-BR')+'</span>')+
        (cards()||emptyState('Sua base começa aqui','Cadastre o primeiro registro para começar.',kind))+directoryPager(start,start+rows.length,total)+'</article>';
      if(kind==='contacts'&&rows.length){
        const history=await pageData('/api/commercial-history?ids='+rows.map(r=>r.id).join(',')).catch(()=>null);
        if(!valid())return;
        if(!history){$('#alert').textContent='Histórico indisponível.';return;}
        const byId=new Map(history.map(r=>[r.id,r]));
        for(const row of rows){
          const detail=target.querySelector('[data-id="'+row.id+'"] small');
          if(detail&&byId.has(row.id))detail.textContent=summary({...row,paged:true,...byId.get(row.id)},kind);
        }
      }
    }catch(error){if(valid()){target.textContent=error.message;const retry=document.createElement('button');retry.textContent='Tentar novamente';retry.onclick=show;target.append(retry);}}
  }
  input.oninput=()=>{revision++;search=input.value;directoryPage=1;clearTimeout(timer);timer=setTimeout(()=>{if(current())void show();},220);};
  select.onchange=()=>{clearTimeout(timer);directoryFilter=select.value;directoryPage=1;void show();};
  target.onclick=e=>{const step=e.target.closest('[data-directory-step]');if(!step)return;e.stopPropagation();directoryPage+=Number(step.dataset.directoryStep);void show();window.scrollTo(0,0);};
  void show();
}

function draw() {
  $('#main-nav').innerHTML = navigationGroups.map(group =>
    '<div class="nav-group" role="group" aria-label="' + group.title + '">' +
    (group.title === 'CRM' ? '' : '<div class="nav-label" aria-hidden="true">' + group.title + '</div>') +
    group.pages.map(key => '<button type="button" data-page="' + key + '" aria-current="' +
      (page === key ? 'page' : 'false') + '"><span class="nav-icon">' + navIcon(key) +
      '</span><span>' + pages[key] + '</span></button>').join('') + '</div>').join('');
  const title = $('#page-title') || $('.heading h1');
  title.textContent = page === 'finance' ? 'Dashboard Financeiro' : pages[page];
  $('.workspace-main').dataset.page = page;
  window.CrmMobile?.sync(page);
  const breadcrumb = $('#breadcrumb');
  if (breadcrumb) breadcrumb.textContent = pages[page];
  $('#workspace-area').textContent = navigationGroups.find(group => group.pages.includes(page)).title;
  $('#subtitle').textContent = ({
    dashboard: 'Seu comercial, em um só lugar.',
    finance: 'Acompanhe o saldo, os recebimentos, os pagamentos e o resultado dos eventos.',
    nfse: 'Prepare os dados da NFS-e e salve rascunhos no CRM.',
    companies: 'Organize as empresas com quem você se relaciona.',
    segments: 'Combine regras para criar listas de contatos e consultar quem atende aos critérios.',
    contacts: 'Consulte telefones, e-mails e empresas vinculadas.',
    commercialPipelines: 'Organize as oportunidades por processo de venda.',
    commercialInbox: 'Revise novas entradas antes de criar uma oportunidade.',
    leadOrigins: 'Acompanhe as entradas por canal e campanha. Cada entrada é contada uma vez, mesmo quando o contato já existe.',
    commercialConversations: 'Consulte conversas e modelos importados da Kommo.',
    whatsapp: 'Abra uma conversa ou responda pelo número conectado.',
    operations: 'Organize eventos, locais, materiais, parceiros e orçamentos.',
    eventManagement: 'Acompanhe a venda, ajuste a produção e confira o resultado de cada evento.',
    serviceOrders: 'Consulte as ordens emitidas e revise os custos de produção.',
    venueList: 'Veja os locais cadastrados e filtre por cidade, estado ou endereço.',
    inventoryList: 'Consulte o saldo, as reservas e as movimentações de cada item.',
    partnerList: 'Consulte parceiros e fornecedores e vincule-os a eventos ou itens de estoque.',
    casting: 'Cadastre e consulte a equipe que pode ser escalada para os eventos.',
    automations: 'Crie fluxos para etapas e segmentos de negócios.',
    integrations: 'Acompanhe o status e reconecte os serviços usados pelo CRM.'
  })[page] || '';
  $('#create').innerHTML = icon('plus', 18) + '<span>' +
    (page === 'companies' ? 'Nova empresa' : page === 'contacts' ? 'Novo contato' :
      page === 'dashboard' ? 'Novo negócio' : 'Nova oportunidade') +
    '</span>';
  $('#create').hidden = !['dashboard', 'companies', 'contacts', 'deals'].includes(page);
  const periodHost = $('#dashboard-period');
  periodHost.hidden = !['dashboard','commercialTasks'].includes(page);
  periodHost.onclick = periodHost.onchange = null;
  if (page !== 'dashboard') periodHost.replaceChildren();
  $('.heading-actions').hidden = periodHost.hidden && $('#create').hidden;
  $('#alert').textContent = '';
  $('#content').className = page === 'integrations' ? 'integrations-view' : 'records-view';
  const opportunities = page === 'deals' && boardView === 'deals';
  $('#content').classList.toggle('opportunity-view', opportunities);
  TaskReminders.setTitle(pages[page] + ' | CRM Apito de Mestre');
  if (page === 'manualApito') {
    const host=$('#content');
    host.className='manual-view';
    host.replaceChildren($('#apito-guide').content.cloneNode(true));
    const guide=host.firstElementChild;
    const dialog=guide.querySelector('dialog');
    guide.querySelector('.ma-open').onclick=()=>changePage('eventManagement');
    for(const btn of guide.querySelectorAll('[data-step]'))btn.onclick=()=>guide.querySelector('#passo-'+btn.dataset.step).scrollIntoView();
    for(const btn of guide.querySelectorAll('.ma-shot'))btn.onclick=()=>{
      const img=btn.querySelector('img');
      Object.assign(dialog.querySelector('img'),{src:img.src,alt:img.alt});
      dialog.showModal();
      dialog.scrollTop=0;
    };
    dialog.querySelector('button').onclick=()=>dialog.close();
    return;
  }
  if (page === 'segments') {
    ContactSegments.mount($('#content'), segmentContext, apiFetch, openSegmentContact, changePage);
    return;
  }
  if(directoryFilters[page] && (!data||data.partial) && !directoryFilter && !search){
    drawDirectoryPage();
    return;
  }
  const standalone=['dashboard','whatsapp','leadOrigins','finance','nfse','integrations','serviceOrders','eventManagement'].includes(page);
  if(!standalone && (!data || data.partial && (!opportunities || Date.now()-data.loadedAt>15000))){
    const loading = document.createElement('p');
    loading.setAttribute('role','status');
    loading.className='crm-skeleton';loading.textContent = 'Carregando CRM…';
    $('#content').replaceChildren(loading);
    const session = crmSession;
    const pending=opportunities?pageData('/api/crm/deals').then(records=>{
      if(!loading.isConnected||crmSession!==session||data&&!data.partial)return;
      data={...records,partial:true,loadedAt:Date.now()};directory=buildDirectory(data);
    }).catch(()=>loading.isConnected&&session===crmSession?ensureCrmData():undefined):ensureCrmData();
    void pending.then(() => {
      if (loading.isConnected && crmSession === session) { draw(); KommoImport.resume(); }
    }).catch(error => {
      if (!loading.isConnected || crmSession !== session) return;
      loading.textContent = error.message + ' ';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'text-link';
      retry.textContent = 'Tentar novamente';
      retry.onclick = draw;
      loading.append(retry);
    });
    return;
  }
  if (page === 'leadOrigins') {
    LeadOrigins.mount($('#content'), {apiFetch});
    return;
  }
  if (page === 'dashboard') {
    IntelligentDashboard.mount($('#content'), {apiFetch, navigate: changePage, periodHost,
      openDeal: id => openWorkspaceRecord('deals', id)});
    return;
  }
  if (page === 'eventManagement') {
    const host=$('#content'),token=document.createElement('div');
    token.className='crm-skeleton';token.textContent='Carregando eventos…';host.replaceChildren(token);
    const session=crmSession;
    const start=async()=>{
      try{
        const records=data&&!data.partial?data:await pageData('/api/crm/events');
        if(token.isConnected&&session===crmSession)ApitoGestaoEventos.render(host,{apiFetch,data:records,
          loadDirectory:async()=>{await ensureCrmData();return data;},navigate:changePage,eventId:pageContextId?.eventId});
      }catch(e){if(token.isConnected){token.className='';token.textContent=e.message;const b=document.createElement('button');b.textContent='Tentar novamente';b.onclick=draw;token.append(b);}}
    };
    void start();
    return;
  }
  if (page === 'serviceOrders') {
    window.ServiceOrders.mount($('#content'),{apiFetch,onEvent:eventId=>changePage('eventManagement',{eventId})});
    return;
  }
  if (page === 'finance') {
    FinanceDashboard.mount($('#content'), {
      apiFetch, openOperations: () => changePage('operations'),
      openEvent: eventId => changePage('operations', {eventId})
    });
    return;
  }
  if (page === 'whatsapp') {
    WhatsAppCRM.mount($('#content'), {
      apiFetch, initialThreadId: typeof pageContextId === 'object' ? undefined : pageContextId,
      initialPhone: pageContextId?.phone,
      getIcon: name => icon(name, 16), whatsAppIcon: navIcon('whatsapp'),
      openDeal: id => openWorkspaceRecord('deals', id),
      openContact: id => openWorkspaceRecord('contacts', id),
      openCompany: id => openWorkspaceRecord('companies', id),
      openTask: id => changePage('commercialTasks', id)
    });
    return;
  }
  if (page === 'nfse') {
    Nfse.mount($('#content'), {apiFetch, eventId:pageContextId?.eventId, prefill:pageContextId?.prefill,
      openEvent: id => changePage('eventManagement', {eventId:id})});
    return;
  }
  if (Object.hasOwn(operationViews, page)) {
    const host = $('#content');
    const eventId = page === 'operations' ? pageContextId?.eventId : undefined;
    ApitoOperations.render(host, {
      view: operationViews[page], apiFetch, data, directory, navigate: changePage,
      openCompany: id => form('companies', id),
      dealId: page === 'operations' && !eventId ? pageContextId : undefined,
      eventId, focusFinance: pageContextId?.focusFinance,
      inventoryId: page === 'inventoryList' ? pageContextId?.inventoryId : undefined
    });
    return;
  }
  if (page === 'casting') {
    StaffingCast.mount($('#content'), {apiFetch, navigate: changePage, data, directory,
      openContact: id => form('contacts', id),
      onSaved: () => { void refresh(false).catch(() => {}); }});
    return;
  }
  if (commercialPages.includes(page)) {
    CommercialWorkspace.mount($('#content'), {view: page, apiFetch, data, form, changePage, refresh, leadCard, directoryMatch,
      taskId:pageContextId, taskToolbar:page === 'commercialTasks' ? periodHost : undefined});
    return;
  }

  if (page === 'automations') {
    AutomationFlows.mount($('#content'), {apiFetch, stages:data.stages, deals:data.deals});
    return;
  }
  if (page === 'integrations') { drawIntegrations(); return; }
  $('#content').innerHTML = '<div class="records-toolbar"><label class="search-box">' +
    icon('search', 19) + '<span class="sr-only">Buscar ' + pages[page].toLowerCase() +
    '</span><input id="search" type="search" placeholder="Buscar ' +
    pages[page].toLowerCase() + '"></label><span class="records-hint">' +
    data[page].length + ' ' + (data[page].length === 1 ? 'registro' : 'registros') +
    ' na sua base</span></div><div id="rows" class="' +
    (page === 'deals' ? 'board' : 'list') + '"></div>';
  if (page === 'deals') {
    $('.records-toolbar').insertAdjacentHTML('beforebegin', boardControls());
    $('#rows').classList.toggle('portfolio', boardView !== 'deals');
    $('#search').placeholder = boardView === 'contacts' ? 'Buscar nome, empresa, e-mail ou telefone' :
      boardView === 'companies' ? 'Buscar empresa, cidade ou domínio' : 'Buscar oportunidade';
    if (opportunities) {
      $('.records-hint').hidden = true;
      const board = $('#rows');
      board.tabIndex = 0;
      board.setAttribute('role', 'region');
      board.setAttribute('aria-label', 'Quadro de oportunidades');
      void syncDealProposals();
      $('.search-box .sr-only').textContent = 'Buscar oportunidade';
    } else {
      $('.records-hint').textContent = boardView === 'companies' ? 'Histórico dos contatos vinculados' : 'Histórico comercial por contato';
    }
    if (boardView !== 'deals' && data.historyUnavailable) $('#alert').textContent =
      'O histórico importado está indisponível. O quadro considera apenas os negócios deste CRM.';
  }
  if (directoryFilters[page]) mountDirectoryFilter();
  $('#search').value = search;
  $('#search').oninput = event => { search = event.target.value; directoryPage = 1; boardPages.clear(); renderRows(); };
  renderRows();
}
let syncingOffers=false;
async function syncDealProposals() {
  const board=$('#rows');
  if(syncingOffers||page!=='deals'||boardView!=='deals'||!board||!data||document.hidden||movesInProgress.size||
     document.querySelector('dialog[open]')||$('#login-screen').hidden===false)return;
  syncingOffers=true;
  const original=data;
  try {
    const res=await apiFetch('/api/deal-proposals/status');
    if(!res.ok)return;
    const rows=await res.json();
    if(original!==data||!board.isConnected||boardView!=='deals'||movesInProgress.size||!Array.isArray(rows))return;
    const deals=new Map(data.deals.map(d=>[d.id,d]));
    let changed=false;
    for(const state of rows){
      const row=deals.get(state.id);
      if(!row)continue;
      const status={approved:'Proposta aceita',declined:'Proposta recusada',changes:'Ajustes solicitados'}[state.decision]||
        (state.code?(state.expired?'Proposta vencida':'Aguardando resposta'):null);
      const update={stage:state.stage,amount:state.amount,next_action:state.next_action,proposalStatus:status,
        proposalCode:state.code,proposalEvent:state.eventId};
      if(Object.keys(update).some(key=>row[key]!==update[key])){Object.assign(row,update);changed=true;}
    }
    if(changed)renderDealBoard(board);
  }catch{/* Mantém o quadro utilizável durante falhas transitórias de conexão. */}
  finally{syncingOffers=false;}
}
setInterval(syncDealProposals,30000);
document.addEventListener('visibilitychange',syncDealProposals);
function openDealProposal(options) {
  window.DealProposals.open({...options,apiFetch,onEvent:eventId=>changePage('eventManagement',{eventId}),
    onUpdate:()=>refresh()});
}
function changePage(next, contextId) {
  if (!Object.hasOwn(pages, next)) return;
  if (pageAnchors[next] || taskFromHash() || Object.values(pageAnchors).includes(location.hash)) {
    const hash = next === 'commercialTasks' && Number.isSafeInteger(contextId) ? '#tarefas/'+contextId : pageAnchors[next] || '';
    history.replaceState(null, '', location.pathname + location.search + hash);
  }
  window.CrmMobile?.close();
  page = next;
  closeCrmSearch();
  pageContextId = contextId;
  directoryPage = 1;
  directoryFilter = '';
  boardPages.clear();
  search = '';
  $('#menu-toggle').setAttribute('aria-expanded', 'false');
  draw();
  window.scrollTo(0, 0);
}
const crmIntegrations = [
  {
    id: 'kommo', title: 'Kommo', category: 'Contatos e oportunidades',
    description: 'Consulte dados da conta e acompanhe a importação.',
    placeholder: 'https://suaempresa.kommo.com', tokenHint: 'Token de longa duração da integração privada'
  },
  {
    id: 'meeventos', title: 'MeEventos', category: 'Eventos e clientes',
    description: 'Consulte clientes e eventos. Importe locais, estoque e catálogo na área de Operação.',
    placeholder: 'https://app3.meeventos.com.br/sua-conta', defaultBaseUrl: 'https://app3.meeventos.com.br/apitodemestre',
    tokenHint: 'API Token da Loja de Apps'
  }
];
const googleIntegrations = [
  {
    id: 'google-analytics', title: 'Google Analytics (GA4)', category: 'Tráfego do site',
    url: 'https://analytics.google.com/', details: 'Abra a propriedade do site no Google Analytics para revisar o acesso.'
  },
  {
    id: 'google-search-console', title: 'Google Search Console', category: 'Desempenho na busca',
    url: 'https://search.google.com/search-console', details: 'Abra a propriedade do site no Search Console para revisar o acesso.'
  },
  {
    id: 'google-ads', title: 'Google Ads', category: 'Campanhas e anúncios',
    url: 'https://ads.google.com/', details: 'Abra a conta de anúncios no Google Ads para revisar o acesso.'
  }
];
const integrationStatus = {
  checking: 'Verificando…',
  connected: 'Conectada',
  disconnected: 'Não conectada'
};
const integrationIcons = {
  kommo: 'kommo.png',
  meeventos: 'meeventos.png',
  'google-analytics': 'google-analytics.svg',
  'google-search-console': 'google-search-console.png',
  'google-ads': 'google-ads.svg'
};

function integrationHeading({id, title, category}, state, label = integrationStatus[state]) {
  return `<div class="integration-heading">
    <span class="integration-logo" aria-hidden="true"><img src="/integration-icons/${integrationIcons[id]}" width="29" height="29" alt=""></span>
    <div class="integration-name"><small>${category}</small><h2>${title}</h2></div>
    <span class="status is-${state}" role="status">${label}</span>
  </div>`;
}

function setIntegrationStatus(card, state) {
  const status = card.querySelector('.status');
  status.className = 'status is-' + state;
  status.textContent = integrationStatus[state];
}

function renderCrmIntegration(integration, config = {connected: false, baseUrl: ''}) {
  const {id, description, placeholder, defaultBaseUrl = '', tokenHint} = integration;
  return `<article class="integration-card" data-provider="${id}">
    ${integrationHeading(integration, config.connected ? 'checking' : 'disconnected')}
    <p class="integration-description">${description}</p>
    <div class="integration-actions">
      <button type="button" data-reconnect="${id}" ${config.connected ? 'data-has-config disabled' : ''}>Reconectar</button>
      <button type="button" data-preview="${id}" hidden>Consultar dados</button>
    </div>
    <details class="integration-settings">
      <summary>Editar conexão</summary>
      <form data-integration="${id}"><fieldset>
        <label>Endereço da conta
          <input name="baseUrl" type="url" required placeholder="${placeholder}" value="${esc(config.baseUrl || defaultBaseUrl)}">
        </label>
        <label>${tokenHint}
          <input name="token" type="password" autocomplete="off" placeholder="${config.connected ? 'Deixe vazio para manter o token' : 'Cole o token aqui'}">
        </label>
        <div class="integration-actions">
          <button type="button" data-test="${id}">Testar conexão</button>
          <button type="submit">Salvar conexão</button>
        </div>
      </fieldset></form>
    </details>
    <p class="integration-feedback" role="status"></p>
    ${id === 'kommo' ? '<div id="kommo-sync-health"></div><div id="kommo-import-panel"></div>' : ''}
    <div class="integration-preview"></div>
  </article>`;
}

function renderGoogleIntegration(integration, config) {
  const {id, category, details, title, url} = integration;
  return `<article class="integration-card" data-provider="${id}">
    ${integrationHeading(integration, config?.connected ? 'checking' : 'disconnected')}
    <p class="integration-description">${category}. Consulte o resumo dos últimos dias disponíveis.</p>
    <div class="integration-actions">
      <button type="button" data-reconnect="${id}" ${config?.connected ? 'data-has-config disabled' : ''}>Reconectar</button>
      <button type="button" data-preview="${id}" hidden>Consultar dados</button>
    </div>
    <details class="integration-settings">
      <summary>Abrir serviço</summary>
      <p class="integration-description">${details}</p>
      <a href="${url}" target="_blank" rel="noopener noreferrer">Abrir ${title}</a>
    </details>
    <p class="integration-feedback" role="status"></p>
    <div class="integration-preview"></div>
  </article>`;
}

async function drawIntegrations() {
  const content = $('#content');
  const smtp = document.createElement('article');
  const developer = document.createElement('div');
  const grid = document.createElement('div');
  grid.className = 'integration-grid';
  grid.innerHTML = '<p class="loading-state">Carregando integrações…</p>';
  content.replaceChildren(smtp,developer,grid);
  SmtpSettings.mount(smtp,{apiFetch});
  DeveloperIntegrations.mount(developer,{apiFetch});
  try {
    const response = await apiFetch('/api/integrations');
    if (!response.ok) throw Error('Não foi possível carregar as integrações.');
    const settings = await response.json();
    if (!grid.isConnected) return;
    grid.innerHTML = crmIntegrations.map(integration => renderCrmIntegration(integration, settings[integration.id])).join('') +
      googleIntegrations.map(integration => renderGoogleIntegration(integration, settings[integration.id])).join('');
    if (settings.kommo?.connected) KommoImport.mountHealth(grid.querySelector('#kommo-sync-health'));
    for (const button of grid.querySelectorAll('[data-reconnect][data-has-config]')) {
      void checkSavedIntegration(button);
    }
  } catch (error) {
    if (grid.isConnected) grid.innerHTML = '<p class="loading-state" role="alert">' + esc(error.message) + '</p>';
  }
}

async function sendIntegrationRequest(provider, body, save = false) {
  const response = await apiFetch('/api/integrations/' + provider + (save ? '' : '/test'), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
}

function showConnectedIntegration(card) {
  setIntegrationStatus(card, 'connected');
  card.querySelector('[data-preview]').hidden = false;
  const panel = card.querySelector('#kommo-import-panel');
  if (panel && !panel.firstElementChild) KommoImport.mount(panel);
}

async function checkSavedIntegration(button, manual = false) {
  const card = button.closest('.integration-card');
  const settings = card.querySelector('.integration-settings');
  const feedback = card.querySelector('.integration-feedback');
  if (!button.hasAttribute('data-has-config')) {
    settings.open = true;
    const address = settings.querySelector('input[name="baseUrl"]');
    if (address?.value) settings.querySelector('input[name="token"]').focus();
    else address?.focus();
    feedback.textContent = address ? 'Confira o endereço e informe o token da conta para conectar.'
      : 'A credencial e a propriedade do Google precisam ser configuradas no servidor do CRM.';
    return;
  }

  const fields = settings.querySelector('fieldset');
  const preview = card.querySelector('[data-preview]');
  button.disabled = true;
  if (fields) fields.disabled = true;
  preview.hidden = true;
  setIntegrationStatus(card, 'checking');
  feedback.textContent = '';
  try {
    await sendIntegrationRequest(button.dataset.reconnect, {});
    if (!card.isConnected) return;
    showConnectedIntegration(card);
    if (manual) feedback.textContent = 'Conexão confirmada.';
  } catch (error) {
    if (!card.isConnected) return;
    setIntegrationStatus(card, 'disconnected');
    feedback.textContent = error.message || 'Falha na conexão.';
    if (manual) settings.open = true;
  } finally {
    button.disabled = false;
    if (fields) fields.disabled = false;
  }
}

async function integrationRequest(formElement, card, action) {
  const provider = formElement.dataset.integration;
  const feedback = card.querySelector('.integration-feedback');
  const reconnect = card.querySelector('[data-reconnect]');
  const fields = formElement.querySelector('fieldset');
  const body = Object.fromEntries(new FormData(formElement));
  if (!formElement.reportValidity() || fields.disabled) return;

  fields.disabled = true;
  reconnect.disabled = true;
  feedback.textContent = 'Verificando conexão…';
  try {
    await sendIntegrationRequest(provider, body, action === 'save');
    if (!card.isConnected) return;
    if (action === 'test') {
      feedback.textContent = 'Conexão válida. Salve para ativar.';
    } else {
      formElement.elements.token.value = '';
      formElement.elements.token.placeholder = 'Deixe vazio para manter o token';
      reconnect.setAttribute('data-has-config', '');
      showConnectedIntegration(card);
      feedback.textContent = 'Conexão salva e confirmada.';
    }
  } catch (error) {
    feedback.textContent = error.message || 'Falha na conexão.';
  } finally {
    fields.disabled = false;
    reconnect.disabled = false;
  }
}
async function showPreview(provider, card) {
  const feedback = card.querySelector('.integration-feedback');
  feedback.textContent = 'Consultando dados...';
  try {
    const response = await apiFetch('/api/integrations/' + provider + '/preview');
    const list = await response.json();
    if (!response.ok) throw Error(list.error);
    if (Array.isArray(list.metrics)) {
      const format = new Intl.NumberFormat('pt-BR', {maximumFractionDigits: 2});
      card.querySelector('.integration-preview').innerHTML = '<h3>' + esc(list.period) + '</h3>' +
        (list.metrics.length ? '<ul>' + list.metrics.map(([label, value]) => {
          const display = typeof value === 'number' || (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value))
            ? format.format(Number(value)) : value;
          return '<li>' + esc(label) + ' <strong>' + esc(display) + '</strong></li>';
        }).join('') + '</ul>' : '<p>O serviço retornou um relatório sem dados nesse período.</p>');
      feedback.textContent = '';
      return;
    }
    card.querySelector('.integration-preview').innerHTML =
      Object.entries(list).map(([label, rows]) =>
        '<h3>' + ({ contacts: 'Contatos', leads: 'Negócios', clients: 'Clientes',
          events: 'Eventos' }[label] || esc(label)) + '</h3>' +
        (rows.length ? '<ul>' + rows.map(row => '<li>' + esc(row.name) +
          ' <small>#' + esc(row.id) + '</small></li>').join('') + '</ul>' :
          '<p>Nenhum registro encontrado.</p>')).join('');
    feedback.textContent = 'Dados atualizados.';
  } catch (error) {
    feedback.textContent = error.message || 'Falha na consulta.';
  }
}
function describeUpdate(changes) {
  if (!changes?.length) return 'Atualização registrada; o histórico disponível informa apenas a data';
  const types = {lead_status_changed:'Etapa alterada',sale_field_changed:'Valor do negócio alterado',
    name_field_changed:'Nome alterado',responsible_user_changed:'Responsável alterado',
    lead_added:'Negócio criado',lead_deleted:'Negócio excluído',lead_restored:'Negócio restaurado',
    entity_tag_added:'Etiqueta adicionada',entity_tag_deleted:'Etiqueta removida',
    common_note_added:'Nota adicionada',task_added:'Tarefa criada',task_completed:'Tarefa concluída'};
  return [...new Set(changes.map(({action,before,after}) => {
    const label = types[action] || (/^custom_field_/.test(action) ? 'Campo personalizado alterado ('+action+')' : 'Evento registrado no Kommo ('+(action || 'tipo indisponível')+')');
    if (before && after && before !== after) return label+' de '+before+' para '+after;
    if (after) return label+' para '+after;
    return label;
  }))].sort().join(' · ');
}

async function showRecordDates(table, record, records, group) {
  const section = document.createElement('section');
  section.className = 'rel-group';
  const title = document.createElement('h3');
  title.className = 'rel-heading';
  title.textContent = 'Datas do histórico';
  const list = document.createElement('ul');
  list.className = 'rel-list';
  const message = document.createElement('p');
  message.className = 'rel-copy';
  message.textContent = 'Carregando datas…';
  section.append(title, list, message);
  group.prepend(section);
  await loadPortfolioDates(records);
  if (!section.isConnected) return;
  const company = table === 'companies';
  const people = new Map((company ? records.contacts.filter(person => person.company === record.id) : [record])
    .map(person => [person.id, person.name]));
  const deals = records.deals.filter(deal => people.has(deal.contact) || (company && deal.company === record.id));
  const dealIds = new Set(deals.map(deal => String(deal.id)));
  const rows = [];
  const updated = commercialDay(record.updated_at);
  if (updated) rows.push({day:updated,text:'Última atualização do cadastro · CRM Apito'});
  const labels = {won:'Negócio ganho', lost:'Perda', closed:'Conclusão', approved:'Aprovação do orçamento', updated:'Última atualização', stage:'Atualização de etapa'};
  for (const event of records.portfolioDates.events || []) {
    if (!people.has(event.contact_id) && !(event.origin === 'CRM Apito' && dealIds.has(String(event.reference)))) continue;
    const label = event.kind === 'updated' ? describeUpdate(event.changes) : labels[event.kind] || event.kind;
    rows.push({day:event.day, text:[label, event.origin + ' #' + event.reference, company && people.get(event.contact_id)].filter(Boolean).join(' · ')});
  }
  rows.sort((a,b) => b.day.localeCompare(a.day) || a.text.localeCompare(b.text,'pt-BR'));
  for (const row of rows) {
    const item = document.createElement('li');
    item.textContent = row.day.split('-').reverse().join('/') + ' — ' + row.text;
    list.append(item);
  }
  message.textContent = records.portfolioDates.failed ? 'Não foi possível carregar as datas do histórico comercial.' : rows.length ? '' : 'Nenhuma data registrada.';
  message.hidden = !message.textContent;
}

const recordAmountFormatter = new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
function parseRecordAmount(value) {
  const raw = value.trim();
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(raw)) return Number(raw.replaceAll('.','').replace(',','.'));
  return /^\d+(?:[,.]\d{1,2})?$/.test(raw) ? Number(raw.replace(',','.')) : NaN;
}

function recordField(table, row, key) {
  const name = key === 'name' ? 'Nome '+(table === 'contacts' ? 'do ' : 'da ')+singular[table] :
    table === 'contacts' && ['email','phone'].includes(key) ? labels[key]+' principal' : labels[key];
  let input;
  if (key === 'contact' || key === 'company') {
    input = '<select name="' + key + '"></select>';
  } else if (key === 'stage') {
    input = '<select name="stage">' + data.stages.map(stage =>
      '<option value="' + esc(stage) + '"' + (stage === row.stage ? ' selected' : '') + '>' + esc(stageLabel(stage)) + '</option>'
    ).join('') + '</select>';
  } else if (key === 'notes') {
    input = '<textarea name="notes" rows="3">' + esc(row.notes) + '</textarea>';
  } else if (key === 'amount') {
    const amount = row.amount == null || row.amount === '' ? '' : recordAmountFormatter.format(Number(row.amount));
    input = '<span class="record-money"><span aria-hidden="true">R$</span><input name="amount" inputmode="decimal" maxlength="26" value="'+esc(amount)+'"></span>';
  } else {
    const type = {follow_up_on:'date', email:'email', phone:'tel'}[key] || 'text';
    const attrs = {name:'required maxlength="200"', next_action:'maxlength="200"',
      lead_origin_override:'maxlength="100" placeholder="Ex.: Indicação"',
      follow_up_on:'min="0001-01-01" max="9999-12-31"'}[key] || '';
    input = '<input name="' + key + '" type="' + type + '" ' + attrs + ' value="' + esc(row[key]) + '">';
  }
  return '<label data-record-field="' + key + '"' + (key === 'name' || key === 'notes' ? ' class="record-full"' : '') +
    '>' + name + input + '</label>';
}

function recordEditorBusy() {
  return Boolean($('#record-dialog [data-saving=true]'));
}

function hasOpportunityLink() {
  const {contact,company} = $('#record-editor').elements;
  return Boolean(contact?.value || company?.value);
}

function updateRecordSave() {
  const missing = editing?.table === 'deals' && !hasOpportunityLink();
  $('#record-save').disabled = missing || recordEditorBusy();
  const reminder = $('#fields [data-link-required]');
  if (!reminder) return;
  reminder.hidden = !missing;
  if (missing) reminder.closest('details').open = true;
}

function mountDealContactDetails(contactSelect) {
  const details = document.createElement('section');
  details.className = 'linked-contact';
  contactSelect.closest('label').nextElementSibling.after(details);
  function show() {
    const contact = directory.contacts.get(Number(contactSelect.value));
    if (!contact) {
      details.innerHTML = '<p>Vincule um contato ou selecione uma empresa.</p>';
      return;
    }
    const entries = [['Empresa', linked('companies', contact.company)], ['E-mail', contact.email], ['Telefone', contact.phone]];
    details.innerHTML = '<h3>' + esc(contact.name) + '</h3><dl>' + entries.map(([label, value]) =>
      '<div><dt>' + label + '</dt><dd>' + esc(value || 'Não informado') + '</dd></div>').join('') + '</dl>';
    const budgets = (contact.commercial_history || []).filter(group => group.origin === 'MeEventos');
    const heading = document.createElement('h4');
    heading.textContent = 'Orçamentos do contato · MeEventos';
    details.append(heading);
    const outcomes = {approved:'Aprovado', open:'Em aberto', lost:'Perdido ou recusado', closed_unknown:'Finalizado sem desfecho', cancelled:'Cancelado'};
    for (const group of budgets) {
      const line = document.createElement('p');
      line.textContent = (outcomes[group.outcome] || group.outcome) + ' · ' + group.refs.map(id => '#' + id).join(', ');
      details.append(line);
    }
    if (!budgets.length) {
      const message = document.createElement('p');
      message.textContent = data.historyUnavailable ? 'Histórico indisponível.' : 'Nenhum orçamento identificado no histórico deste contato.';
      details.append(message);
    }
  }
  contactSelect.addEventListener('change', show);
  show();
}

function mountRecordSummary(table, id, editor, relationships, initial, onWhatsApp) {
  const fields = editor.elements;
  const snapshot = $('#record-summary');
  const kind = {deals:'Oportunidade',contacts:'Contato',companies:'Empresa'}[table];
  const summaryLink = (iconName, value, caption, key, canOpen = false) =>
    '<div class="record-summary-link">' + icon(iconName,25) + '<div class="record-summary-link-copy">' +
    (canOpen ? '<button type="button" class="record-summary-open" data-record-open="'+key+'">'+esc(value)+'</button>' : '<strong>'+esc(value)+'</strong>') +
    '<small>'+caption+'</small></div><button type="button" class="record-summary-edit" data-record-edit="'+key+
    '" aria-label="Editar '+caption.toLocaleLowerCase('pt-BR')+'" title="Editar '+caption.toLocaleLowerCase('pt-BR')+'">'+icon('edit',20)+'</button></div>';
  snapshot.innerHTML = '<p class="record-summary-kind">'+kind+'</p><h3 class="record-summary-name"></h3>'+
    (table === 'deals' ? '<label class="record-summary-stage"><span class="stage-dot"></span></label><p class="record-summary-value"></p>' : '')+
    '<div class="record-summary-links"></div><div class="record-summary-actions"></div>';
  const title = snapshot.querySelector('.record-summary-name');
  const links = snapshot.querySelector('.record-summary-links');
  const actions = snapshot.querySelector('.record-summary-actions');
  const amount = snapshot.querySelector('.record-summary-value');
  let lead = initial;
  let capturedOrigin = lead.capturedOrigin || lead.originLabel;

  function identity() {
    title.textContent = fields.name.value.trim() || (id ? kind : (table === 'contacts' ? 'Novo ' : 'Nova ')+singular[table]);
    if (amount) {
      const value = parseRecordAmount(fields.amount.value);
      amount.textContent = Number.isFinite(value) ? money(value) : 'A definir';
    }
  }
  function linkedRow(key) {
    return directory[key === 'contact' ? 'contacts' : 'companies'].get(Number(fields[key]?.value));
  }
  function showLinks() {
    const contact = linkedRow('contact');
    const company = linkedRow('company');
    const origin = fields.lead_origin_override?.value.trim() || capturedOrigin;
    const card = table === 'deals' && id ? leadCard({
      ...lead, lead_origin_override:origin,
      ...(String(lead.contact || '') !== fields.contact.value ? {email:null,phone:null,conversationId:null} : {})
    },contact,{hideOrigin:true}) : null;
    links.innerHTML = table === 'deals'
      ? summaryLink('users', contact?.name || 'Sem contato vinculado', 'Contato', 'contact', Boolean(contact && relationships))+
        summaryLink('building', company?.name || 'Sem empresa vinculada', 'Empresa', 'company', Boolean(company && relationships))+
        summaryLink('globe', origin || 'Não informada', 'Origem do lead', 'lead_origin_override')+
        (card ? card.info+card.action : '')
      : table === 'contacts'
        ? summaryLink('building', company?.name || 'Sem empresa vinculada', 'Empresa', 'company', Boolean(company && relationships))+
          summaryLink('envelope', fields.email.value || 'Não informado', 'E-mail', 'email')+
          summaryLink('phone', fields.phone.value || 'Não informado', 'Telefone', 'phone')
        : summaryLink('pin',fields.city.value || 'Não informada','Cidade','city');
  }
  fields.name.addEventListener('input', identity);
  fields.amount?.addEventListener('input', identity);
  for (const key of ['contact','company']) fields[key]?.addEventListener('change', showLinks);
  for (const key of ['lead_origin_override','email','phone','city']) fields[key]?.addEventListener('input', showLinks);
  if (fields.stage) {
    const stage = fields.stage.cloneNode(true);
    stage.removeAttribute('name');
    stage.setAttribute('aria-label','Etapa no resumo');
    const group = snapshot.querySelector('.record-summary-stage');
    group.append(stage);
    function showStage() {
      stage.value = fields.stage.value;
      group.querySelector('.stage-dot').className = 'stage-dot '+stageTone(stage.value);
    }
    fields.stage.addEventListener('change', showStage);
    stage.onchange = () => { fields.stage.value = stage.value; showStage(); };
    showStage();
  }
  links.onclick = event => {
    const whatsapp = event.target.closest('[data-lead-phone]');
    if (whatsapp) { onWhatsApp(whatsapp); return; }
    const read = event.target.closest('[data-record-open]');
    if (read && !recordEditorBusy()) {
      const record = linkedRow(read.dataset.recordOpen);
      if (record) relationships?.navigate(read.dataset.recordOpen === 'contact' ? 'contacts' : 'companies', record);
    }
    const edit = event.target.closest('[data-record-edit]');
    if (edit && !recordEditorBusy()) {
      const input = fields[edit.dataset.recordEdit];
      const details = input.closest('details');
      if (details) details.open = true;
      const picker = input.closest('label').nextElementSibling;
      (picker?.matches('.opportunity-picker') ? picker.querySelector('input') : input).focus();
    }
  };
  identity();
  showLinks();
  return {actions, updateOrigin(result) {
    lead = {...initial, ...result};
    capturedOrigin = result.capturedOrigin || result.originLabel || initial.capturedOrigin || initial.originLabel || result.origin;
    showLinks();
  }};
}

function form(table, id, trail = [], initial = {}) {
  if(!data||data.partial){
    const session=crmSession,from=page;
    $('#alert').textContent='Carregando ficha…';
    return ensureCrmData().then(()=>{
      if(session!==crmSession||page!==from)return;
      $('#alert').textContent='';
      if(id&&!data[table].some(x=>x.id===id))throw Error('Registro indisponível.');
      form(table,id,trail,initial);
    }).catch(e=>{if(session===crmSession&&page===from)$('#alert').textContent=e.message;});
    return;
  }
  const row = id ? data[table].find(record => record.id === id) : initial;
  if (!row || recordEditorBusy()) return;
  const dialog = $('#record-dialog');
  const editor = $('#record-editor');
  const fields = $('#fields');
  const related = $('#record-related');
  const activity = $('#record-activity');
  const menu = dialog.querySelector('.record-menu');
  const menuBody = menu.querySelector('.record-menu-body');
  const deal = table === 'deals';
  const savedWithoutLink = deal && Boolean(id) && !row.contact && !row.company;
  editing = { table, id };
  dialog.dataset.recordType = table;
  activity.replaceChildren();
  activity.hidden = true;
  related.replaceChildren();
  menu.open = false;
  menu.hidden = !id;
  menuBody.replaceChildren();
  $('#record-task-form').onsubmit = null;
  $('#error').textContent = '';
  const title = (id ? 'Editar ' : table === 'contacts' ? 'Novo ' : 'Nova ') + singular[table];
  const field = key => recordField(table,row,key);
  const followup = '<div class="record-section-title"><h3>Acompanhamento</h3>'+
    (id ? '<button type="button" class="record-outline" data-record-add-task' +
      (savedWithoutLink ? ' disabled title="Salve um vínculo para adicionar tarefas."' : '') +
      '>'+icon('plus',16)+' Adicionar tarefa</button>' : '')+'</div>';
  if (deal) {
    const followupFields = '<section class="record-followup">'+followup+'<div class="record-followup-grid">'+
      ['next_action','follow_up_on','notes'].map(field).join('')+'</div><div data-record-task></div></section>';
    const linkFields = '<details class="record-link-editors"><summary>Contato, empresa e origem</summary>'+
      '<p class="deal-link-required" data-link-required role="status" hidden>Associe ou cadastre pelo menos um contato ou uma empresa para salvar a oportunidade.</p>'+
      (savedWithoutLink ? '<p class="deal-link-help">Salve o vínculo para liberar tarefas e planejamento de eventos.</p>' : '')+
      ['contact','company','lead_origin_override'].map(field).join('')+'</details>';
    fields.innerHTML = '<div class="record-primary">' + ['name','amount','stage'].map(field).join('') + '</div>'+
      (!row.contact && !row.company ? linkFields+followupFields : followupFields+linkFields);
  } else {
    fields.innerHTML = keys[table].map(field).join('');
  }
  if (table === 'contacts') {
    mountLinkPicker('company', row.company);
    ContactMethods.mount(editor, row);
  }
  if (deal) {
    mountOpportunityPicker('contact', row.contact);
    mountOpportunityPicker('company', row.company);
    mountDealContactDetails(editor.elements.contact);
    editor.elements.contact.addEventListener('change',updateRecordSave);
    editor.elements.company.addEventListener('change',updateRecordSave);
  }
  const relationships = RecordRelationships.mount(table, row, data, trail, form);
  $('#modalTitle').textContent = title;
  const summary = mountRecordSummary(table, id, editor, relationships, row, button => {
    if (!leaveEditor()) return;
    dialog.close();
    openLeadWhatsApp(button);
  });
  const reloadHistory = id ? RecordDialog.mountActivity(activity, {table,id,apiFetch,updateOrigin:summary.updateOrigin}) : undefined;
  const groups = fields.querySelector('.rel-groups');
  if (groups) {
    fields.insertAdjacentHTML('beforeend','<section class="record-followup">'+followup+'<div data-record-task></div></section>');
    const links = document.createElement('details');
    links.className = 'record-related-panel';
    links.innerHTML = '<summary>Vínculos, dados comerciais e conversas</summary>';
    links.append(groups);
    related.append(links);
    let loaded = false;
    links.ontoggle = () => {
      if (!links.open || loaded) return;
      loaded = true;
      void showRecordDates(table, row, data, groups);
      CommercialWorkspace.attachProfile(groups,{table,record:row,apiFetch,onActivity:reloadHistory});
      WhatsAppCRM.mountProfile(groups,{apiFetch,kind:table === 'contacts' ? 'contact' : 'company',id,
        openWhatsApp: threadId => {
          if (!leaveEditor()) return;
          dialog.close();
          changePage('whatsapp',threadId);
        }
      });
    };
  }
  if (id && !savedWithoutLink) {
    const links = deal ? {deal_id:id, contact_id:row.contact, company_id:row.company} :
      table === 'contacts' ? {contact_id:id, company_id:row.company} : {company_id:id};
    RecordDialog.mountTask(fields.querySelector('[data-record-task]'), {
      toggle:fields.querySelector('[data-record-add-task]'), apiFetch, links,
      responsible:$('#account-username').textContent,
      initial:()=>({kind:deal ? 'followup' : 'task', title:deal ? editor.elements.next_action.value : '',
        due_on:deal ? editor.elements.follow_up_on.value : ''}),
      afterSave:() => { reloadHistory?.(); void TaskReminders.refresh(); },
    });
  }
  const original = new URLSearchParams(new FormData(editor)).toString();
  function leaveEditor() {
    return !recordEditorBusy() && (new URLSearchParams(new FormData(editor)).toString() === original ||
      window.confirm('Descartar as alterações não salvas desta ficha?'));
  }
  function action(host, label, handler, iconName) {
    const control = document.createElement('button');
    control.type = 'button';
    if (iconName) control.innerHTML = icon(iconName,19);
    const text = document.createElement('span');
    text.textContent = label;
    control.append(text);
    control.onclick = handler;
    host.append(control);
    return control;
  }
  if (id && (deal || table==='contacts')) {
    action(summary.actions,deal&&row.stage==='Ganho'?'Ver proposta e evento':'Enviar proposta',()=>{
      if(!leaveEditor()) return;
      dialog.close();
      openDealProposal(deal?{dealId:id}:{contactId:id});
    },'send');
  }
  if (id && deal) {
    const plan = action(summary.actions,row.proposalEvent?'Abrir evento':'Planejar evento',() => {
      if (!leaveEditor()) return;
      dialog.close();
      if(row.proposalEvent)changePage('eventManagement',{eventId:row.proposalEvent});
      else changePage('operations',id);
      $('#page-title').focus({preventScroll:true});
    },'calendar');
    plan.disabled = savedWithoutLink;
    if (savedWithoutLink) plan.title = 'Salve um vínculo para planejar o evento.';
    const remove = action(menuBody,'Excluir oportunidade',async () => {
      if (recordEditorBusy() || !confirmArchiveDeal(row)) return;
      editor.dataset.saving = 'true';
      remove.disabled = true;
      updateRecordSave();
      menu.open = false;
      $('#error').textContent = '';
      try {
        await archiveDeal(row);
        dialog.close();
        await refresh();
      } catch (error) {
        (dialog.open ? $('#error') : $('#alert')).textContent = error.message;
      } finally {
        delete editor.dataset.saving;
        remove.disabled = false;
        updateRecordSave();
      }
    });
    remove.className = 'record-danger';
  } else if (id) {
    action(summary.actions,'Criar oportunidade',() => {
      if (!leaveEditor()) return;
      const link = table === 'contacts' ? {contact:id,company:row.company} : {company:id};
      form('deals',undefined,[...trail,{table,id,name:row.name}],{name:row.name,stage:data.stages[0],...link});
    },'plus');
    action(menuBody,'Ver vínculos',() => {
      const panel = related.querySelector('details');
      if (!panel) return;
      menu.open = false;
      panel.open = true;
      panel.querySelector('summary').focus();
    });
  }
  menu.hidden = !menuBody.childElementCount;
  updateRecordSave();
  const wasOpen = dialog.open;
  if (!wasOpen) dialog.showModal();
  dialog.scrollTop = 0;
  (wasOpen || matchMedia('(pointer: coarse)').matches ? $('#modalTitle') : editor.elements.name).focus({preventScroll:true});
}
async function refresh(render = true) {
  const session = crmSession;
  const [records,historyResponse] = await Promise.all([loadCrmRecords(),apiFetch('/api/commercial-history').catch(()=>null)]);
  if (crmSession !== session) return;
  records.historyUnavailable = true;
  try {
    if (historyResponse?.ok) {
      const groups = new Map((await historyResponse.json()).map(person => [person.id, person]));
      for (const person of records.contacts) Object.assign(person, groups.get(person.id));
      records.historyUnavailable = false;
    }
  } catch (error) {
    if (!$('#login-screen').hidden) throw error;
  }
  if (crmSession !== session) return;
  data = records;
  directory = buildDirectory(data);
  directory.portfolio = portfolioRanks(data);
  if (render) {
    draw();
    KommoImport.resume();
  }
}
const sidebarToggle = $('#sidebar-toggle');
const sidebarClose = $('#sidebar-close');
const sidebar = $('#crm-sidebar');
const desktopSidebar = matchMedia('(width > 960px)');
function syncSidebarFocus() {
  sidebar.inert = desktopSidebar.matches && sidebarToggle.getAttribute('aria-expanded') === 'false';
}
sidebarClose.onclick = () => {
  sidebarToggle.setAttribute('aria-expanded', 'false');
  sidebarToggle.focus({preventScroll:true});
  syncSidebarFocus();
};
sidebarToggle.onclick = () => {
  sidebarToggle.setAttribute('aria-expanded', 'true');
  syncSidebarFocus();
  sidebarClose.focus({preventScroll:true});
};
desktopSidebar.addEventListener('change', syncSidebarFocus);

$('#menu-toggle').onclick = event => {
  const toggle = event.currentTarget;
  toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
};
$('#main-nav').onclick = event => {
  const button = event.target.closest('[data-page]');
  if (button) {
    changePage(button.dataset.page);
    $('#page-title').focus({preventScroll: true});
  }
};
$('#create').onclick = () => { form(page === 'dashboard' ? 'deals' : page); };
const movesInProgress = new Set();
function confirmArchiveDeal(row) {
  return !movesInProgress.has(row.id) && window.confirm('Excluir a oportunidade “' + row.name +
    '” do funil?\n\nO contato, a empresa, as propostas e os eventos vinculados serão preservados.');
}
async function archiveDeal(row) {
  movesInProgress.add(row.id);
  try {
    const response = await apiFetch('/api/deals/' + row.id, {method:'DELETE',headers:{'Content-Type':'application/json'}});
    if (!response.ok && response.status !== 404) throw Error((await response.json()).error || 'Não foi possível excluir a oportunidade.');
  } finally {
    movesInProgress.delete(row.id);
  }
}
const reduceDragMotion = matchMedia('(prefers-reduced-motion: reduce)');
const content = $('#content');
let gesture = null;
let deferredDealBoard = null;

function renderDealBoard(board = deferredDealBoard) {
  if (!board?.isConnected) return false;
  if (gesture) {
    deferredDealBoard = board;
    return false;
  }
  deferredDealBoard = null;
  renderRows();
  return true;
}

function positionDealPreview(drag) {
  drag.preview.style.transform = `translate3d(${drag.x - drag.offsetX}px, ${drag.y - drag.offsetY}px, 0)`;
}

function liftDealCard(drag) {
  const bounds = drag.card.getBoundingClientRect();
  drag.offsetX = drag.startX - bounds.left;
  drag.offsetY = drag.startY - bounds.top;
  const preview = document.createElement('div');
  preview.className = 'deal-drag-preview';
  preview.setAttribute('aria-hidden', 'true');
  preview.inert = true;
  preview.style.width = bounds.width + 'px';
  preview.style.setProperty('--drag-grab-x', drag.offsetX + 'px');
  preview.style.setProperty('--drag-grab-y', drag.offsetY + 'px');
  const copy = drag.card.cloneNode(true);
  copy.removeAttribute('data-id');
  copy.removeAttribute('data-table');
  preview.append(copy);
  if (typeof preview.showPopover === 'function') preview.setAttribute('popover', 'manual');
  content.append(preview);
  drag.preview = preview;
  positionDealPreview(drag);
  if (preview.hasAttribute('popover')) preview.showPopover();
  drag.card.classList.add('dragging');
}

function dropColumn(drag) {
  const column = document.elementFromPoint(drag.x, drag.y)?.closest('[data-stage]');
  return column?.parentElement === drag.board ? column : null;
}

function paintDealDrag(drag) {
  drag.frame = 0;
  positionDealPreview(drag);
  const bounds = drag.board.getBoundingClientRect();
  const scrollLeft = drag.board.scrollLeft;
  if (drag.x >= bounds.left && drag.x <= bounds.right && drag.y >= bounds.top && drag.y <= bounds.bottom) {
    if (drag.x > bounds.right - 40) drag.board.scrollLeft += 24;
    else if (drag.x < bounds.left + 40) drag.board.scrollLeft -= 24;
  }
  const column = dropColumn(drag);
  if (column !== drag.column) {
    drag.column?.classList.remove('drop-target');
    drag.column = column;
    column?.classList.add('drop-target');
  }
  if (drag.board.scrollLeft !== scrollLeft) drag.frame = requestAnimationFrame(() => paintDealDrag(drag));
}

function releaseDealDrag(drag) {
  gesture = null;
  cancelAnimationFrame(drag.frame);
  drag.column?.classList.remove('drop-target');
}

async function settleDealPreview(drag, destination) {
  if (!drag.preview) return;
  const bounds = destination?.getBoundingClientRect();
  destination?.classList.add('deal-card-landing');
  try {
    if (drag.preview.isConnected && !reduceDragMotion.matches) {
      drag.preview.classList.add('is-settling');
      const frames = bounds
        ? [{ transform: drag.preview.style.transform }, { transform: `translate3d(${bounds.left}px, ${bounds.top}px, 0)` }]
        : [{ opacity: 1 }, { opacity: 0 }];
      await drag.preview.animate(frames, { duration: 190, easing: 'cubic-bezier(.2,.75,.3,1)', fill: 'forwards' }).finished;
    }
  } finally {
    drag.preview.remove();
    drag.card.classList.remove('dragging');
    destination?.classList.remove('deal-card-landing');
    if (!content.querySelector('.deal-drag-preview')) renderDealBoard();
  }
}
content.addEventListener('pointerdown', event => {
  if (window.CrmMobile?.active || event.target.closest('[data-lead-phone],[data-deal-offer]')) return;
  const card = event.target.closest('.deal-card');
  const board = card?.closest('.board');
  if (!board || gesture || card.classList.contains('dragging') ||
      !event.isPrimary || event.button !== 0 || movesInProgress.has(Number(card.dataset.id))) return;
  gesture = { card, board, pointer: event.pointerId, startX: event.clientX, startY: event.clientY,
    x: event.clientX, y: event.clientY, frame: 0, column: null, preview: null };
  card.setPointerCapture(event.pointerId);
});
content.addEventListener('pointermove', event => {
  const drag = gesture;
  if (!drag || drag.pointer !== event.pointerId) return;
  drag.x = event.clientX;
  drag.y = event.clientY;
  if (!drag.preview) {
    if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 7) return;
    liftDealCard(drag);
  }
  if (!drag.frame) drag.frame = requestAnimationFrame(() => paintDealDrag(drag));
});
function cancelDealDrag(event) {
  if (gesture?.pointer !== event.pointerId) return;
  const drag = gesture;
  releaseDealDrag(drag);
  void settleDealPreview(drag, drag.card);
}
document.addEventListener('lostpointercapture', cancelDealDrag);
content.addEventListener('pointercancel', cancelDealDrag);
content.addEventListener('pointerup', async event => {
  const drag = gesture;
  if (!drag || drag.pointer !== event.pointerId) return;
  releaseDealDrag(drag);
  if (!drag.preview) {
    // Let the normal click handler open the focused card before refreshing the board.
    if (deferredDealBoard) setTimeout(() => renderDealBoard(), 0);
    return;
  }
  drag.x = event.clientX;
  drag.y = event.clientY;
  positionDealPreview(drag);
  // The browser dispatches a click immediately after pointerup, including after a drag.
  const suppress = click => { click.preventDefault(); click.stopImmediatePropagation(); };
  drag.card.addEventListener('click', suppress, { once: true, capture: true });
  setTimeout(() => drag.card.removeEventListener('click', suppress, true), 0);
  const column = dropColumn(drag);
  const deal = data.deals.find(item => item.id === Number(drag.card.dataset.id));
  const stage = column?.dataset.stage;
  if (!stage || !deal || deal.stage === stage) {
    await settleDealPreview(drag, drag.card);
    return;
  }
  if (!deal.contact && !deal.company) {
    void settleDealPreview(drag, drag.card);
    form('deals',deal.id);
    $('#fields .opportunity-picker input[type=search]')?.focus();
    return;
  }
  movesInProgress.add(deal.id);
  $('#alert').textContent = '';
  try {
    const res = await apiFetch('/api/deals/' + deal.id, { method: 'PATCH',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stage }) });
    if (!res.ok) throw Error((await res.json()).error || 'Não foi possível mover o negócio.');
  } catch (error) {
    $('#alert').textContent = error.message;
    await settleDealPreview(drag, drag.card);
    movesInProgress.delete(deal.id);
    return;
  }

  const updatedDeal = data.deals.find(item => item.id === deal.id);
  if (updatedDeal) updatedDeal.stage = stage;
  let destination;
  if (renderDealBoard(drag.board)) {
    destination = drag.board.querySelector('.deal-card[data-id="' + deal.id + '"]');
  }
  try {
    await settleDealPreview(drag, destination);
    if (updatedDeal && directory && !data.partial) directory.portfolio=portfolioRanks(data);
  } catch (error) {
    $('#alert').textContent = error.message;
  } finally {
    movesInProgress.delete(deal.id);
  }
});
$('#content').addEventListener('click', async event => {
  const dealCard = event.target.closest('.deal-card');
  if (dealCard && movesInProgress.has(Number(dealCard.dataset.id))) return;
  const proposal = event.target.closest('[data-deal-offer]');
  if(proposal){ openDealProposal({dealId:Number(proposal.dataset.dealOffer)}); return; }
  const whatsapp = event.target.closest('[data-lead-phone]');
  if (whatsapp) { openLeadWhatsApp(whatsapp); return; }
  const view = event.target.closest('[data-board-view]');
  if (view) {
    boardView = view.dataset.boardView;
    boardPages.clear();
    search = '';
    draw();
    $('#content [aria-pressed="true"]')?.focus({preventScroll:true});
    return;
  }
  const pager = event.target.closest('[data-page-number]');
  if (pager) {
    const column = Number(pager.dataset.column);
    boardPages.set(column, Number(pager.dataset.pageNumber));
    renderRows();
    $('#rows [data-column="' + column + '"]:not(:disabled)')?.focus({preventScroll:true});
    return;
  }
  const step = event.target.closest('[data-directory-step]');
  if (step && directoryFilters[page]) {
    directoryPage += Number(step.dataset.directoryStep);
    renderRows();
    const collection = $('.collection-card');
    collection.focus({ preventScroll: true });
    collection.scrollIntoView({ block: 'start' });
    return;
  }
  const link = event.target.closest('[data-go]');
  if (link) {
    if (link.dataset.go === 'deals') {
      if (!link.hasAttribute('data-current-board')) boardView = 'deals';
      pipelineFocus = 'all';
    }
    changePage(link.dataset.go);
    return;
  }
  const add = event.target.closest('[data-new]');
  if (add) { form(add.dataset.new); return; }
  const reconnect = event.target.closest('[data-reconnect]');
  if (reconnect) {
    await checkSavedIntegration(reconnect, true);
    return;
  }
  const preview = event.target.closest('[data-preview]');
  if (preview) {
    await showPreview(preview.dataset.preview, preview.closest('.integration-card'));
    return;
  }
  const test = event.target.closest('[data-test]');
  if (test) {
    await integrationRequest(test.closest('form'), test.closest('.integration-card'), 'test');
    return;
  }
  const record = event.target.closest('[data-id][data-table]');
  if (record) form(record.dataset.table, Number(record.dataset.id));
});
// One contextual menu for every stage. The portfolio action only creates a linked opportunity.
$('#content').addEventListener('contextmenu', event => {
  const card = event.target.closest('.portfolio-card, .deal-card[data-table="deals"]');
  if (!card || !['contacts', 'companies', 'deals'].includes(card.dataset.table)) return;
  event.preventDefault();
  document.getElementById('portfolio-opportunity-menu')?.remove();
  const table = card.dataset.table;
  const id = Number(card.dataset.id);
  const isDeal = table === 'deals';
  if (isDeal && (gesture || movesInProgress.has(id))) return;
  const row = isDeal ? data.deals.find(deal => deal.id === id) : directory[table].get(id);
  if (!row) return;
  const menu = document.createElement('div');
  menu.id = 'portfolio-opportunity-menu';
  menu.popover = 'auto';
  menu.setAttribute('role','menu');
  menu.setAttribute('aria-label','Ações de ' + row.name);
  const action = document.createElement('button');
  action.type = 'button';
  action.setAttribute('role','menuitem');
  action.className = isDeal ? 'deal-remove' : 'rel-action';
  action.innerHTML = isDeal ? icon('trash',17) + 'Excluir oportunidade' : 'Enviar para oportunidades';
  action.onclick = async () => {
    menu.hidePopover();
    if (!card.isConnected) return;
    if (isDeal) {
      if (!confirmArchiveDeal(row)) return;
      const board = card.closest('.board');
      const session = crmSession;
      $('#alert').textContent = '';
      try {
        await archiveDeal(row);
        if (session !== crmSession || !data) return;
        data.deals = data.deals.filter(item => item.id !== id);
        directory.portfolio = portfolioRanks(data);
        renderDealBoard(board);
      } catch (error) {
        if (session === crmSession) $('#alert').textContent = error.message;
      }
      return;
    }
    const links = table === 'contacts' ? {contact: row.id, company: row.company} : {company: row.id};
    await form('deals', undefined, [], {name: row.name, stage: data.stages[0], ...links});
    $('#record-dialog[open] .record-summary-stage select')?.focus();
  };
  if (isDeal && window.CrmMobile?.active) {
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'm-stage-edit';
    edit.setAttribute('role','menuitem');
    edit.textContent = 'Alterar etapa';
    edit.onclick = async () => {
      menu.hidePopover();
      if (!card.isConnected) return;
      await form('deals', id);
      $('#record-dialog[open] .record-summary-stage select')?.focus();
    };
    menu.append(edit);
  }
  menu.append(action);
  document.body.append(menu);
  menu.addEventListener('toggle', () => {
    if (!menu.matches(':popover-open')) menu.remove();
  });
  menu.showPopover();
  const bounds = card.getBoundingClientRect();
  menu.style.left = Math.max(0, Math.min(event.clientX || bounds.left, innerWidth - menu.offsetWidth)) + 'px';
  menu.style.top = Math.max(0, Math.min(event.clientY || bounds.bottom, innerHeight - menu.offsetHeight)) + 'px';
  action.focus();
});
$('#content').addEventListener('submit', async event => {
  if (!event.target.matches('[data-integration]')) return;
  event.preventDefault();
  await integrationRequest(event.target, event.target.closest('.integration-card'), 'save');
});
const recordDialog = $('#record-dialog');
const closeRecord = recordDialog.querySelector('.record-close');
closeRecord.innerHTML = icon('close',21);
closeRecord.onclick = $('#cancel').onclick = () => {
  if (!recordEditorBusy()) recordDialog.close();
};
recordDialog.addEventListener('cancel',event=>{ if (recordEditorBusy()) event.preventDefault(); });
$('#record-editor').onsubmit = async event => {
  event.preventDefault();
  if (!editing || recordEditorBusy()) return;
  const editor = event.target;
  $('#error').textContent = '';
  editor.dataset.saving = 'true';
  updateRecordSave();
  try {
    const { table, id } = editing;
    const values = Object.fromEntries(new FormData(editor));
    if (table === 'contacts') {
      Object.assign(values, ContactMethods.values(editor));
      delete values.emails_extra;
      delete values.phones_extra;
    }
    if (table === 'deals') {
      if (!hasOpportunityLink()) throw Error('Vincule a oportunidade a um contato ou a uma empresa.');
      const amount = values.amount.trim() ? parseRecordAmount(values.amount) : 0;
      if (!Number.isFinite(amount)) throw Error('Confira o valor da oportunidade. Use um valor como 1.250,00.');
      values.amount = amount;
    }
    const response = await apiFetch('/api/' + table + (id ? '/' + id : ''), {
      method: id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values)
    });
    if (!response.ok) throw Error((await response.json()).error);
    if (page === 'deals' && table === 'deals' && !id) {
      boardView = 'deals';
      pipelineFocus = 'all';
      search = '';
    }
    recordDialog.close();
    await refresh();
  } catch (error) {
    (recordDialog.open ? $('#error') : $('#alert')).textContent = error.message;
  } finally {
    delete editor.dataset.saving;
    updateRecordSave();
  }
};
window.addEventListener('hashchange', () => {
  if(location.hash===pageAnchors.manualApito && data)return changePage('manualApito');
  if (location.hash === '#escalas' && data) return changePage('eventManagement');
  const taskId = taskFromHash();
  if (taskId && data) changePage('commercialTasks', taskId);
});
start();
