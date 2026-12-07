const namespace = 'http://www.sped.fazenda.gov.br/nfse';
// Leiaute dos endpoints legados do SEFIN Nacional, conforme Anexo I de 09/02/2026.
const version = '1.01';
const maximumAmountCents = 9_999_999_999_999;
const emissionClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset',
});

export class NfseDpsError extends Error {
  constructor(message) {
    super(message);
    this.status = 422;
  }
}

function fail(message) {
  throw new NfseDpsError(message);
}

const present = value => value != null && value !== '';

function code(value, pattern, label) {
  const normalized = typeof value === 'string' || Number.isSafeInteger(value) ? String(value).trim() : '';
  if (!pattern.test(normalized)) fail(`Confira ${label}.`);
  return normalized;
}

function text(value, limit, label, {optional = false, multiline = false, latin = false} = {}) {
  if (value == null && optional) return '';
  if (typeof value !== 'string') fail(`Informe ${label}.`);
  const normalized = value.normalize('NFC').trim().replace(/\r\n?/g, '\n');
  const invalid = /[^\u0009\u000A\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
  if ((!optional && !normalized) || normalized.length > limit || invalid.test(normalized) ||
      (!multiline && /[\t\n]/.test(normalized)) || (latin && /[^ -ÿ]/.test(normalized))) {
    fail(`Confira ${label}. O limite é de ${limit} caracteres.`);
  }
  return normalized;
}

function validTaxId(value) {
  if (/^(\d)\1+$/.test(value)) return false;
  const sums = value.length === 11
    ? [[10, 9, 8, 7, 6, 5, 4, 3, 2], [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]]
    : [[5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]];
  return sums.every(weights => {
    const sum = weights.reduce((total, weight, index) => total + weight * Number(value[index]), 0);
    const remainder = sum % 11;
    const check = remainder < 2 ? 0 : 11 - remainder;
    return check === Number(value[weights.length]);
  });
}

function taxId(raw, label, cnpjOnly = false) {
  const value = typeof raw === 'string' ? raw.toUpperCase().replace(/[.\/\s-]/g, '') : '';
  if (/[A-Z]/.test(value)) {
    fail('O leiaute 1.01 do Emissor Nacional exige CNPJ numérico. Use o portal para CNPJ alfanumérico.');
  }
  if (!(cnpjOnly ? /^\d{14}$/ : /^(?:\d{11}|\d{14})$/).test(value) || !validTaxId(value)) {
    fail(`Confira ${label}.`);
  }
  return value;
}

function date(value, label) {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) fail(`Informe ${label}.`);
  const parsed = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== value) {
    fail(`Informe ${label} válida.`);
  }
  return value;
}

function decimal(value, integerDigits, label, limit) {
  const normalized = typeof value === 'string' || typeof value === 'number'
    ? String(value).trim().replace(',', '.') : '';
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(normalized)) {
    fail(`Informe ${label} com até duas casas decimais.`);
  }
  const [integer, fraction = ''] = normalized.split('.');
  if (integer.length > integerDigits || (limit != null && Number(normalized) > limit)) {
    fail(`Confira ${label} e o limite permitido.`);
  }
  return integer + '.' + fraction.padEnd(2, '0');
}

function domesticAddress(address, {person = false} = {}) {
  const postalCode = typeof address?.postalCode === 'string'
    ? address.postalCode.replace(/[\s-]/g, '') : address?.postalCode;
  return {
    postalCode: code(postalCode, /^\d{8}$/, 'o CEP'),
    ...(person ? {municipalityCode: code(address?.municipalityCode, /^[1-9]\d{6}$/, 'o código IBGE do município do tomador')} : {}),
    street: text(address?.street, 255, 'o logradouro', {latin:true}),
    number: text(address?.number, 60, 'o número do endereço', {latin:true}),
    district: text(address?.district, 60, 'o bairro', {latin:true}),
    complement: text(address?.complement, 156, 'o complemento', {optional:true, latin:true}),
  };
}

function eventData(event) {
  const startDate = date(event?.startDate, 'a data de início do evento');
  const endDate = date(event?.endDate, 'a data de término do evento');
  if (endDate < startDate) fail('A data final do evento deve ser igual ou posterior à data inicial.');
  const activityId = text(event?.activityId, 30, 'a identificação fiscal do evento', {optional:true});
  if (activityId && event?.address) fail('Informe o identificador fiscal do evento ou o endereço, conforme o cadastro municipal.');
  return {
    description:text(event?.description, 255, 'o nome ou descrição do evento', {latin:true}),
    startDate,
    endDate,
    ...(activityId ? {activityId} : {address:domesticAddress(event?.address)}),
  };
}

function regimeData(regime) {
  const opSimpNac = code(regime?.opSimpNac, /^[123]$/, 'a opção do Simples Nacional');
  const regEspTrib = code(regime?.regEspTrib, /^[0-69]$/, 'o regime especial de tributação');
  if (opSimpNac !== '3' && present(regime?.regApTribSN)) {
    fail('Informe a apuração do Simples Nacional apenas se o prestador for ME/EPP optante.');
  }
  const regApTribSN = opSimpNac === '3'
    ? code(regime?.regApTribSN, /^[123]$/, 'a apuração do Simples Nacional') : '';
  if (regApTribSN === '1' && regEspTrib !== '0') {
    fail('A apuração integral pelo Simples Nacional exige regime especial de tributação “Nenhum”.');
  }
  if (opSimpNac === '2' && regEspTrib !== '0') fail('Selecione regime especial “Nenhum” para MEI.');
  return {opSimpNac, regEspTrib, regApTribSN};
}

function issData(iss, regime) {
  const tribISSQN = code(iss?.tribISSQN, /^[124]$/, 'a tributação do ISSQN');
  const tpRetISSQN = code(iss?.tpRetISSQN, /^[12]$/, 'a retenção do ISSQN');
  const pAliq = present(iss?.pAliq) ? decimal(iss.pAliq, 1, 'a alíquota do ISSQN', 5) : '';
  if (tribISSQN !== '1' && (tpRetISSQN !== '1' || pAliq)) {
    fail('Confira a retenção e a alíquota do ISSQN. Elas se aplicam à operação tributável deste fluxo.');
  }
  if (tribISSQN !== '1' && regime.regEspTrib !== '0') {
    fail('Selecione regime especial “Nenhum” para imunidade ou não incidência do ISSQN.');
  }
  if ((regime.opSimpNac === '2' || regime.regEspTrib !== '0') && (tpRetISSQN !== '1' || pAliq)) {
    fail('Deixe a alíquota do ISSQN em branco e selecione “Sem retenção” para MEI ou regime especial.');
  }
  if (tribISSQN !== '2' && present(iss?.tpImunidade)) {
    fail('Informe o tipo de imunidade apenas para operação imune ao ISSQN.');
  }
  const tpImunidade = tribISSQN === '2'
    ? code(iss?.tpImunidade, /^[1-5]$/, 'o tipo de imunidade do ISSQN') : '';
  if (tribISSQN === '1' && regime.regApTribSN === '1') {
    if (tpRetISSQN === '2' && (!pAliq || Number(pAliq) < 1.8)) {
      fail('Informe uma alíquota de ISSQN de pelo menos 1,80% para a retenção com apuração pelo Simples Nacional.');
    }
    if (tpRetISSQN === '1' && pAliq) {
      fail('Deixe a alíquota do ISSQN em branco ao apurar pelo Simples Nacional sem retenção.');
    }
  }
  return {tribISSQN, tpRetISSQN, tpImunidade, pAliq};
}

function totalsData(totals, regime) {
  const mode = totals?.mode;
  if (mode === 'mei' && regime.opSimpNac === '2') return {mode};
  if (mode === 'simples' && regime.opSimpNac === '3') {
    return {mode, percent:decimal(totals.percent, 2, 'o percentual aproximado de tributos do Simples Nacional')};
  }
  if (mode !== 'percent' && mode !== 'amount') fail('Selecione a forma de informar os tributos aproximados.');
  const digits = mode === 'percent' ? 3 : 15;
  const limit = mode === 'percent' ? 100 : undefined;
  return {
    mode,
    federal:decimal(totals.federal, digits, 'o total aproximado de tributos federais', limit),
    state:decimal(totals.state, digits, 'o total aproximado de tributos estaduais', limit),
    municipal:decimal(totals.municipal, digits, 'o total aproximado de tributos municipais', limit),
  };
}

const federalFields = [
  ['vRetCP', 'a contribuição previdenciária retida'],
  ['vRetIRRF', 'o IRRF retido'],
  ['vRetCSLL', 'a CSLL retida'],
];

function federalData(withholdings) {
  return federalFields.flatMap(([name, label]) => present(withholdings?.[name])
    ? [[name, decimal(withholdings[name], 15, label)]] : []);
}

function ibsCbsData(group, competence, hasCustomerAddress) {
  if (!group) return null;
  if (competence < '2026-01-01') fail('Informe IBS/CBS apenas para competência a partir de 2026.');
  const cIndOp = code(group.cIndOp, /^\d{6}$/, 'o indicador da operação para IBS/CBS');
  const cst = code(group.cst, /^\d{3}$/, 'o CST de IBS/CBS');
  const cClassTrib = code(group.cClassTrib, /^\d{6}$/, 'a classificação tributária de IBS/CBS');
  if (!cClassTrib.startsWith(cst)) fail('Confira a classificação tributária de IBS/CBS e o CST correspondente.');
  if (!hasCustomerAddress && /^(?:03010[23]|05010[23]|10010[12]|100201|10030[12]|100401|10050[12]|100601)$/.test(cIndOp)) {
    fail('Informe o endereço do tomador para o indicador de operação de IBS/CBS escolhido.');
  }
  return {
    cIndOp, cst, cClassTrib,
    indFinal:present(group.indFinal) ? code(group.indFinal, /^[01]$/, 'a indicação de consumo pessoal') : '',
  };
}

export function prepareDps(draft, fiscal, options) {
  if (!draft || !fiscal) fail('Preencha os dados fiscais do rascunho.');
  const issuerTaxId = taxId(options?.issuerTaxId, 'o CNPJ do emitente', true);
  const issuerMunicipalityCode = code(options?.issuerMunicipalityCode, /^[1-9]\d{6}$/, 'o código IBGE do município emissor');
  const issuerMunicipalRegistration = text(options?.issuerMunicipalRegistration, 15, 'a inscrição municipal do emitente', {optional:true});
  const series = code(options?.series, /^\d{1,5}$/, 'a série da DPS').padStart(5, '0');
  if (+series < 1 || +series > 49_999) fail('Informe uma série de aplicativo próprio entre 00001 e 49999.');
  const environment = options?.environment === 'production' ? '1' : options?.environment === 'homologation' ? '2' : options?.environment;
  const tpAmb = code(environment, /^[12]$/, 'o ambiente da NFS-e');
  const serviceMunicipalityCode = code(fiscal.serviceMunicipalityCode, /^[1-9]\d{6}$/, 'o código IBGE do local da prestação');
  const taxCode = code(typeof draft.taxCode === 'string' ? draft.taxCode.replace(/\./g, '') : draft.taxCode,
    /^12\d{4}$/, 'o código de tributação nacional de eventos do item 12');
  const municipalTaxCode = present(draft.municipalTaxCode)
    ? code(draft.municipalTaxCode, /^\d{3}$/, 'o código de tributação municipal com três dígitos') : '';
  const nbs = code(typeof draft.nbs === 'string' ? draft.nbs.replace(/\./g, '') : draft.nbs, /^\d{9}$/, 'o NBS');
  const customerTaxId = taxId(draft.customerTaxId, 'o CPF ou CNPJ do tomador');
  const customerName = text(draft.customerName, 300, 'o nome ou razão social do tomador');
  const customerAddress = fiscal.customerAddress ? domesticAddress(fiscal.customerAddress, {person:true}) : null;
  const competence = date(draft.competence, 'a data de competência');
  const description = text(draft.description, 2000, 'a descrição do serviço', {multiline:true});
  if (!Number.isSafeInteger(draft.amountCents) || draft.amountCents < 1 || draft.amountCents > maximumAmountCents) {
    fail('Informe um valor de serviço válido, maior que zero.');
  }
  const amount = Math.trunc(draft.amountCents / 100) + '.' + String(draft.amountCents % 100).padStart(2, '0');
  const regime = regimeData(fiscal.taxRegime);
  const iss = issData(fiscal.iss, regime);
  if (iss.tpRetISSQN === '2' && !customerAddress) {
    fail('Informe o endereço do tomador para retenção do ISSQN pelo tomador.');
  }
  return {
    issuerTaxId, issuerMunicipalityCode, issuerMunicipalRegistration, series, tpAmb,
    serviceMunicipalityCode, taxCode, municipalTaxCode, nbs, customerTaxId, customerName, customerAddress,
    competence, description, amount, regime,
    event:eventData(fiscal.event),
    iss,
    totals:totalsData(fiscal.totals, regime),
    federal:federalData(fiscal.federalWithholdings),
    ibsCbs:ibsCbsData(fiscal.ibsCbs, competence, Boolean(customerAddress)),
  };
}

const xmlEntities = {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;'};
const escapeXml = value => String(value).replace(/[&<>"']/g, char => xmlEntities[char]);
const tag = (name, content) => '<' + name + '>' + content + '</' + name + '>';
const item = (name, value) => present(value) ? tag(name, escapeXml(value)) : '';

function emissionTime(issuedAt) {
  if (!(issuedAt instanceof Date) && typeof issuedAt !== 'string') fail('Informe a data e hora de emissão.');
  const d = new Date(issuedAt);
  if (!Number.isFinite(+d)) fail('Confira a data e hora de emissão.');
  const p = Object.fromEntries(emissionClock.formatToParts(d).map(({type, value}) => [type, value]));
  const day = date(p.year + '-' + p.month + '-' + p.day, 'a data de emissão');
  return day + 'T' + p.hour + ':' + p.minute + ':' + p.second +
    p.timeZoneName.replace(/^GMT/, '');
}

function addressXml(address) {
  const loc = item('CEP', address.postalCode);
  const region = address.municipalityCode ? tag('endNac', item('cMun', address.municipalityCode) + loc) : loc;
  return tag('end', region + item('xLgr', address.street) + item('nro', address.number) +
    item('xCpl', address.complement) + item('xBairro', address.district));
}

function totalsXml(totals) {
  const {mode, federal, state, municipal, percent} = totals;
  if (mode === 'mei') return tag('totTrib', item('indTotTrib', '0'));
  if (mode === 'simples') return tag('totTrib', item('pTotTribSN', percent));
  const prefix = mode === 'amount' ? 'vTotTrib' : 'pTotTrib';
  const details = item(prefix + 'Fed', federal) + item(prefix + 'Est', state) + item(prefix + 'Mun', municipal);
  return tag('totTrib', tag(prefix, details));
}

function ibsCbsXml(data) {
  if (!data) return '';
  const classification = tag('gIBSCBS', item('CST', data.cst) + item('cClassTrib', data.cClassTrib));
  return tag('IBSCBS', item('finNFSe', '0') + item('indFinal', data.indFinal) + item('cIndOp', data.cIndOp) +
    item('indDest', '0') + tag('valores', tag('trib', classification)));
}

export function buildDps(prepared, {number, issuedAt} = {}) {
  const nDps = code(number, /^[1-9]\d{0,14}$/, 'o número da DPS');
  const dhEmi = emissionTime(issuedAt);
  if (prepared.competence > dhEmi.slice(0, 10)) {
    fail('A competência da nota deve ser igual ou anterior à data de emissão.');
  }
  const dpsId = 'DPS' + prepared.issuerMunicipalityCode + '2' + prepared.issuerTaxId +
    prepared.series + nDps.padStart(15, '0');
  const {opSimpNac, regApTribSN, regEspTrib} = prepared.regime;
  const prestador = tag('prest', item('CNPJ', prepared.issuerTaxId) + item('IM', prepared.issuerMunicipalRegistration) +
    tag('regTrib', item('opSimpNac', opSimpNac) + item('regApTribSN', regApTribSN) + item('regEspTrib', regEspTrib)));
  const tomador = tag('toma', item(prepared.customerTaxId.length === 11 ? 'CPF' : 'CNPJ', prepared.customerTaxId) +
    item('xNome', prepared.customerName) + (prepared.customerAddress ? addressXml(prepared.customerAddress) : ''));
  const event = prepared.event;
  const eventXml = tag('atvEvento', item('xNome', event.description) + item('dtIni', event.startDate) +
    item('dtFim', event.endDate) + (event.activityId ? item('idAtvEvt', event.activityId) : addressXml(event.address)));
  const serviceCode = tag('cServ', item('cTribNac', prepared.taxCode) + item('cTribMun', prepared.municipalTaxCode) +
    item('xDescServ', prepared.description) + item('cNBS', prepared.nbs));
  const service = tag('serv', tag('locPrest', item('cLocPrestacao', prepared.serviceMunicipalityCode)) +
    serviceCode + eventXml);
  const {tribISSQN, tpImunidade, tpRetISSQN, pAliq} = prepared.iss;
  const municipal = tag('tribMun', item('tribISSQN', tribISSQN) + item('tpImunidade', tpImunidade) +
    item('tpRetISSQN', tpRetISSQN) + item('pAliq', pAliq));
  const federal = prepared.federal.length
    ? tag('tribFed', prepared.federal.map(([name, value]) => item(name, value)).join('')) : '';
  const values = tag('valores', tag('vServPrest', item('vServ', prepared.amount)) +
    tag('trib', municipal + federal + totalsXml(prepared.totals)));
  const data = item('tpAmb', prepared.tpAmb) + item('dhEmi', dhEmi) + item('verAplic', 'CRMApito1.0') +
    item('serie', prepared.series) + item('nDPS', nDps) + item('dCompet', prepared.competence) +
    item('tpEmit', '1') + item('cLocEmi', prepared.issuerMunicipalityCode) + prestador + tomador +
    service + values + ibsCbsXml(prepared.ibsCbs);
  const xml = '<?xml version="1.0" encoding="UTF-8"?>' + '<DPS xmlns="' + namespace + '" versao="' + version +
    '"><infDPS Id="' + dpsId + '">' + data + '</infDPS></DPS>';
  return {dpsId, xml};
}
