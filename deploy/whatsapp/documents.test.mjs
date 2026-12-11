import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { generateWAMessageContent } from '@whiskeysockets/baileys';
import { documentSourceOf, downloadDocument } from './audio.mjs';
import { createWhatsAppSender } from './outbound.mjs';
import { toMessage } from './messages.mjs';

const data = Buffer.from('%PDF-1.7\nDocumento de teste');
const name = 'Proposta técnica.pdf';
const mimeType = 'application/pdf';

test('o formato do Baileys envia documento e legenda, e o worker recupera os bytes autenticados', async()=>{
  let encrypted;
  const url = 'https://mmg.whatsapp.net/v/t62/documento.enc';
  const content = await generateWAMessageContent({document:data,fileName:name,mimetype:mimeType,caption:'Confira a proposta'},{
    async upload(path,{mediaType}) {
      assert.equal(mediaType,'document');
      encrypted = await readFile(path);
      return {mediaUrl:url,directPath:'/v/t62/documento.enc'};
    }
  });
  const sentAt = 1700000000;
  const packet = toMessage({
    key:{id:'doc-test',remoteJid:'5511999900001@s.whatsapp.net',fromMe:false},
    messageTimestamp:sentAt,
    message:{documentWithCaptionMessage:{message:content}}
  },{accountId:'5511999900002',captureSince:sentAt*1000});
  assert.equal(packet.kind,'document');
  assert.equal(packet.text,'Confira a proposta');
  assert.deepEqual(await downloadDocument(packet.documentSource,{fetchMedia:async (target,options)=>{
    assert.equal(target,url);
    assert.equal(options.redirect,'error');
    return new Response(encrypted);
  }}),{name,mimeType,data});
  assert.equal(documentSourceOf({...content.documentMessage,viewOnce:true}),null);
  assert.equal(documentSourceOf({...content.documentMessage,fileLength:2097153}),null);
});

test('o remetente suporta documento sem texto e mantém idempotente a confirmação', async()=>{
  const accountId = '5511999900002';
  const chatId = '5511999900001@s.whatsapp.net';
  const socket = {async sendMessage(destination,payload,options){
    assert.equal(destination,chatId);
    assert.deepEqual(payload,{document:data,fileName:name,mimetype:mimeType});
    assert.equal(options.messageId,'doc-test-2');
    return {key:{id:options.messageId}};
  }};
  let calls = 0;
  const sender = createWhatsAppSender({
    connection:()=>({accountId,socket}),
    claim:async()=>({id:9,accountId,chatId,text:'',documentContent:data,documentName:name,documentMimeType:mimeType}),
    finish:async(id,status,providerId)=>{
      assert.deepEqual([id,status,providerId],[9,'accepted','doc-test-2']);
      if (++calls === 1) throw Error('Falha de base simulada');
    },
    messageId:()=> 'doc-test-2'
  });
  await assert.rejects(sender(),/Falha/);
  socket.sendMessage = ()=>assert.fail('Não enviar documento de novo');
  await sender();
  assert.equal(calls,2);
});
