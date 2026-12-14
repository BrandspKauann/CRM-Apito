// Timers start on ingestion, not on a sender-controlled timestamp.
export function nextBatch(rows, previous, now) {
  const current = rows.filter(row => row.fresh);
  if (!current.length) return null;
  const last = current.at(-1);
  if (now - Date.parse(last.sent_at) > 300_000) return null;
  const hasPendingAudio = current.some(row => row.kind === 'audio' && !['done','unavailable'].includes(row.transcript));
  const audio = current.filter(row => row.kind === 'audio').map(row => row.id + '/' + row.transcript).join(',');
  const start = previous?.start ?? now;
  const latest = previous?.id === last.id ? previous.latest : now;
  const audioAt = !audio ? 0 : previous?.audio === audio ? previous.audioAt : now;
  const readyAt = Math.max(Math.min(start + 45_000,latest + 10_000), audioAt ? audioAt + 10_000 : 0);
  const history = rows.filter(row => !row.fresh && row.text).slice(-16)
    .map(row => ({role:row.direction === 'inbound' ? 'user' : 'assistant',text:row.text}));
  const messages = current.map(row => row.text?.trim()).filter(Boolean);
  return {id:last.id,start,latest,audio,audioAt,readyAt,ready:!hasPendingAudio && now >= readyAt,
    history,messages,hasPendingAudio,unreadable:current.some(row => row.kind === 'audio' && !row.text)};
}

export function decision(result) {
  if (result.optOut) return 'blocked';
  if (result.handoff) return result.intent === 'qualificado' ? 'qualified' : 'human';
  return 'ai';
}

export function fallback(batch, target) {
  const reply = batch.unreadable
    ? 'Não consegui entender o áudio. Pode me mandar o pedido por escrito, por favor?'
    : 'Pode me contar por escrito o que você precisa? Assim consigo te ajudar melhor. 😊';
  return {intent:'midia',reply,profile:target.profile,summary:target.summary,usage:{}};
}
