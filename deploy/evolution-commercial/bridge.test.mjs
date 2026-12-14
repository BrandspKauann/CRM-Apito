import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createClient,instance} from './client.mjs';
import {createSync} from './sync.mjs';
import {handleWhatsApp} from '../../whatsapp-api.mjs';
const accountId='5511900000002', instanceId='instance';
const expected={name:instance,id:instanceId,integration:'WHATSAPP-BAILEYS',connectionStatus:'open',ownerJid:accountId+'@s.whatsapp.net'};
function fixture({owner=expected,live='open',qr='data:image/png;base64,iVBORw0KGgoAAAA'}={}){
  return createClient({accountId,instanceId,token:'test',fetchImpl:async(url,args)=>{
    assert.equal(args.redirect,'error');
    assert.equal(args.method,'GET');
    assert.equal(args.headers.apikey,'test');
    if(url.endsWith('/connectionState/'+instance))return Response.json({instance:{instanceName:instance,state:live}});
    if(url.endsWith('/fetchInstances?instanceName='+instance))return Response.json([owner]);
    if(url.endsWith('/connect/'+instance))return Response.json({base64:qr});
    throw Error('unexpected');
  }});
}
test('sessão comercial só está pronta com conta, instância e estado confirmados',async()=>{
  assert.equal((await fixture().inspect()).ready,true);
  assert.equal((await fixture({live:'connecting'}).inspect()).ready,false);
  assert.equal((await fixture({owner:{...expected,ownerJid:null}}).inspect()).ready,false);
  const wrong=await fixture({owner:{...expected,ownerJid:'5511900000003@s.whatsapp.net'}}).inspect();
  assert.equal(wrong.ready,false);assert.equal(wrong.mismatch,true);
  await assert.rejects(fixture({owner:{...expected,id:'other'}}).inspect());
  await assert.rejects(fixture().request('/instance/logout/{instance}'));
});
test('só aceita imagem PNG da instância comercial',async()=>{
  assert.equal(await fixture().qr(),'iVBORw0KGgoAAAA');
  assert.equal(await fixture({qr:'data:text/html,<body>'}).qr(),null);
});
test('deduplica várias páginas, continua durante falha de mídia e rejeita registros externos',async()=>{
  const spool=new DatabaseSync(':memory:');
  const inserted=[];
  const row=(id,other={})=>({instanceId,key:{id,remoteJid:'5511900000003@s.whatsapp.net',fromMe:false},
    messageTimestamp:Math.floor(Date.now()/1000),messageType:'conversation',message:{conversation:'teste'},...other});
  let badSource=false;
  const api={
    async request(url,{page}){
      assert.equal(url,'/chat/findMessages/{instance}');
      const records=page===2?[row('first')]:[row('audio',{messageType:'audioMessage',message:{audioMessage:{}}}),row('second',{instanceId:badSource?'wrong':instanceId})];
      return {messages:{currentPage:page,pages:2,records}};
    },async downloadMedia(){throw Error('Mídia indisponível');}
  };
  const transaction=fn=>fn({query:async(sql,values)=>{
    if(sql.includes('INSERT INTO crm.whatsapp_conversations'))return {rows:[{id:1,contact_id:1}]};
    if(sql.includes('INSERT INTO crm.whatsapp_messages')){inserted.push(values[1]);return {rowCount:1};}
    return {rows:[]};
  }});
  const sync=createSync({spool,api,accountId,instanceId,transaction,online:()=>true,captureSince:Date.now()-10000});
  await sync();await sync();
  assert.deepEqual(inserted.sort(),['first','second']);
  badSource=true;
  await assert.rejects(sync(),/Origem inválida/);
  spool.close();
});
test('pareamento exige origem autenticada e não expõe chave do servidor',async()=>{
  const invoke=async same=>{
    const answer={};
    let writes=0;
    await handleWhatsApp({method:'POST',url:'/api/whatsapp/pair',headers:{'content-type':'application/json'}},answer,{
      sameOrigin:()=>same,query:async(sql)=>{
        if(sql.startsWith('UPDATE'))writes++;
        return {rows:[{state:'pairing',available:true,transport:'evolution',commercial_suffix:'0002',
          qr_png:'iVBORw0KGgoAAAA',token:'private'}]};
      },json:(res,status,body)=>Object.assign(res,{status,body})});
    return {writes,...answer};
  };
  assert.equal((await invoke(false)).writes,0);
  const ok=await invoke(true);
  assert.equal(ok.status,200);assert.equal(ok.writes,1);
  assert.equal(ok.body.provider,'evolution');assert.equal(ok.body.commercialSuffix,'0002');
  assert.equal(ok.body.qr,'data:image/png;base64,iVBORw0KGgoAAAA');assert.equal(ok.body.token,undefined);
});
