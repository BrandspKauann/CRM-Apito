import {ingestWhatsAppMessage} from '../../whatsapp-store.mjs';
import {maxWhatsAppAudioBytes,normalizeWhatsAppAudioType} from '../../whatsapp-audio.mjs';
import {maxWhatsAppDocumentBytes,whatsappDocumentDetails} from '../../whatsapp-documents.mjs';

const phone = jid => /^(?:[1-9]\d{6,14})(?::\d+)?@(?:s\.whatsapp\.net|c\.us|hosted)$/.test(jid || '') ? jid.split('@')[0].split(':')[0] : '';
const lid = jid => /^(\d{7,30})(?::\d+)?@(?:hosted\.)?lid$/.exec(jid || '')?.[1];
function contentOf(value) {
  for (let i=0;i<8&&value;i++) {
    if(value.protocolMessage || value.viewOnce || value.viewOnceMessage || value.viewOnceMessageV2 || value.viewOnceMessageV2Extension) return null;
    const envelope=value.deviceSentMessage ?? value.ephemeralMessage ?? value.documentWithCaptionMessage;
    if(!envelope)return value;
    value=envelope.message;
  }
  return null;
}
function messageOf(row,accountId,captureSince,historical) {
  const k=row?.key, remote=k?.remoteJid;
  if(typeof remote!=='string' || /@(?:g\.us|broadcast|newsletter)$/.test(remote) || !/^[\w.-]{1,160}$/.test(k?.id||'')) return null;
  const num=phone(remote)||phone(k.remoteJidAlt);
  const other=lid(remote);
  if(!num&&!other)return null;
  const at=Number(row.messageTimestamp)*1000;
  if(!Number.isFinite(at)||at<captureSince||at>Date.now()+300000)return null;
  const body=contentOf(row.message);
  if(!body)return null;
  let kind='',text='',media;
  if(typeof body.conversation==='string') {kind='text';text=body.conversation;}
  else if(body.extendedTextMessage){kind='text';text=body.extendedTextMessage.text;}
  else for(const [key,type] of [['audioMessage','audio'],['documentMessage','document'],['imageMessage','image'],['videoMessage','video'],['stickerMessage','sticker'],['contactMessage','contact'],['contactsArrayMessage','contact'],['locationMessage','location']]) {
    if(body[key]) {if(body[key].viewOnce)return null;kind=type;media=body[key];text=media.caption||'';break;}
  }
  if(!kind || kind==='text' && (typeof text!=='string'||!text.trim()))return null;
  return {accountId,chatId:num?num+'@s.whatsapp.net':other+'@lid',messageId:k.id,phone:num,
    name:k.fromMe?'':String(row.pushName||'').trim().slice(0,180),direction:k.fromMe?'outbound':'inbound',
    sentAt:new Date(at).toISOString(),kind,text:String(text||'').trim().slice(0,16000),historical:historical===true};
}

// downloadMedia(row, {kind, maxBytes}) returns {data:Buffer, mimeType, name?}.
// transaction(operation) invokes operation(client) inside an atomic database transaction.
export function createInbound({transaction,accountId,captureSince,downloadMedia}) {
  if(typeof transaction!=='function'||typeof downloadMedia!=='function'||!/^\d{7,15}$/.test(accountId||'')||!Number.isFinite(captureSince))throw TypeError('Configuração de entrada inválida.');
  async function processRecord(row,{historical=false}={}) {
    const packet=messageOf(row,accountId,captureSince,historical);
    if(!packet)return {ignored:true};
    if(packet.kind==='audio'||packet.kind==='document'){
      const maxBytes=packet.kind==='audio'?maxWhatsAppAudioBytes:maxWhatsAppDocumentBytes;
      const media=await downloadMedia(row,{kind:packet.kind,maxBytes});
      if(!media || !Buffer.isBuffer(media.data) || !media.data.length || media.data.length>maxBytes)throw Error('Mídia indisponível.');
      if(packet.kind==='audio'){
        const mimeType=normalizeWhatsAppAudioType(media.mimeType);
        if(!mimeType)throw Error('Áudio inválido.');
        packet.audio={mimeType,data:media.data};
      }else{
        const details=whatsappDocumentDetails(media,{fallbackName:true});
        if(!details)throw Error('Documento inválido.');
        packet.document={...details,data:media.data};
      }
    }
    return ingestWhatsAppMessage(transaction,packet);
  }
  async function processRecords(rows,{historical=true}={}) {
    if(!Array.isArray(rows))throw TypeError('Lista inválida.');
    const results=[];
    for(const row of rows)results.push(await processRecord(row,{historical}));
    return results;
  }
  async function processEvent(envelope,{historical=false}={}) {
    const event=String(envelope?.event||'').toLowerCase().replaceAll('_','.');
    if(event!=='messages.upsert' && event!=='messages.set')return [];
    const data=envelope.data;
    const rows=Array.isArray(data)?data:Array.isArray(data?.messages)?data.messages:data?[data]:[];
    return processRecords(rows,{historical});
  }
  return {processEvent,processRecords};
}
