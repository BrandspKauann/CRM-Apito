const directJid = /^(?:[1-9]\d{6,14}@s\.whatsapp\.net|\d{1,30}@lid)$/;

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
      if (current?.socket === available.socket && current.accountId === job.accountId &&
          directJid.test(job.chatId) && typeof job.text === 'string' && job.text.trim()) {
        providerId = messageId(current.socket);
        status = 'unknown';
        try {
          // A preview would make the worker fetch a URL supplied in the message.
          const sent = await current.socket.sendMessage(job.chatId, {text:job.text, linkPreview:null}, {
            messageId:providerId
          });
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
