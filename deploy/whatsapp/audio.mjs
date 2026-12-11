import { createDecipheriv, createHmac, timingSafeEqual } from 'node:crypto';
import { DEF_MEDIA_HOST, getMediaKeys } from '@whiskeysockets/baileys';
import { maxWhatsAppAudioBytes, normalizeWhatsAppAudioType } from '../../whatsapp-audio.mjs';
import { maxWhatsAppDocumentBytes, whatsappDocumentDetails } from '../../whatsapp-documents.mjs';

const macBytes = 10;

function mediaUrl(value) {
  const url = typeof value === 'string' && value.length <= 4096 ? URL.parse(value) : null;
  if (url?.protocol !== 'https:' || url.port || url.username || url.password ||
      !/^(?:[a-z0-9-]+\.)+(?:whatsapp\.net|fbcdn\.net)$/.test(url.hostname)) return null;
  return url;
}

function encryptedSourceOf(message, maximumBytes) {
  if (!message || message.viewOnce) return null;
  const size = Number(message.fileLength ?? 0);
  if (!(message.mediaKey instanceof Uint8Array) || message.mediaKey.length !== 32 ||
      !Number.isSafeInteger(size) || size < 0 || size > maximumBytes) return null;

  const url = mediaUrl(message.url);
  if (typeof message.directPath === 'string' && /^\/(?!\/)[^\\]*$/.test(message.directPath)) {
    const host = url?.hostname && url.hostname !== 'a.whatsapp.net' ? url.hostname : DEF_MEDIA_HOST;
    const direct = mediaUrl('https://' + host + message.directPath);
    if (direct?.hostname === host) {
      return { url: direct.href, mediaKey: Buffer.from(message.mediaKey).toString('base64') };
    }
  }
  if (!url || url.hostname === 'a.whatsapp.net') return null;
  return { url: url.href, mediaKey: Buffer.from(message.mediaKey).toString('base64') };
}

export function audioSourceOf(message) {
  const mimeType = normalizeWhatsAppAudioType(message?.mimetype);
  const source = mimeType && encryptedSourceOf(message, maxWhatsAppAudioBytes);
  return source ? {mimeType,...source} : null;
}

export function documentSourceOf(message) {
  const details = whatsappDocumentDetails({name:message?.fileName,mimeType:message?.mimetype},{fallbackName:true});
  const source = details && encryptedSourceOf(message, maxWhatsAppDocumentBytes);
  return source ? {...details,...source} : null;
}

export async function downloadAudio(source, options) {
  const data = await downloadMedia(source, 'audio', maxWhatsAppAudioBytes, options);
  return data ? {mimeType:source.mimeType,data} : null;
}

export async function downloadDocument(source, options) {
  const data = await downloadMedia(source, 'document', maxWhatsAppDocumentBytes, options);
  return data ? {name:source.name,mimeType:source.mimeType,data} : null;
}

async function downloadMedia(source, kind, maximumBytes, {fetchMedia=fetch}={}) {
  if (!source || !mediaUrl(source.url)) return null;
  const encryptedLimit = maximumBytes + 16 + macBytes;
  try {
    const response = await fetchMedia(source.url, {
      redirect: 'error',
      signal: AbortSignal.timeout(12_000)
    });
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > encryptedLimit) {
      await response.body?.cancel();
      return null;
    }

    let bytesRead = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      bytesRead += chunk.length;
      if (bytesRead > encryptedLimit) return null;
      chunks.push(chunk);
    }
    if (bytesRead < 16 + macBytes) return null;
    const encrypted = Buffer.concat(chunks, bytesRead);
    const { cipherKey, iv, macKey } = await getMediaKeys(source.mediaKey, kind);
    const content = encrypted.subarray(0, -macBytes);
    const mac = createHmac('sha256', macKey).update(iv).update(content).digest().subarray(0, macBytes);
    if (!timingSafeEqual(mac, encrypted.subarray(-macBytes))) return null;

    const decipher = createDecipheriv('aes-256-cbc', cipherKey, iv);
    const data = Buffer.concat([decipher.update(content), decipher.final()]);
    return data.length && data.length <= maximumBytes ? data : null;
  } catch {
    return null;
  }
}
