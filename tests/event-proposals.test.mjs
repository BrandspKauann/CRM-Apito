import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument,PDFName,PDFArray,PDFDict} from 'pdf-lib';
import {handleEventProposals,handlePublicEventProposal} from '../event-proposals.mjs';
import {proposalPdf} from '../event-proposal-pdf.mjs';

const scope='Equipe musical, produção e acompanhamento. ';
const snapshot={code:'AP-00001-V1',client:'João',company:'Acme',title:'Encontro comercial',scope:scope.repeat(72),
  total:'9450.50',conditions:'50% na reserva.',validUntil:'2026-12-30'};
test('gera PDF com múltiplas páginas e uma anotação clicável para a proposta',async()=>{
  const uri='https://crm-apito.vercel.app/api/public/event-proposals/'+'a'.repeat(64);
  const bytes=await proposalPdf(snapshot,uri);
  assert.equal(bytes.subarray(0,4).toString(),'%PDF');
  const file=await PDFDocument.load(bytes);assert.ok(file.getPages().length>1);
  const last=file.getPages().at(-1),ann=last.node.lookup(PDFName.of('Annots'),PDFArray).lookup(0,PDFDict);
  assert.equal(ann.lookup(PDFName.of('A'),PDFDict).lookup(PDFName.of('URI')).decodeText(),uri);
});
function response(){
  return {writeHead(status,headers){Object.assign(this,{status,headers});return this;},end(data){this.data=data;this.writableEnded=true;}};
}
test('página externa mostra apenas informações comerciais, escapa texto e só registra mediante POST',async()=>{
  const p={id:1,event_id:1,snapshot:{...snapshot,title:'<script> priv',commission_percent:19,unit_cost:'custo oculto'},decision:null};
  const req={method:'GET',url:'/api/public/event-proposals/'+'b'.repeat(64)},res=response();
  await handlePublicEventProposal(req,res,{query:async()=>({rows:[p]}),transaction:()=>{throw Error('Unexpected mutation');}});
  assert.equal(res.status,200);assert.match(res.data,/&lt;script&gt;/);assert.doesNotMatch(res.data,/<script>|commission_percent|custo oculto/);
  assert.match(res.data,/form method="post"/);assert.equal(res.headers['Referrer-Policy'],'no-referrer');
});
test('versão substituída ou vencida não permite resposta por link',async()=>{
  for(const state of [{replaced:true},{expired:true}]){
    const res=response();
    await handlePublicEventProposal({method:'GET',url:'/api/public/event-proposals/'+'b'.repeat(64)},res,{query:async()=>({rows:[state]})});
    assert.equal(res.status,410);
  }
});
test('impede geração e envio por outra origem',async()=>{
  for(const path of ['/api/event-proposals/1','/api/event-proposals/1/2/send']){
    const res=response();
    await handleEventProposals({url:path,method:'POST',headers:{}},res,{sameOrigin:()=>false,json:(r,s,b)=>r.writeHead(s).end(b)});
    assert.equal(res.status,403);
  }
});
test('não duplica versões ao repetir a mesma geração',async()=>{
  const req={method:'POST',url:'/api/event-proposals/1',headers:{'content-type':'application/json'}},res=response();
  const replies=[[{status:'draft'}],[{id:48,event_id:1}]];
  await handleEventProposals(req,res,{sameOrigin:()=>true,json:(r,s,b)=>r.writeHead(s).end(b),authenticatedUsername:()=> 'teste',
    readJson:async()=>({requestId:'aa005b1f-0781-4a3d-a491-130b0764e038',scope:'Serviços',contactId:1,validUntil:'2027-01-01'}),
    transaction:fn=>fn({query:async()=>({rows:replies.shift()})})
  });
  assert.equal(res.status,201);assert.equal(res.data.id,48);assert.equal(replies.length,0);
});
test('um link expirado não pode gravar resposta',async()=>{
  const res=response(),req={url:'/api/public/event-proposals/'+'c'.repeat(64),method:'POST'};
  await handlePublicEventProposal(req,res,{query:async()=>({rows:[{expired:true}]}),transaction:()=>assert.fail('não deve gravar')});
  assert.equal(res.status,410);
});

test('indisponibilidade dos canais fica registrada e nenhum envio é alegado',async()=>{
  for (const channel of ['whatsapp','email']){
    const updates=[];
    const proposal={id:2,event_id:1,version:1,contact_id:7,document:Buffer.from('%PDF-TEST'),code:'AP-00001-V1'};
    async function query(sql,parameters){
      if(sql.includes('SELECT id,status FROM crm.operation_events'))return {rows:[{id:1,status:'draft'}]};
      if(sql.includes('JOIN brain.contacts c ON c.id=p.contact_id'))return {rows:[proposal]};
      if(sql.includes('SELECT email,phone FROM brain.contacts'))return {rows:[{email:'cliente@example.org',phone:'+55 11 91234-5678'}]};
      if(sql.includes('INSERT INTO crm.event_proposal_deliveries'))return {rows:[{request_id:'teste'}]};
      if(sql.includes('UPDATE crm.event_proposal_deliveries')){updates.push([sql,parameters]);return {rows:[]};}
      if(sql.includes('FROM crm.whatsapp_connection')||sql.includes('FROM crm.automation_smtp_settings')||sql.includes('SAVEPOINT queue_document'))return {rows:[]};
      assert.fail(sql);
    }
    const req={method:'POST',url:'/api/event-proposals/1/2/send',headers:{'content-type':'application/json'}},res=response();
    await handleEventProposals(req,res,{query,transaction:fn=>fn({query}),sameOrigin:()=>true,authenticatedUsername:()=>'teste',
      readJson:async()=>({requestId:'aa005b1f-0781-4a3d-a491-130b0764e038',channel}),json:(r,s,b)=>r.writeHead(s).end(b)});
    assert.equal(res.status,200);assert.equal(res.data.status,'failed');assert.equal(updates.length,1);
  }
});
