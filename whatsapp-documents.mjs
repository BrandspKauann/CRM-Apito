export const maxWhatsAppDocumentBytes = 2 * 1024 * 1024;
export const maxWhatsAppMessageJsonBytes = Math.ceil(maxWhatsAppDocumentBytes / 3) * 4 + 32_000;
const documentTypes = new Map([
  ['pdf','application/pdf'], ['txt','text/plain'], ['csv','text/csv'],
  ['doc','application/msword'], ['xls','application/vnd.ms-excel'], ['ppt','application/vnd.ms-powerpoint'],
  ['docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['pptx','application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ['jpg','image/jpeg'], ['jpeg','image/jpeg'], ['png','image/png']
]);

export function whatsappDocumentDetails(value, { fallbackName = false } = {}) {
  const providedType = typeof value?.mimeType === 'string' ? value.mimeType.split(';',1)[0].trim().toLowerCase() : '';
  let name = typeof value?.name === 'string'
    ? value.name.slice(0,512).toWellFormed().normalize('NFC').split(/[\\/]/).at(-1)
      .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'').trim() : '';
  if (!name && fallbackName) {
    const extension = [...documentTypes.entries()].find(([, type]) => type === providedType)?.[0];
    if (extension) name = 'documento.' + extension;
  }
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  const mimeType = documentTypes.get(extension);
  const generic = !providedType || providedType === 'application/octet-stream';
  const compatible = providedType === mimeType ||
    (extension === 'csv' && ['application/csv','application/vnd.ms-excel','text/plain'].includes(providedType));
  if (!mimeType || (!generic && !compatible) || name.length > 160 || name.length <= extension.length + 1) return null;
  return {name,mimeType};
}

export function decodeWhatsAppDocument(value) {
  const details = whatsappDocumentDetails(value);
  if (!details) throw new RangeError('Selecione um PDF, imagem JPG/PNG, planilha, apresentação ou documento compatível.');
  const base64 = value?.data;
  if (typeof base64 !== 'string' || !base64.length ||
      base64.length > Math.ceil(maxWhatsAppDocumentBytes / 3) * 4 || base64.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new RangeError('Anexe um arquivo de até 2 MB.');
  const content = Buffer.from(base64,'base64');
  if (!content.length || content.length > maxWhatsAppDocumentBytes || content.toString('base64') !== base64) {
    throw new RangeError('Anexe um arquivo válido de até 2 MB.');
  }
  return {...details,content};
}

export function whatsappDocumentDisposition(name) {
  const ascii = name.replace(/[^a-zA-Z0-9._ -]/g,'_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g,character =>
    '%' + character.charCodeAt(0).toString(16).toUpperCase());
  return "attachment; filename=\"" + ascii + "\"; filename*=UTF-8''" + encoded;
}
