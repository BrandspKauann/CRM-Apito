import assert from 'node:assert/strict';
import test from 'node:test';
import {buildDps, NfseDpsError, prepareDps} from '../nfse-dps.mjs';

const draft = {
  customerTaxId: '529.982.247-25',
  customerName: "Cliente <A> & 'B'",
  competence: '2026-12-07',
  description: 'Produção de evento\nConforme proposta',
  amountCents: 123456,
  taxCode: '12.13.01',
  nbs: '1.2502.20.00',
  municipalTaxCode: '001',
};
const fiscal = {
  serviceMunicipalityCode: '3509502',
  event: {
    description: 'Evento de teste',
    startDate: '2026-12-05',
    endDate: '2026-12-05',
    address: {postalCode:'13015-100', street:'Rua de Teste', number:'10', district:'Centro'},
  },
  taxRegime: {opSimpNac:'1', regEspTrib:'0'},
  iss: {tribISSQN:'1', tpRetISSQN:'2', pAliq:'2,5'},
  totals: {mode:'percent', federal:'12,5', state:0, municipal:'2,50'},
  federalWithholdings: {vRetIRRF:'5,25'},
  ibsCbs: {cIndOp:'100101', cst:'000', cClassTrib:'000001', indFinal:'0'},
  customerAddress: {municipalityCode:'3550308', postalCode:'01001-000', street:'Praça da Sé', number:'S/N', district:'Sé'},
};
const options = {
  issuerTaxId:'12.345.678/0001-95',
  issuerMunicipalityCode:'3550308',
  issuerMunicipalRegistration:'000001',
  series:'37',
  environment:'homologation',
};
const emission = {number:'42', issuedAt:new Date('2026-12-07T17:25:05Z')};

test('gera XML 1.01 com identificador reproduzível, dados fiscais e valores exatos', () => {
  const prepared = prepareDps(draft, fiscal, options);
  const {dpsId, xml} = buildDps(prepared, emission);
  assert.equal(dpsId, 'DPS355030821234567800019500037000000000000042');
  assert.equal(dpsId.length, 45);
  assert.match(xml, /<DPS xmlns="http:\/\/www.sped.fazenda.gov.br\/nfse" versao="1.01">/);
  assert.ok(xml.includes('<infDPS Id="' + dpsId + '"><tpAmb>2</tpAmb><dhEmi>2026-12-07T14:25:05-03:00</dhEmi>'));
  assert.ok(xml.includes('<toma><CPF>52998224725</CPF><xNome>Cliente &lt;A&gt; &amp; &apos;B&apos;</xNome>'));
  assert.ok(xml.includes('<cLocPrestacao>3509502</cLocPrestacao>'));
  assert.ok(xml.includes('<cTribNac>121301</cTribNac><cTribMun>001</cTribMun>'));
  assert.ok(xml.includes('<cNBS>125022000</cNBS>'));
  assert.ok(xml.includes('<vServ>1234.56</vServ>'));
  assert.ok(xml.includes('<pAliq>2.50</pAliq>'));
  assert.ok(xml.includes('<vRetIRRF>5.25</vRetIRRF>'));
  assert.ok(xml.includes('<pTotTribFed>12.50</pTotTribFed><pTotTribEst>0.00</pTotTribEst><pTotTribMun>2.50</pTotTribMun>'));
  assert.ok(xml.includes('<IBSCBS><finNFSe>0</finNFSe><indFinal>0</indFinal><cIndOp>100101</cIndOp><indDest>0</indDest>'));
  assert.ok(xml.includes('<gIBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib></gIBSCBS>'));
});

test('inclui identificação municipal do evento e omite grupos opcionais vazios', () => {
  const {address, ...event} = fiscal.event;
  const settings = {
    ...fiscal, event:{...event, activityId:'EVT-42'},
    ibsCbs:undefined, federalWithholdings:undefined, customerAddress:undefined,
    taxRegime:{opSimpNac:'2', regEspTrib:'0'}, totals:{mode:'mei'},
    iss:{tribISSQN:'1', tpRetISSQN:'1'},
  };
  const {xml} = buildDps(prepareDps(draft, settings, options), emission);
  assert.ok(xml.includes('<idAtvEvt>EVT-42</idAtvEvt></atvEvento>'));
  assert.ok(xml.includes('<totTrib><indTotTrib>0</indTotTrib></totTrib>'));
  for (const unexpected of ['<end>', '<IBSCBS>', '<tribFed>', '<regApTribSN>']) {
    assert.ok(!xml.includes(unexpected));
  }
});

test('recusa dados incompatíveis com o leiaute e competência posterior à emissão local', () => {
  const invalid = [
    [{customerTaxId:'12.A45.678/0001-95'}, {}, {}, /CNPJ numérico/],
    [{competence:'2026-02-31'}, {}, {}, /competência válida/],
    [{}, {}, {series:'50000'}, /série de aplicativo próprio/],
    [{}, {customerAddress:undefined}, {}, /endereço do tomador/],
    [{}, {customerAddress:undefined, iss:{tribISSQN:'1', tpRetISSQN:'1'}}, {}, /indicador de operação/],
    [{}, {iss:{...fiscal.iss, pAliq:'5,01'}}, {}, /alíquota do ISSQN e o limite/],
    [{}, {taxRegime:{opSimpNac:'2', regEspTrib:'0'}}, {}, /Sem retenção/],
    [{}, {ibsCbs:{...fiscal.ibsCbs, cClassTrib:'001001'}}, {}, /classificação tributária/],
    [{}, {event:{...fiscal.event, endDate:'2026-12-04'}}, {}, /data final do evento/],
  ];
  for (const [draftChanges, fiscalChanges, optionChanges, reason] of invalid) {
    assert.throws(() => prepareDps({...draft, ...draftChanges}, {...fiscal, ...fiscalChanges}, {...options, ...optionChanges}),
      {constructor:NfseDpsError, status:422, message:reason});
  }
  const prepared = prepareDps(draft, fiscal, options);
  assert.throws(() => buildDps(prepared, {...emission, issuedAt:'2026-12-07T02:59:59Z'}), /competência da nota/);
});
