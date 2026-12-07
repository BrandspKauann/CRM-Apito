import assert from 'node:assert/strict'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'
import { before, test } from 'node:test'
import { gzipSync, gunzipSync } from 'node:zlib'
import forge from 'node-forge'
import {
  readSefinConfig,
  reconcileDps,
  requestIssue,
  signDps,
  validateAuthorizedXml,
  validateSignedDps,
} from '../nfse-sefin.mjs'

const namespace = 'http://www.sped.fazenda.gov.br/nfse'
const environment = 'homologacao'
const dpsId = 'DPS35503082' + '12401276000160' + '00100' + '000000000000001'
const accessKey = '1'.repeat(50)
const bodyDps = '<tpAmb>2</tpAmb><serie>100</serie><nDPS>1</nDPS>'
const dps = '<DPS xmlns="' + namespace + '" versao="1.01"><infDPS Id="' + dpsId + '">' + bodyDps + '</infDPS></DPS>'
const nfse = '<NFSe xmlns="' + namespace + '" versao="1.01"><infNFSe Id="NFS' + accessKey +
  '"><nNFSe>22</nNFSe><cStat>100</cStat>' + dps + '</infNFSe></NFSe>'
const env = {
  CRM_NFSE_ENV: environment,
  CRM_NFSE_ISSUER_MUNICIPALITY: '3550308',
  CRM_NFSE_DPS_SERIES: '100',
  CRM_NFSE_DPS_START_NUMBER: '1',
}
let config
let signedXml

before(() => {
  const { publicKey, privateKey } = forge.pki.rsa.generateKeyPair({ bits: 2048 })
  const certificate = forge.pki.createCertificate()
  certificate.publicKey = publicKey
  certificate.serialNumber = '01'
  certificate.validity.notBefore = new Date(Date.now() - 1000 * 60)
  certificate.validity.notAfter = new Date(Date.now() + 1000 * 60 * 60)
  certificate.setSubject([{ name: 'commonName', value: 'Teste NFS-e' }])
  certificate.setIssuer(certificate.subject.attributes)
  certificate.sign(privateKey, forge.md.sha256.create())
  const password = 'senha-sintetica'
  const pfx = forge.pkcs12.toPkcs12Asn1(privateKey, certificate, password)
  config = readSefinConfig({
    ...env,
    CRM_NFSE_CERT_PASSWORD: password,
    CRM_NFSE_CERT_PFX_BASE64: forge.util.encode64(forge.asn1.toDer(pfx).getBytes()),
  })
  assert.equal(config?.transport, 'a1')
  signedXml = signDps(config, { dpsId, xml: dps })
})

function invoiceBody(xml = nfse, extra = {}) {
  return {
    tipoAmbiente: 2,
    chaveAcesso: accessKey,
    nfseXmlGZipB64: gzipSync(xml).toString('base64'),
    ...extra,
  }
}

test('configuração exige ambiente, série, numeração e credenciais coerentes', () => {
  assert.equal(readSefinConfig(env), null)
  assert.equal(readSefinConfig({ ...env, CRM_NFSE_CERT_PASSWORD: 'pfx', CRM_NFSE_CERT_PFX_BASE64: 'YXNkc2Q=' }), null)
  const windowsEnv = { ...env, CRM_NFSE_TRANSPORT: 'windows', CRM_NFSE_WORKER_TOKEN: 'a'.repeat(32) }
  assert.equal(readSefinConfig(windowsEnv)?.transport, 'windows')
  assert.equal(readSefinConfig({ ...windowsEnv, CRM_NFSE_ENV: 'https://example.test' }), null)
  assert.equal(readSefinConfig({ ...windowsEnv, CRM_NFSE_DPS_SERIES: '50000' }), null)
  assert.equal(readSefinConfig({ ...windowsEnv, CRM_NFSE_DPS_START_NUMBER: '0' }), null)
})

test('assina XMLDSig do padrão nacional e rejeita alteração após assinatura', () => {
  assert.equal(validateSignedDps(signedXml, { dpsId, unsignedXml: dps }), signedXml)
  assert.throws(() => validateSignedDps(signedXml.replace('<nDPS>1', '<nDPS>2'), { dpsId }), /assinatura/)
  assert.throws(() => validateSignedDps(signedXml, { dpsId, unsignedXml: dps.replace('<nDPS>1', '<nDPS>2') }), /assinatura/)
  assert.throws(() => validateSignedDps(signedXml.replace('<SignatureValue>', '<SignatureValue>Y'), { dpsId }), /assinatura/)
  assert.throws(() => signDps(config, { dpsId, xml: '<!DOCTYPE a>' + dps }), /XML fiscal/)
})

test('valida identidade da declaração e da nota retornada', () => {
  const options = { dpsId, environment, accessKey, unsignedXml: dps }
  assert.deepEqual(validateAuthorizedXml(nfse, options), { xml: nfse, accessKey, number: '22' })
  assert.equal(validateAuthorizedXml(nfse.replace('><nDPS>', '>\n  <nDPS>'), options).number, '22')
  assert.throws(() => validateAuthorizedXml(nfse.replace('<nDPS>1', '<nDPS>2'), options), /não correspondem/)
  assert.throws(() => validateAuthorizedXml(nfse, { ...options, number: '23' }), /não corresponde/)
  assert.throws(() => validateAuthorizedXml(nfse, { ...options, environment: 'producao' }), /não corresponde/)
  assert.throws(() => validateAuthorizedXml(nfse, { ...options, accessKey: '2'.repeat(50) }), /não corresponde/)
})

test('emite uma DPS somente com POST e lê a NFS-e oficial', async () => {
  const result = await requestIssue(config, { dpsId, signedXml, unsignedXml: dps }, async (credentials, method, path, body) => {
    assert.equal(credentials, config)
    assert.equal(method, 'POST')
    assert.equal(path, '/nfse')
    assert.deepEqual(Object.keys(body), ['dpsXmlGZipB64'])
    assert.equal(gunzipSync(Buffer.from(body.dpsXmlGZipB64, 'base64')).toString(), signedXml)
    return { statusCode: 201, body: invoiceBody(nfse, { idDps: dpsId }) }
  })
  assert.deepEqual(result, { status: 'authorized', accessKey, number: '22', xml: nfse })
})

test('separa rejeição fiscal de resultado incerto, duplicidade e XML inválido', async () => {
  const send = (statusCode, body) => requestIssue(config, { dpsId, signedXml }, async () => ({ statusCode, body }))
  const invalid = await send(400, { tipoAmbiente: 2, erros: [{ codigo: 'E0004', descricao: 'DADO-PRIVADO' }] })
  assert.equal(invalid.status, 'rejected')
  assert.doesNotMatch(invalid.message, /DADO-PRIVADO/)
  assert.equal((await send(400, { tipoAmbiente: 2, erros: [{ codigo: 'E0014' }] })).status, 'pending')
  assert.equal((await send(400, { tipoAmbiente: 2, erro: { codigo: 'E9999' } })).status, 'pending')
  assert.equal((await send(503, null)).status, 'pending')
  assert.equal((await send(201, invoiceBody(nfse, { idDps: 'other' }))).status, 'pending')
  assert.equal((await send(201, invoiceBody(nfse, { idDps: dpsId, nfseXmlGZipB64: 'invalid' }))).status, 'pending')
  assert.equal((await send(201, invoiceBody('x'.repeat(1024 * 1024 + 1), { idDps: dpsId }))).status, 'pending')
  assert.equal((await requestIssue(config, { dpsId, signedXml }, async () => { throw new Error('timeout') })).status, 'pending')
})

test('reconcilia por ID da DPS e chave da NFS-e, sem reenviar', async () => {
  const calls = []
  const send = async (credentials, method, path) => {
    assert.equal(credentials, config)
    assert.equal(method, 'GET')
    calls.push(path)
    if (path.startsWith('/dps/')) return { statusCode: 200, body: { tipoAmbiente: 2, idDps: dpsId, chaveAcesso: accessKey } }
    return { statusCode: 200, body: invoiceBody() }
  }
  const result = await reconcileDps(config, dpsId, { unsignedXml: dps }, send)
  assert.deepEqual(calls, ['/dps/' + dpsId, '/nfse/' + accessKey])
  assert.equal(result.status, 'authorized')
  assert.equal(result.accessKey, accessKey)
  const response = body => reconcileDps(config, dpsId, {}, async () => ({ statusCode: 404, body }))
  assert.equal((await response(null)).status, 'pending')
  assert.equal((await response({ tipoAmbiente: 1, erro: { codigo: 'E2404' } })).status, 'pending')
  assert.equal((await response({ tipoAmbiente: 2, erro: { codigo: 'E2404' } })).status, 'not_found')
})

test('transporte nativo valida TLS e envia certificado cliente a um servidor HTTPS local', async t => {
  const { publicKey, privateKey } = forge.pki.rsa.generateKeyPair({ bits: 2048 })
  const certificate = forge.pki.createCertificate()
  certificate.publicKey = publicKey
  certificate.serialNumber = '02'
  certificate.validity.notBefore = new Date(Date.now() - 1000 * 60)
  certificate.validity.notAfter = new Date(Date.now() + 1000 * 60 * 60)
  certificate.setSubject([{ name: 'commonName', value: 'Teste HTTPS local' }])
  certificate.setIssuer(certificate.subject.attributes)
  certificate.setExtensions([
    { name: 'subjectAltName', altNames: [{ type: 7, ip: '127.0.0.1' }] },
    { name: 'extKeyUsage', serverAuth: true },
  ])
  certificate.sign(privateKey, forge.md.sha256.create())
  const localServerCert = forge.pki.certificateToPem(certificate)
  let peerAuthenticated = false
  const localServer = https.createServer({
    cert: localServerCert,
    key: forge.pki.privateKeyToPem(privateKey),
    ca: config.certificatePem,
    requestCert: true,
    rejectUnauthorized: true,
  }, async (request, response) => {
    peerAuthenticated = request.socket.authorized && !!request.socket.getPeerCertificate().fingerprint256
    for await (const _chunk of request) { /* Consumir o corpo da DPS sintética. */ }
    response.writeHead(201, { 'content-type': 'application/json' })
    response.end(JSON.stringify(invoiceBody(nfse, { idDps: dpsId })))
  })
  await new Promise(resolve => localServer.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => localServer.close(resolve)))
  const originalRequest = https.request
  const redirectToTestServer = t.mock.method(https, 'request', (url, options, callback) => {
    assert.equal(url.hostname, 'sefin.producaorestrita.nfse.gov.br')
    assert.equal(url.pathname, '/API/SefinNacional/nfse')
    assert.equal(options.rejectUnauthorized, true)
    assert.equal(options.minVersion, 'TLSv1.2')
    const localURL = new URL('https://127.0.0.1:' + localServer.address().port + url.pathname)
    return originalRequest(localURL, { ...options, ca: localServerCert }, callback)
  })
  syncBuiltinESMExports()
  try {
    const result = await requestIssue(config, { dpsId, signedXml, unsignedXml: dps })
    assert.equal(result.status, 'authorized')
    assert.equal(peerAuthenticated, true)
    assert.equal(redirectToTestServer.mock.callCount(), 1)
  } finally {
    redirectToTestServer.mock.restore()
    syncBuiltinESMExports()
  }
})
