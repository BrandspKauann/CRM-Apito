import { claimWhatsAppText, finishWhatsAppText } from '../../whatsapp-outbox.mjs';
import { maxWhatsAppDocumentBytes, whatsappDocumentDetails } from '../../whatsapp-documents.mjs';
import { createWhatsAppProfilePhotoWorker, downloadProfilePhoto } from '../whatsapp/profile-photos.mjs';

const direct = /^(?:[1-9]\d{6,14}@s\.whatsapp\.net|\d{7,30}@lid)$/;
const group = /^[1-9]\d{6,29}(?:-[1-9]\d{6,29})?@g\.us$/;
const supportRoute = 'group:central-support';
const supportName = 'Central Suporte - Apito';
const textPath = '/message/sendText/{instance}';
const mediaPath = '/message/sendMedia/{instance}';
const groupsPath = '/group/fetchAllGroups/{instance}?getParticipants=false';
const photoPath = '/chat/fetchProfilePictureUrl/{instance}';
const rejected = new Set([401,403,404,405,413,415,422]);

function httpStatus(value) {
  const code = Number(value?.status);
  return Number.isInteger(code) && code >= 100 && code < 600 ? code : null;
}

function receipt(response, destination) {
  const key = response?.key;
  const remote = key?.remoteJid;
  // The inbound reader prefers the phone JID when WhatsApp supplies a LID and its phone.
  const canonical = /^\d{7,30}@lid$/.test(remote) && /^[1-9]\d{6,14}@s\.whatsapp\.net$/.test(key.remoteJidAlt)
    ? key.remoteJidAlt : remote;
  return canonical === destination && key.fromMe === true &&
    typeof key.id === 'string' && /^[\w.-]{1,160}$/.test(key.id) ? key.id : null;
}

function documentPayload(job) {
  if (!Buffer.isBuffer(job.documentContent) || !job.documentContent.length ||
      job.documentContent.length > maxWhatsAppDocumentBytes) return null;
  const file = whatsappDocumentDetails({ name:job.documentName, mimeType:job.documentMimeType });
  if (!file || file.name !== job.documentName || file.mimeType !== job.documentMimeType) return null;
  return {
    mediatype:'document', mimetype:file.mimeType, fileName:file.name,
    media:job.documentContent.toString('base64'), ...(job.text ? {caption:job.text} : {})
  };
}

function singleFlight(operation) {
  let running;
  return () => running ??= operation().finally(() => { running = undefined; });
}

export function createOutbound({query, accountId, request, connected}) {
  if (typeof accountId !== 'string' || !/^[1-9]\d{6,14}$/.test(accountId) ||
      [query,request,connected].some(fn => typeof fn !== 'function')) {
    throw new TypeError('Configuração de saída comercial inválida.');
  }

  async function dispatch(job) {
    let path = null;
    let posted = false;
    const result = (status, httpStatus = null, providerId = null) => ({status,path,httpStatus,providerId});
    if (job.accountId !== accountId || typeof job.text !== 'string' || job.text.length > 4000 ||
        job.text.includes('\0') || typeof job.chatId !== 'string') return result('failed');
    const hasAttachment = job.documentContent != null || job.documentName != null || job.documentMimeType != null;
    const content = hasAttachment ? documentPayload(job) : {text:job.text, linkPreview:false};
    if (!content || (!hasAttachment && !job.text.trim())) return result('failed');
    let destination = job.chatId;
    try {
      if (destination === supportRoute && !hasAttachment) {
        path = groupsPath;
        const groups = await request(path);
        if (!Array.isArray(groups)) return result('failed',httpStatus(groups));
        const matches = groups.filter(row => row?.subject === supportName);
        if (matches.length !== 1 || typeof matches[0].id !== 'string' || !group.test(matches[0].id)) {
          return result('failed');
        }
        destination = matches[0].id;
      } else if (!direct.test(destination)) return result('failed');

      // Verify the actual commercial owner immediately before the only POST, even after a slow group lookup.
      if (!await connected()) return result('failed');
      path = hasAttachment ? mediaPath : textPath;
      posted = true;
      const response = await request(path, {number:destination, ...content});
      const code = httpStatus(response);
      const providerId = receipt(response,destination);
      if (!providerId && rejected.has(code)) return result('failed',code);
      const accepted = providerId && (!code || (code >= 200 && code < 300)) &&
        !response.error && !['ERROR','FAILED',0].includes(response.status);
      return result(accepted ? 'accepted' : 'unknown',code,providerId);
    } catch (error) {
      // Once the POST starts, a transport error or timeout does not prove non-delivery.
      const code = httpStatus(error);
      return result(!posted || rejected.has(code) ? 'failed' : 'unknown',code);
    }
  }

  let pending;
  const sendNext = singleFlight(async () => {
    if (!pending) {
      if (!await connected()) return null;
      const job = await claimWhatsAppText(query,accountId);
      if (!job) return null;
      pending = {id:job.id, ...await dispatch(job)};
    }
    // A failed SQL commit may be retried, but never the POST. The shared finalizer persists the
    // receipt and document on the original conversation, deduplicated against the inbound echo.
    const {id,status,providerId,path,httpStatus} = pending;
    await finishWhatsAppText(query,id,status,providerId);
    pending = undefined;
    return {status,path,httpStatus};
  });

  const photoNext = singleFlight(async () => {
    // Keep the existing photo cache, size limit, WhatsApp CDN allowlist and MIME checks.
    let active = true;
    const socket = {
      async profilePictureUrl(chatId) {
        active = false;
        if (!await connected()) return null;
        const image = await request(photoPath,{number:chatId});
        if (image?.wuid && image.wuid !== chatId) return null;
        if (httpStatus(image) >= 400 || image?.error) return null;
        active = true;
        return image?.profilePictureUrl;
      }
    };
    const check = createWhatsAppProfilePhotoWorker({
      query, connection:() => active ? {accountId,socket} : null,
      async download(url) {
        if (!active) return null;
        active = false;
        const image = await downloadProfilePhoto(url);
        active = await connected();
        return image;
      }
    });
    return check();
  });

  return {sendNext,photoNext};
}
