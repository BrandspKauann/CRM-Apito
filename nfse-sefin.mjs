import { createPrivateKey, X509Certificate } from 'node:crypto'
import { request as httpsRequest } from 'node:https'
import { createSecureContext } from 'node:tls'
import { gunzipSync, gzipSync } from 'node:zlib'
import { DOMParser } from '@xmldom/xmldom'
import forge from 'node-forge'
import { SignedXml } from 'xml-crypto'

const namespace = 'http://www.sped.fazenda.gov.br/nfse'
const signatureNamespace = 'http://www.w3.org/2000/09/xmldsig#'
const xmlNamespace = 'http://www.w3.org/2000/xmlns/'
const c14n = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'
const rsaSha1 = signatureNamespace + 'rsa-sha1'
const sha1 = signatureNamespace + 'sha1'
const enveloped = signatureNamespace + 'enveloped-signature'
const endpoints = new Map([
  ['homologacao', { type: '2', base: 'https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional' }],
  ['producao', { type: '1', base: 'https://sefin.nfse.gov.br/SefinNacional' }],
])
const maxXmlBytes = 1024 * 1024
const maxResponseBytes = 2 * maxXmlBytes
const dpsIdPattern = /^DPS[0-9]{42}$/
const accessKeyPattern = /^[0-9]{50}$/
const issuerTaxId = '12401276000160'
const rejectionMessages = new Map([
  ['E0004', 'O identificador da declaração não corresponde aos dados fiscais.'],
  ['E0008', 'A data e a hora de emissão da declaração não passaram na validação.'],
  ['E0010', 'A série da declaração não é válida para o canal de emissão.'],
])
const duplicateCode = 'E0014'
const pendingMessage = 'Ainda não foi possível confirmar a emissão na Sefin Nacional. Consulte a situação antes de reenviar.'

function decodeBase64(value, maxBytes) {
  if (typeof value !== 'string' || !value.length || value.length > Math.ceil(maxBytes / 3) * 4) {
    throw new Error('Dados codificados fora do limite permitido.')
  }
  const bytes = Buffer.from(value, 'base64')
  if (bytes.length > maxBytes || bytes.toString('base64') !== value) {
    throw new Error('Dados codificados inválidos.')
  }
  return bytes
}

function clientTlsOptions(pfx, password, privateKey, leaf, certificates) {
  const native = { pfx, passphrase: password }
  try {
    createSecureContext({ ...native, minVersion: 'TLSv1.2' })
    return native
  } catch {
    // Alguns arquivos ICP-Brasil usam RC2 para proteger os certificados no PKCS#12.
    // O OpenSSL 3 pode recusar esse arquivo, embora o TLS moderno funcione com a chave e a cadeia extraídas.
    const chain = [leaf]
    const remaining = new Set(certificates.filter(certificate => certificate.fingerprint256 !== leaf.fingerprint256))
    let current = leaf
    while (remaining.size) {
      const issuer = [...remaining].find(certificate => certificate.ca &&
        current.checkIssued(certificate) && current.verify(certificate.publicKey))
      if (!issuer || (issuer.checkIssued(issuer) && issuer.verify(issuer.publicKey))) break
      chain.push(issuer)
      remaining.delete(issuer)
      current = issuer
    }
    const extracted = {
      key: privateKey.export({ format: 'pem', type: 'pkcs8' }),
      cert: chain.map(certificate => certificate.toString()).join(''),
    }
    createSecureContext({ ...extracted, minVersion: 'TLSv1.2' })
    return extracted
  }
}

function readCertificate(pfx, password) {
  const archive = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString('binary')), true, password)
  const bagsFor = bagType => archive.getBags({ bagType })[bagType] || []
  const privateKeys = [...bagsFor(forge.pki.oids.pkcs8ShroudedKeyBag), ...bagsFor(forge.pki.oids.keyBag)]
  const certificates = bagsFor(forge.pki.oids.certBag).filter(bag => bag.cert)
    .map(({ cert }) => new X509Certificate(forge.pki.certificateToPem(cert)))
  const now = Date.now()
  for (const { key } of privateKeys) {
    if (!key) continue
    const privateKey = createPrivateKey(forge.pki.privateKeyToPem(key))
    if (privateKey.asymmetricKeyType !== 'rsa' || privateKey.asymmetricKeyDetails.modulusLength < 2048) continue
    const leaf = certificates.find(certificate => !certificate.ca && certificate.checkPrivateKey(privateKey) &&
      Date.parse(certificate.validFrom) <= now && Date.parse(certificate.validTo) > now)
    if (leaf) {
      return {
        privateKey,
        certificatePem: leaf.toString(),
        tls: clientTlsOptions(pfx, password, privateKey, leaf, certificates),
      }
    }
  }
  throw new Error('Certificado A1 válido com chave RSA não encontrado.')
}

export function readSefinConfig(env = process.env) {
  const environment = env.CRM_NFSE_ENV
  const transport = env.CRM_NFSE_TRANSPORT ?? 'a1'
  const issuerMunicipalityCode = env.CRM_NFSE_ISSUER_MUNICIPALITY
  const issuerMunicipalRegistration = env.CRM_NFSE_ISSUER_MUNICIPAL_REGISTRATION?.trim() || undefined
  const series = env.CRM_NFSE_DPS_SERIES
  const startNumber = env.CRM_NFSE_DPS_START_NUMBER
  if (!endpoints.has(environment) || !/^[1-9][0-9]{6}$/.test(issuerMunicipalityCode || '') ||
      (issuerMunicipalRegistration?.length > 15) ||
      !/^[1-9][0-9]{0,4}$/.test(series || '') || Number(series) > 49999 ||
      !/^[1-9][0-9]{0,14}$/.test(startNumber || '')) {
    return null
  }
  const config = { environment, transport, issuerTaxId, issuerMunicipalityCode, issuerMunicipalRegistration, series, startNumber }
  if (transport === 'windows') {
    const workerToken = env.CRM_NFSE_WORKER_TOKEN
    return /^[A-Za-z0-9_.~-]{32,256}$/.test(workerToken || '') ? { ...config, workerToken } : null
  }
  if (transport !== 'a1' || typeof env.CRM_NFSE_CERT_PASSWORD !== 'string') return null
  try {
    const pfx = decodeBase64(env.CRM_NFSE_CERT_PFX_BASE64, 64 * 1024)
    const password = env.CRM_NFSE_CERT_PASSWORD
    return { ...config, ...readCertificate(pfx, password) }
  } catch {
    return null
  }
}

function readXml(xml) {
  if (typeof xml !== 'string' || Buffer.byteLength(xml, 'utf8') > maxXmlBytes ||
      /<!DOCTYPE|<!ENTITY|\0/i.test(xml)) {
    throw new Error('XML fiscal inválido.')
  }
  try {
    return new DOMParser({
      onError() { throw new Error('XML fiscal inválido.') },
    }).parseFromString(xml, 'application/xml').documentElement
  } catch {
    throw new Error('XML fiscal inválido.')
  }
}

function elementChildren(parent) {
  return Array.from(parent?.childNodes || []).filter(node => node.nodeType === 1)
}

function child(parent, localName, namespaceURI = namespace) {
  const children = elementChildren(parent).filter(node => node.localName === localName && node.namespaceURI === namespaceURI)
  return children.length === 1 ? children[0] : null
}

function readDps(root, dpsId) {
  const info = child(root, 'infDPS')
  if (root?.localName !== 'DPS' || root.namespaceURI !== namespace || !info ||
      !dpsIdPattern.test(dpsId || '') || info.getAttribute('Id') !== dpsId ||
      root.getElementsByTagNameNS(namespace, 'infDPS').length !== 1) {
    throw new Error('XML da declaração fiscal inválido.')
  }
  return info
}

function comparableXml(node) {
  const attributes = Array.from(node.attributes)
    .filter(attribute => attribute.namespaceURI !== xmlNamespace)
    .map(attribute => [attribute.namespaceURI || '', attribute.localName, attribute.value])
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))
  const elements = elementChildren(node)
  const content = elements.length ? elements.map(comparableXml) : node.textContent
  return [node.namespaceURI, node.localName, attributes, content]
}

function checkSameDps(info, dpsId, unsignedXml) {
  if (unsignedXml === undefined) return
  const expected = readDps(readXml(unsignedXml), dpsId)
  if (JSON.stringify(comparableXml(info)) !== JSON.stringify(comparableXml(expected))) {
    throw new Error('Os dados da declaração fiscal retornada não correspondem ao documento enviado.')
  }
}

export function signDps(config, { dpsId, xml }) {
  if (config?.transport !== 'a1' || !config.privateKey || !config.certificatePem) {
    throw new Error('Certificado A1 da Sefin Nacional indisponível.')
  }
  const root = readXml(xml)
  readDps(root, dpsId)
  if (elementChildren(root).length !== 1 || root.getElementsByTagNameNS(signatureNamespace, 'Signature').length) {
    throw new Error('A declaração fiscal contém elementos inesperados.')
  }
  // XMLDSig do padrão nacional: C14N 1.0, RSA-SHA1 e digest SHA1.
  try {
    const signer = new SignedXml({
      privateKey: config.privateKey,
      publicCert: config.certificatePem,
      canonicalizationAlgorithm: c14n,
      signatureAlgorithm: rsaSha1,
    })
    const dpsPath = "/*[local-name(.) = 'DPS' and namespace-uri(.) = '" + namespace + "']"
    signer.addReference({
      xpath: dpsPath + "/*[local-name(.) = 'infDPS' and namespace-uri(.) = '" + namespace + "']",
      transforms: [enveloped, c14n],
      digestAlgorithm: sha1,
    })
    signer.computeSignature(xml, { location: { reference: dpsPath, action: 'append' } })
    return signer.getSignedXml()
  } catch {
    throw new Error('Não foi possível assinar a declaração fiscal com o certificado A1.')
  }
}

function dsChild(parent, localName) {
  return child(parent, localName, signatureNamespace)
}

export function validateSignedDps(signedXml, { dpsId, unsignedXml }) {
  try {
    const root = readXml(signedXml)
    const info = readDps(root, dpsId)
    checkSameDps(info, dpsId, unsignedXml)
    const signature = dsChild(root, 'Signature')
    const signedInfo = dsChild(signature, 'SignedInfo')
    const reference = dsChild(signedInfo, 'Reference')
    const transforms = elementChildren(dsChild(reference, 'Transforms'))
    const certValue = dsChild(dsChild(dsChild(signature, 'KeyInfo'), 'X509Data'), 'X509Certificate')
    if (elementChildren(root).length !== 2 ||
        root.getElementsByTagNameNS(signatureNamespace, 'Signature').length !== 1 ||
        root.getElementsByTagNameNS(signatureNamespace, 'Reference').length !== 1 ||
        reference?.getAttribute('URI') !== '#' + dpsId ||
        dsChild(signedInfo, 'CanonicalizationMethod')?.getAttribute('Algorithm') !== c14n ||
        dsChild(signedInfo, 'SignatureMethod')?.getAttribute('Algorithm') !== rsaSha1 ||
        dsChild(reference, 'DigestMethod')?.getAttribute('Algorithm') !== sha1 ||
        transforms.length !== 2 || transforms[0]?.getAttribute('Algorithm') !== enveloped ||
        transforms[1]?.getAttribute('Algorithm') !== c14n ||
        transforms.some(transform => transform.localName !== 'Transform' || transform.namespaceURI !== signatureNamespace) ||
        root.getElementsByTagNameNS(signatureNamespace, 'X509Certificate').length !== 1 || !certValue) {
      throw new Error('Estrutura inesperada.')
    }
    const certificate = new X509Certificate(decodeBase64(certValue.textContent.replace(/\s/g, ''), 64 * 1024))
    const now = Date.now()
    if (certificate.ca || certificate.publicKey.asymmetricKeyType !== 'rsa' ||
        certificate.publicKey.asymmetricKeyDetails.modulusLength < 2048 ||
        Date.parse(certificate.validFrom) > now || Date.parse(certificate.validTo) <= now) {
      throw new Error('Certificado inválido.')
    }
    const verifier = new SignedXml({ publicCert: certificate.toString(), getCertFromKeyInfo: () => null })
    verifier.loadSignature(signature)
    if (!verifier.checkSignature(signedXml) || verifier.getSignedReferences().length !== 1) {
      throw new Error('Assinatura inválida.')
    }
    return signedXml
  } catch {
    throw new Error('A assinatura da declaração fiscal não pôde ser validada.')
  }
}

export function validateAuthorizedXml(xml, { dpsId, accessKey, environment, number, unsignedXml }) {
  const root = readXml(xml)
  const info = child(root, 'infNFSe')
  const nfseNumber = child(info, 'nNFSe')?.textContent.trim()
  const dps = readDps(child(info, 'DPS'), dpsId)
  const environmentCode = endpoints.get(environment)?.type
  if (root?.localName !== 'NFSe' || root.namespaceURI !== namespace ||
      !accessKeyPattern.test(accessKey || '') || info?.getAttribute('Id') !== 'NFS' + accessKey ||
      !/^[1-9][0-9]{0,12}$/.test(nfseNumber || '') || child(info, 'cStat')?.textContent.trim() !== '100' ||
      (number !== undefined && String(number) !== nfseNumber) ||
      !environmentCode || child(dps, 'tpAmb')?.textContent.trim() !== environmentCode ||
      root.getElementsByTagNameNS(namespace, 'infNFSe').length !== 1 ||
      root.getElementsByTagNameNS(namespace, 'infDPS').length !== 1) {
    throw new Error('O XML retornado pela Sefin Nacional não corresponde à emissão solicitada.')
  }
  checkSameDps(dps, dpsId, unsignedXml)
  return { xml, accessKey, number: nfseNumber }
}

function requestSefin(config, method, path, body) {
  const url = new URL(endpoints.get(config.environment).base + path)
  const data = body ? JSON.stringify(body) : undefined
  return new Promise((resolve, reject) => {
    const request = httpsRequest(url, {
      method,
      ...config.tls,
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      agent: false,
      signal: AbortSignal.timeout(12_000),
      headers: {
        accept: 'application/json',
        ...(data && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }),
      },
    }, response => {
      const chunks = []
      let bytes = 0
      response.on('data', chunk => {
        bytes += chunk.length
        if (bytes > maxResponseBytes) {
          response.destroy(new Error('Resposta fiscal acima do limite permitido.'))
          return
        }
        chunks.push(chunk)
      })
      response.on('error', reject)
      response.on('end', () => {
        let body
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          body = null
        }
        resolve({ statusCode: response.statusCode, body })
      })
    })
    request.on('error', reject)
    request.end(data)
  })
}

function matchesEnvironment(body, environment) {
  const type = endpoints.get(environment)?.type
  return !!type && String(body?.tipoAmbiente) === type
}

function responseErrors(body) {
  if (Array.isArray(body?.erros)) return body.erros
  if (body?.erro && typeof body.erro === 'object') return [body.erro]
  return []
}

function decodeIssued(body, options) {
  const accessKey = body?.chaveAcesso
  if (!matchesEnvironment(body, options.environment) ||
      (options.accessKey !== undefined && options.accessKey !== accessKey)) {
    throw new Error('Metadados fiscais inválidos.')
  }
  const gzip = decodeBase64(body.nfseXmlGZipB64, maxXmlBytes)
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(gunzipSync(gzip, { maxOutputLength: maxXmlBytes }))
  return validateAuthorizedXml(xml, { ...options, accessKey })
}

function pending(code) {
  return { status: 'pending', ...(code && { code }), message: pendingMessage }
}

function canUseA1(config) {
  return config?.transport === 'a1' && endpoints.has(config.environment) && !!config.tls
}

export async function requestIssue(config, { dpsId, signedXml, unsignedXml }, send = requestSefin) {
  if (!canUseA1(config)) throw new Error('Certificado A1 da Sefin Nacional indisponível.')
  validateSignedDps(signedXml, { dpsId, unsignedXml })
  try {
    const response = await send(config, 'POST', '/nfse', {
      dpsXmlGZipB64: gzipSync(Buffer.from(signedXml, 'utf8')).toString('base64'),
    })
    if (response.statusCode === 201) {
      if (response.body?.idDps !== dpsId) return pending()
      return { status: 'authorized', ...decodeIssued(response.body, { dpsId, environment: config.environment, unsignedXml }) }
    }
    const codes = responseErrors(response.body).map(error => error?.codigo)
    if (codes.includes(duplicateCode)) return pending(duplicateCode)
    if (response.statusCode === 400 && matchesEnvironment(response.body, config.environment) &&
        codes.length && codes.every(code => /^E[0-9]{4}$/.test(code || '') && !['E9999', 'E2404'].includes(code))) {
      const code = codes[0]
      const message = rejectionMessages.get(code) || 'A Sefin Nacional rejeitou a declaração. Revise os dados fiscais e consulte o código retornado.'
      return { status: 'rejected', code, message }
    }
    return pending()
  } catch {
    return pending()
  }
}

export async function reconcileDps(config, dpsId, { unsignedXml } = {}, send = requestSefin) {
  if (!canUseA1(config)) throw new Error('Certificado A1 da Sefin Nacional indisponível.')
  if (!dpsIdPattern.test(dpsId || '')) throw new Error('Identificação da declaração fiscal inválida.')
  try {
    const lookup = await send(config, 'GET', '/dps/' + dpsId)
    if (lookup.statusCode === 404) {
      const errors = responseErrors(lookup.body)
      const validEnvironment = matchesEnvironment(lookup.body, config.environment) || String(lookup.body?.tipoAmbiente) === '0'
      if (validEnvironment && errors.length === 1 &&
          errors[0]?.codigo === 'E2404') {
        return { status: 'not_found', message: 'A Sefin Nacional informou que ainda não existe nota vinculada a esta declaração.' }
      }
      return pending()
    }
    const accessKey = lookup.body?.chaveAcesso
    if (lookup.statusCode !== 200 || !matchesEnvironment(lookup.body, config.environment) ||
        lookup.body.idDps !== dpsId || !accessKeyPattern.test(accessKey || '')) return pending()
    const invoice = await send(config, 'GET', '/nfse/' + accessKey)
    if (invoice.statusCode !== 200) return pending()
    return { status: 'authorized', ...decodeIssued(invoice.body, { dpsId, accessKey, environment: config.environment, unsignedXml }) }
  } catch {
    return pending()
  }
}
