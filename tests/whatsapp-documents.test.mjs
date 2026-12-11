import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { handleWhatsApp } from '../whatsapp-api.mjs';
import { queueWhatsAppText } from '../whatsapp-outbox.mjs';
import { decodeWhatsAppDocument, maxWhatsAppDocumentBytes, maxWhatsAppMessageJsonBytes } from '../whatsapp-documents.mjs';

const name = 'Proposta técnica.pdf';
const mimeType = 'application/pdf';
const content = Buffer.from('%PDF-1.7\nTeste');
const attachment = {name,mimeType,data:content.toString('base64')};

test('valida formato, nome e tamanho antes de enfileirar arquivos',()=>{
  assert.deepEqual(decodeWhatsAppDocument({...attachment,name:'C:\\fakepath\\'+name}),{name,mimeType,content});
  for (const input of [
    {...attachment,name:'danger.html'}, {...attachment,mimeType:'text/html'},
    {...attachment,data:'AAAA===='}, {...attachment,data:'AA'},
    {...attachment,data:Buffer.alloc(maxWhatsAppDocumentBytes+1).toString('base64')}
  ]) assert.throws(()=>decodeWhatsAppDocument(input),RangeError);
});

test('a repetição de um documento reaproveita a solicitação e não troca seu conteúdo',async()=>{
  const requestId = 'b6e21f95-8f37-4d27-8b7c-8eaf2eddac8f';
  const author = 'teste';
  const chatId = '5511999900001@s.whatsapp.net';
  const accountId = '5511999900002';
  let saved;
  const query = async(sql,params)=>{
    if (sql.includes('FROM crm.whatsapp_outbox o WHERE request_id=')) return {rows:saved?[saved]:[]};
    if (sql.includes('SELECT connected_account_id')) return {rows:[{accountId}]};
    if (sql.includes('FROM crm.whatsapp_conversations WHERE id=$1')) return {rows:[{chatId,accountId}]};
    assert.match(sql,/INSERT INTO crm.whatsapp_outbox/);
    assert.deepEqual(params,[requestId,4,'',author,name,mimeType,content]);
    const item = {id:10,text:'',status:'queued',attachment:{name,mimeType,size:content.length}};
    saved = {...item,conversation_id:4,author,chatId,documentDigest:createHash('sha256').update(content).digest('hex')};
    return {rows:[item]};
  };
  const transaction = operation=>operation({query});
  const input = {requestId,author,attachment};
  const first = await queueWhatsAppText(transaction,4,input);
  assert.deepEqual(await queueWhatsAppText(transaction,4,input),first);
  for (const override of [{...attachment,data:'AAAA'},{...attachment,name:'Outra proposta.pdf'},null]) {
    await assert.rejects(queueWhatsAppText(transaction,4,{...input,text:override ? '' : 'Teste',attachment:override}),{status:409});
  }
});

test('envia pelo endpoint existente com limite específico e responde a download autenticado pelo CRM',async()=>{
  const response = {
    writeHead(status,headers){this.status = status; this.headers = headers; return this;},
    end(body){this.body = body; return this;}
  };
  const url = '/api/whatsapp/conversations/7/messages/13/document';
  const query = async(sql,params)=>{
    assert.deepEqual(params,[7,13]);
    assert.match(sql,/w\.id=\$1 AND m\.id=\$2/);
    return {rows:[{name,mimeType,content}]};
  };
  await handleWhatsApp({url,method:'GET'},response,{query});
  assert.equal(response.status,200);
  assert.equal(response.headers['Cache-Control'],'private, no-store');
  assert.match(response.headers['Content-Disposition'],/^attachment;.*filename\*=UTF-8''Proposta%20t%C3%A9cnica\.pdf$/);
  assert.deepEqual(response.body,content);
  await handleWhatsApp({url,method:'HEAD'},response,{query});
  assert.equal(response.body,undefined);

  const request = {url:'/api/whatsapp/conversations/7/messages',method:'POST',headers:{'content-type':'application/json'}};
  await handleWhatsApp(request,response,{
    sameOrigin:()=>true,
    readJson:async (req,res,limit)=>{
      assert.equal(limit,maxWhatsAppMessageJsonBytes);
      return undefined;
    }
  });
});
