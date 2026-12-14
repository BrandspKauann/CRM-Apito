import { audioSourceOf, documentSourceOf } from './audio.mjs';

const phoneJid = /^([1-9]\d{6,14})(?::\d+)?@(?:s\.whatsapp\.net|c\.us|hosted)$/;
const lidJid = /^(\d{7,30})(?::\d+)?@(?:hosted\.)?lid$/;

export function accountIdOf(jid) {
  const lid = lidJid.exec(jid)?.[1];
  return numberOf(jid) || (lid ? lid + '@lid' : '');
}

export function numberOf(jid) {
  return phoneJid.exec(jid)?.[1] || '';
}

function chatIdOf(jid) {
  const lid = lidJid.exec(jid)?.[1];
  if (lid) return lid + '@lid';
  const phone = numberOf(jid);
  return phone ? phone + '@s.whatsapp.net' : '';
}

function contentOf(content) {
  // Unwrap only known transport envelopes, never quoted, protocol or view-once messages.
  for (let depth = 0; depth < 8 && content; depth++) {
    if (content.protocolMessage || content.viewOnce || content.viewOnceMessage ||
        content.viewOnceMessageV2 || content.viewOnceMessageV2Extension) return null;
    const envelope = content.deviceSentMessage ?? content.ephemeralMessage ?? content.documentWithCaptionMessage;
    if (!envelope) return content;
    content = envelope.message;
  }
  return null;
}

function bodyOf(content) {
  if (typeof content?.conversation === 'string' && content.conversation.trim()) return ['text', content.conversation];
  if (content?.extendedTextMessage) return ['text', content.extendedTextMessage.text];
  for (const [type, kind] of [
    ['imageMessage', 'image'], ['audioMessage', 'audio'], ['videoMessage', 'video'],
    ['documentMessage', 'document'], ['stickerMessage', 'sticker'],
    ['contactMessage', 'contact'], ['contactsArrayMessage', 'contact'],
    ['locationMessage', 'location']
  ]) {
    if (content?.[type]?.viewOnce) return [];
    if (content?.[type]) return [kind, content[type].caption];
  }
  return [];
}

export function toMessage(message, {accountId, captureSince, historical = false}) {
  const key = message?.key;
  const primary = chatIdOf(key?.remoteJid);
  if (!accountId || !primary || typeof key.id !== 'string' || !/^[\w.-]{1,160}$/.test(key.id)) return null;
  const phone = numberOf(key.remoteJid) || numberOf(key.remoteJidAlt);
  const chatId = phone ? phone + '@s.whatsapp.net' : primary;
  const sentAt = Number(message.messageTimestamp) * 1000;
  if (!Number.isFinite(sentAt) || sentAt < captureSince || sentAt > Date.now() + 300_000) return null;
  const content = contentOf(message.message);
  const [kind, text] = bodyOf(content);
  if (!kind || (kind === 'text' && (typeof text !== 'string' || !text.trim()))) return null;
  const audioSource = kind === 'audio' ? audioSourceOf(content.audioMessage) : null;
  const documentSource = kind === 'document' ? documentSourceOf(content.documentMessage) : null;
  return {
    accountId,
    chatId,
    messageId: key.id,
    phone,
    name: key.fromMe ? '' : String(message.pushName ?? '').trim().slice(0, 180),
    direction: key.fromMe ? 'outbound' : 'inbound',
    sentAt: new Date(sentAt).toISOString(),
    kind,
    text: String(text ?? '').trim().slice(0, 16000),
    ...(historical ? { historical: true } : {}),
    ...(audioSource ? { audioSource } : {}),
    ...(documentSource ? { documentSource } : {})
  };
}
