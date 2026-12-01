import {readFileSync} from 'node:fs';
import {query, transaction, closeDatabase} from '../db.mjs';
import {loadBrandRegister, saveBrandRegister, provisionalBrandSource} from '../brand-register.mjs';
import {identifyBrand} from './identificar-marcas.mjs';
import {internalBrands} from './marcas-fontes-crm.mjs';

const domainPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const commercialSuffix = /\.com(?:\.br)?$/;
const options = process.argv.slice(2);
const apply = options.includes('--apply');
const normalizeDomains = options.includes('--normalizar-dominios');
const lookupWeb = !options.includes('--sem-web');
const supplied = new Map();
const imported = new Map();
function validateEvidence(domain, name, source) {
  if (!domainPattern.test(domain) || domain.length > 253 ||
      typeof name !== 'string' || !name.trim() || name.length > 150 ||
      /[\u0000-\u001f\u007f]/u.test(name) || commercialSuffix.test(name.toLowerCase().trim()) ||
      typeof source !== 'string' || !source.trim() || source.length > 2048 ||
      /[\u0000-\u001f\u007f]/u.test(source) || source === provisionalBrandSource) {
    throw Error('Evidência de nome inválida.');
  }
  return {name:name.trim(), source:source.trim()};
}
for (const option of options) {
  if (['--apply','--normalizar-dominios','--sem-web'].includes(option)) continue;
  if (option.startsWith('--evidencias=')) {
    const records = JSON.parse(readFileSync(option.slice('--evidencias='.length),'utf8').replace(/^\uFEFF/,''));
    if (!records || typeof records !== 'object' || Array.isArray(records)) throw Error('Arquivo de evidências inválido.');
    for (const [domain, {name,source}] of Object.entries(records)) imported.set(domain,validateEvidence(domain,name,source));
    continue;
  }
  const split = option.indexOf('=');
  const domain = option.slice(0, split), name = option.slice(split + 1).trim();
  if (split < 1) throw Error('Correção inválida.');
  supplied.set(domain,validateEvidence(domain,name,'Kauann'));
}

function provisionalName(domain) {
  return domain.replace(/^www\./,'').replace(commercialSuffix,'')
    .split(/[.-]+/).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

try {
  const {entries: currentBrands} = await loadBrandRegister(query);
  const {rows} = await query('SELECT id,name,to_jsonb(c)->>\'website\' AS website FROM brain.companies c ORDER BY id');
  const companies = rows.flatMap(company => {
    const brand = currentBrands[company.id];
    const previouslyProvisional = normalizeDomains && brand?.source === provisionalBrandSource && brand.name === company.name;
    const domain = previouslyProvisional ? brand.domain : company.name.trim().toLowerCase().replace(/\.$/,'');
    if (!domainPattern.test(domain) || domain.length > 253 ||
        (normalizeDomains && !commercialSuffix.test(domain)) ||
        (company.website && company.website !== 'https://' + domain)) return [];
    return [{id:company.id, original:company.name, domain, previouslyProvisional}];
  });
  const sources = await internalBrands(query);
  const decisions = [];
  let next = 0, processed = 0;
  async function worker() {
    while (next < companies.length) {
      const {id,original,domain,previouslyProvisional} = companies[next++];
      const evidence = supplied.get(domain) || imported.get(domain) || sources.get(domain) ||
        (lookupWeb && await identifyBrand(domain));
      if (evidence && evidence.name.toLowerCase() !== domain && !commercialSuffix.test(evidence.name.toLowerCase())) {
        decisions.push({id, original, domain, ...evidence});
      } else if (normalizeDomains && !previouslyProvisional) {
        decisions.push({id, original, domain, name:provisionalName(domain), source:provisionalBrandSource});
      }
      if (++processed % 500 === 0) console.log('MARCAS_PROGRESSO',processed,'/',companies.length);
    }
  }
  await Promise.all(Array.from({length:24}, worker));
  const provisional = decisions.filter(entry => entry.source === provisionalBrandSource).length;
  const stats = {analisadas:companies.length, identificadas:decisions.length-provisional,
    rotulos_provisorios:provisional, sem_confirmacao:companies.length-decisions.length+provisional};
  if (apply && decisions.length) {
    const saved = await transaction(async client => {
      const execute = client.query.bind(client);
      await execute("SET LOCAL lock_timeout='10s'");
      await execute("SELECT pg_advisory_xact_lock(hashtext('crm-company-brand-register'))");
      const register = await loadBrandRegister(execute);
      const changed = await execute(`UPDATE brain.companies c SET name=p.name
        FROM jsonb_to_recordset($1::jsonb) p(id integer,original text,domain text,name text)
        WHERE c.id=p.id AND c.name=p.original AND coalesce(nullif(to_jsonb(c)->>'website',''),'https://'||p.domain)='https://'||p.domain
        RETURNING c.id`,[JSON.stringify(decisions)]);
      const ids = new Set(changed.rows.map(c=>c.id));
      const bySource = {};
      for (const {id,domain,name,source} of decisions) {
        if (!ids.has(id)) continue;
        register.entries[id] = {domain,name,source};
        const category = source.startsWith('https://') ? 'site' : source;
        bySource[category] = (bySource[category] || 0) + 1;
      }
      if (ids.size) await saveBrandRegister(execute,register);
      const check = await loadBrandRegister(execute);
      for (const {id,domain,name} of decisions) {
        if (ids.has(id) && (check.entries[id]?.domain !== domain || check.entries[id]?.name !== name)) throw Error('Falha ao verificar o registro de marcas.');
      }
      return {corrigidas:ids.size, origens:bySource, total_arquivo:Object.keys(check.entries).length};
    });
    Object.assign(stats,saved);
  }
  console.log('MARCAS_RESULTADO',JSON.stringify(stats));
  if (apply && supplied.size) {
    const {entries} = await loadBrandRegister(query);
    const confirmed = Object.entries(entries).filter(([,entry])=>supplied.get(entry.domain)?.name === entry.name);
    const {rows:verified} = await query('SELECT id,name FROM brain.companies WHERE id=ANY($1::integer[])',[confirmed.map(([id])=>Number(id))]);
    console.log('MARCAS_EXEMPLOS_CONFIRMADOS',verified.filter(c => c.name===entries[c.id].name).length,'/',supplied.size);
  }
} finally {
  await closeDatabase();
}
