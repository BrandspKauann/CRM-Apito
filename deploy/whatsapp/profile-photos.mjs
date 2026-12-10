const directChat = /^(?:[1-9]\d{6,14}@s\.whatsapp\.net|\d{7,30}@lid)$/;
const thumbnailHosts = /^(?:pps\.whatsapp\.net|mmg\.whatsapp\.net|scontent(?:-[a-z0-9-]+)?\.whatsapp\.net|scontent(?:-[a-z0-9-]+)?\.[a-z0-9-]+\.fbcdn\.net)$/;
const maxPhotoBytes = 262144;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function imageType(content) {
  if (content.length >= 4 && content[0] === 255 && content[1] === 216 && content[2] === 255 &&
      content.at(-2) === 255 && content.at(-1) === 217) return 'image/jpeg';
  if (content.length >= 33 && content.subarray(0, 8).equals(pngSignature) &&
      content.subarray(12, 16).toString('ascii') === 'IHDR' &&
      content.readUInt32BE(16) >= 1 && content.readUInt32BE(16) <= 1024 &&
      content.readUInt32BE(20) >= 1 && content.readUInt32BE(20) <= 1024) return 'image/png';
  return null;
}

export async function downloadProfilePhoto(value, fetchPhoto = fetch) {
  const url = typeof value === 'string' && value.length <= 4096 ? URL.parse(value) : null;
  if (url?.protocol !== 'https:' || url.port || url.username || url.password ||
      !thumbnailHosts.test(url.hostname)) return null;
  const response = await fetchPhoto(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(5000)
  });
  const mime = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (!response.ok || !response.body || !['image/jpeg', 'image/png'].includes(mime) ||
      Number(response.headers.get('content-length')) > maxPhotoBytes) {
    await response.body?.cancel();
    return null;
  }

  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxPhotoBytes) return null;
    chunks.push(chunk);
  }
  const content = Buffer.concat(chunks, size);
  return imageType(content) === mime ? { mimeType: mime, content } : null;
}

export function createWhatsAppProfilePhotoWorker({ connection, query, download = downloadProfilePhoto }) {
  return async function checkNextPhoto() {
    const active = connection();
    if (!active) return;
    const { rows: [request] } = await query(`
      SELECT w.id,w.chat_id AS "chatId",p.requested_at::text AS "requestedAt"
      FROM crm.whatsapp_profile_photos p
      JOIN crm.whatsapp_conversations w ON w.id=p.conversation_id
      JOIN crm.whatsapp_connection c ON c.id=1 AND c.connected_account_id=w.account_id
      WHERE w.account_id=$1 AND c.state='connected' AND c.updated_at>=now()-interval '90 seconds'
        AND w.chat_id ~ '^([1-9][0-9]{6,14}@s[.]whatsapp[.]net|[0-9]{7,30}@lid)$'
        AND p.requested_at > now()-interval '30 minutes'
        AND (p.checked_at IS NULL OR p.requested_at>p.checked_at)
      ORDER BY p.requested_at,w.id LIMIT 1`, [active.accountId]);
    const beforeLookup = connection();
    if (!request || !directChat.test(request.chatId) ||
        beforeLookup?.socket !== active.socket || beforeLookup.accountId !== active.accountId) return;

    let photo = null;
    try {
      const url = await active.socket.profilePictureUrl(request.chatId, 'preview', 6000);
      photo = await download(url);
    } catch {
      // Private, unavailable, and interrupted pictures all fall back to the contact initials.
    }
    const beforeSave = connection();
    if (beforeSave?.socket !== active.socket || beforeSave.accountId !== active.accountId) return;
    await query(`
      UPDATE crm.whatsapp_profile_photos p
      SET checked_at=clock_timestamp(),
          valid_until=CASE WHEN $3::bytea IS NULL THEN NULL ELSE clock_timestamp()+interval '24 hours' END,
          content=$3,mime_type=$4
      FROM crm.whatsapp_conversations w,crm.whatsapp_connection c
      WHERE p.conversation_id=$1 AND p.requested_at=$2::timestamptz
        AND w.id=p.conversation_id AND w.account_id=$5
        AND c.id=1 AND c.state='connected' AND c.connected_account_id=w.account_id
        AND c.updated_at>=now()-interval '90 seconds'`,
      [request.id,request.requestedAt,photo?.content ?? null,photo?.mimeType ?? null,active.accountId]);
  };
}
