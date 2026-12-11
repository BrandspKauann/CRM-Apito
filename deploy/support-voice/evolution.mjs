import {maxWhatsAppAudioBytes,normalizeWhatsAppAudioType} from '../../whatsapp-audio.mjs';

const base='https://evolution.apitodemestre.com.br';
const instance='central-suporte-apito';

export function authorizedAudio(row,source) {
  const key=row?.key;
  if(row?.instanceId!==source.accountId || row.messageType!=='audioMessage' || !key ||
     key.fromMe!==false || key.remoteJid!==source.groupId || !/^[\w-]{1,128}$/.test(key.id??'') ||
     ![source.senderJid,source.senderLid].includes(key.participant) || !key.participant) return null;
  if(key.participantAlt && ![source.senderJid,source.senderLid].includes(key.participantAlt)) return null;
  const context=row.message?.audioMessage?.contextInfo;
  if(context?.isForwarded===true || Number(context?.forwardingScore)>0) return null;
  const stamp=Number(row.messageTimestamp);
  if(!Number.isSafeInteger(stamp) || stamp<Date.parse(source.enabledFrom)/1000 || stamp>Date.now()/1000+90) return null;
  const mime=normalizeWhatsAppAudioType(row.message?.audioMessage?.mimetype);
  if(!mime) return null;
  return {id:key.id,stamp,mime,key:{id:key.id,fromMe:false,remoteJid:source.groupId,participant:key.participant}};
}

export function evolution(token,fetchImpl=fetch) {
  async function request(path,body,maxBytes) {
    const res=await fetchImpl(base+path,{method:body?'POST':'GET',redirect:'error',
      headers:{apikey:token,...(body?{'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(30_000)});
    if(!res.ok) {await res.body?.cancel();throw new Error('HTTP '+res.status);}
    let size=0;const chunks=[];
    for await (const chunk of res.body) {
      size+=chunk.byteLength;if(size>maxBytes) throw new Error('Resposta acima do limite.');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  return {
    async online(){
      const state=await request('/instance/connectionState/'+instance,null,16384);
      return state?.instance?.state==='open' && state?.instance?.instanceName===instance;
    },
    async page(groupId,page){
      const data=await request('/chat/findMessages/'+instance,{where:{key:{remoteJid:groupId},messageType:'audioMessage'},offset:30,page},4*1024*1024);
      if(!Array.isArray(data.messages?.records) || Number(data.messages.currentPage)!==page || !Number.isSafeInteger(Number(data.messages.pages))) throw new Error('Paginação inválida.');
      return data.messages;
    },
    async download(key){
      const data=await request('/chat/getBase64FromMediaMessage/'+instance,{message:{key},convertToMp4:false},2*maxWhatsAppAudioBytes);
      const encoded=data.base64, mime=normalizeWhatsAppAudioType(data.mimetype);
      if(typeof encoded!=='string' || !mime || encoded.length>Math.ceil(maxWhatsAppAudioBytes/3)*4)throw new Error('Arquivo indisponível.');
      const content=Buffer.from(encoded,'base64');
      if(!content.length || content.length>maxWhatsAppAudioBytes) throw new Error('Tamanho de áudio inválido.');
      return {content,mimeType:mime};
    }
  };
}
