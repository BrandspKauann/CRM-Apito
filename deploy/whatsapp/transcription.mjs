import {maxWhatsAppAudioBytes,normalizeWhatsAppAudioType} from '../../whatsapp-audio.mjs';

function invalid(message, permanent=false) {
  return Object.assign(new Error(message), {permanent});
}

export async function transcribeAudio({content,mimeType}={}, {
  fetchImpl=fetch,endpoint='http://whisper:8080/transcribe',timeoutMs=720_000,signal
}={}) {
  const type=normalizeWhatsAppAudioType(mimeType);
  if (!type || !Buffer.isBuffer(content) || content.length<1 || content.length>maxWhatsAppAudioBytes) {
    throw invalid('Áudio inválido para transcrição.',true);
  }
  const timeout=AbortSignal.timeout(timeoutMs);
  const response=await fetchImpl(endpoint,{
    method:'POST',headers:{'content-type':type},body:content,redirect:'error',
    signal:signal ? AbortSignal.any([signal,timeout]) : timeout
  });
  if (!response.ok) throw invalid('O serviço local não transcreveu este áudio.',[400,413,415,422].includes(response.status));
  const data=await response.json();
  if (typeof data?.text!=='string') throw invalid('Resposta inválida do serviço local de transcrição.');
  return data.text.normalize('NFC').replace(/\u0000/g,'').trim().slice(0,16000);
}
