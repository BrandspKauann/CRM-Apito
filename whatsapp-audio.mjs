export const maxWhatsAppAudioBytes = 4 * 1024 * 1024;

const audioTypes = new Set([
  'audio/aac', 'audio/amr', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm'
]);

export function normalizeWhatsAppAudioType(value) {
  if (typeof value !== 'string') return null;
  const type = value.split(';', 1)[0].trim().toLowerCase();
  return audioTypes.has(type) ? type : null;
}
