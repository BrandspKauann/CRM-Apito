const directJid = /^(?:[1-9]\d{6,14}@s\.whatsapp\.net|\d{1,30}@lid)$/;
const supportGroupRoute = 'group:central-support';
const supportGroupName = 'Central Suporte - Apito';
const groupJid = /^[1-9]\d{6,29}(?:-[1-9]\d{6,29})?@g\.us$/;

async function resolveSupportGroup(socket) {
  let deadline;
  try {
    const groups = await Promise.race([
      socket.groupFetchAllParticipating(),
      new Promise(resolve => { deadline = setTimeout(() => resolve(null), 8_000); })
    ]);
    const matching = Object.values(groups ?? {}).filter(group =>
      typeof group?.subject === 'string' && group.subject.normalize('NFC') === supportGroupName);
    const id = matching[0]?.id;
    return matching.length === 1 && typeof id === 'string' && groupJid.test(id) ? id : null;
  } catch {
    return null;
  } finally {
    clearTimeout(deadline);
  }
}

export function createWhatsAppSender({connection, claim, finish, messageId}) {
  let pending;

  return async function sendNext() {
    if (!pending) {
      const available = connection();
      if (!available) return;
      const job = await claim(available.accountId);
      if (!job) return;

      const current = connection();
      let status = 'failed';
      let providerId = null;
      let destination;
      const document = Buffer.isBuffer(job.documentContent) && job.documentContent.length > 0;
      if (current?.socket === available.socket && current.accountId === job.accountId &&
          typeof job.text === 'string' && (document || job.text.trim())) {
        if (directJid.test(job.chatId)) destination = job.chatId;
        if (!document && job.chatId === supportGroupRoute) {
          const resolved = await resolveSupportGroup(current.socket);
          const latest = connection();
          if (latest?.socket === current.socket && latest.accountId === job.accountId) destination = resolved;
        }
      }
      if (destination) {
        providerId = messageId(current.socket);
        status = 'unknown';
        try {
          // A preview would make the worker fetch a URL supplied in the message.
          const payload = document ? {
            document:job.documentContent, fileName:job.documentName, mimetype:job.documentMimeType,
            ...(job.text ? {caption:job.text} : {})
          } : {text:job.text, linkPreview:null};
          const sent = await current.socket.sendMessage(destination,payload,{messageId:providerId});
          if (sent?.key?.id === providerId) status = 'accepted';
        } catch {
          // A transport error can occur after WhatsApp received the message.
        }
      }
      pending = {id:job.id, status, providerId};
    }

    // On a database error, retry reconciliation only. Sending is never replayed.
    await finish(pending.id, pending.status, pending.providerId);
    pending = undefined;
  };
}
