// Timers start on ingestion, not on a sender-controlled timestamp.
export function nextBatch(rows, previous, now) {
  const current = rows.filter(row => row.fresh);
  if (!current.length) return null;
  const last = current.at(-1);
  if (now - Date.parse(last.sent_at) > 300_000) return null;
  // The database also checks this state inside apitinho_finish. The 90s
  // timeout belongs to its view so both decisions agree on the same clock.
  const audios = current.filter(row => row.kind === 'audio');
  const hasPendingAudio = audios.some(row => !['done','unavailable'].includes(row.transcript));
  const unreadableAudio = audios.some(row => row.transcript==='unavailable' || (row.transcript==='done'&&!row.text?.trim()));
  const audio = audios.map(row => row.id + '/' + row.transcript).join(',');
  const start = previous?.start ?? now;
  const latest = previous?.id === last.id ? previous.latest : now;
  const audioAt = !audio ? 0 : previous?.audio === audio ? previous.audioAt : now;
  const readyAt = Math.max(Math.min(start + 45_000,latest + 10_000), audioAt ? audioAt + 10_000 : 0);
  const history = rows.filter(row => !row.fresh && row.text).slice(-256)
    .map(row => ({role:row.direction === 'inbound' ? 'user' : 'assistant',text:row.text}));
  const messages = current.map(row => row.text?.trim()).filter(Boolean);
  return {id:last.id,start,latest,audio,audioAt,readyAt,ready:!hasPendingAudio && now >= readyAt,
    history,messages,hasPendingAudio,unreadableAudio,unreadable:unreadableAudio||current.some(row => !row.text?.trim())};
}

export function decision(result) {
  if (result.optOut) return 'blocked';
  if (result.handoff) return result.intent === 'qualificado' ? 'qualified' : 'human';
  return 'ai';
}
