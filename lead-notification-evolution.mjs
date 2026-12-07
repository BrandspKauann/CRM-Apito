const provider = 'https://evolution.apitodemestre.com.br';
const instance = 'central-suporte-apito';
const expectedGroupName = 'Central Suporte - Apito';
const groupAddress = /^[1-9]\d{6,29}(?:-[1-9]\d{6,29})?@g\.us$/;
const providerMessageId = /^[A-Za-z0-9_-]{1,128}$/;
const maximumMessageBytes = 4_096;
const maximumStatusBytes = 8_192;
const maximumGroupBytes = 2 * 1_048_576;
const maximumReceiptBytes = 64 * 1024;
const providerTimeout = 12_000;

async function readJson(response, limit) {
  const stream = response.body;
  if (!stream) return null;
  if (!response.ok || Number(response.headers.get('content-length')) > limit) {
    await stream.cancel();
    return null;
  }

  const reader = stream.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks, length).toString('utf8'));
}

export function createLeadNotificationTransport({instanceToken, groupId, fetchImpl = fetch}) {
  if (typeof instanceToken !== 'string' || !/^[\x21-\x7e]{1,256}$/.test(instanceToken) ||
    typeof groupId !== 'string' || !groupAddress.test(groupId)) {
    throw new TypeError('Configuração da sessão de avisos do Central inválida.');
  }

  function request(path, body) {
    return fetchImpl(provider + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined
        ? {apikey: instanceToken}
        : {apikey: instanceToken, 'Content-Type': 'application/json'},
      ...(body === undefined ? {} : {body: JSON.stringify(body)}),
      redirect: 'error',
      signal: AbortSignal.timeout(providerTimeout),
    });
  }

  async function check() {
    try {
      const status = await readJson(await request('/instance/connectionState/' + instance), maximumStatusBytes);
      if (status?.instance?.state !== 'open' ||
        (status.instance.instanceName && status.instance.instanceName !== instance)) return false;
      const groups = await readJson(
        await request('/group/fetchAllGroups/' + instance + '?getParticipants=false'), maximumGroupBytes
      );
      if (!Array.isArray(groups)) return false;
      const matchingGroups = groups.filter(group =>
        typeof group?.subject === 'string' && group.subject.normalize('NFC') === expectedGroupName
      );
      return matchingGroups.length === 1 && matchingGroups[0].id === groupId;
    } catch {
      return false;
    }
  }

  async function send(text) {
    if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > maximumMessageBytes) {
      return {state: 'rejected'};
    }
    if (!await check()) return {state: 'deferred'};

    try {
      const response = await request('/message/sendText/' + instance, {
        number: groupId,
        text,
        linkPreview: false,
      });
      // Authentication and route failures are definitive. Other failures can occur after dispatch.
      if ([401, 403, 404].includes(response.status)) {
        await response.body?.cancel();
        return {state: 'rejected'};
      }
      const receipt = await readJson(response, maximumReceiptBytes);
      const id = receipt?.key?.id;
      if (receipt?.key?.remoteJid === groupId && receipt.key.fromMe === true &&
        receipt.status !== 'ERROR' && typeof id === 'string' && providerMessageId.test(id)) {
        return {state: 'accepted', messageId: id};
      }
    } catch {
      // A network error after POST does not say whether Evolution dispatched the message.
    }
    return {state: 'unknown'};
  }

  return {check, send};
}
