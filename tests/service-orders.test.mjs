import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument,PDFName} from 'pdf-lib';
import {buildProduction} from '../production-models.mjs';
import {productionModels} from './pricing-fixture.mjs';
import {calculateProduction} from '../public/production-pricing.js';
import {handleServiceOrders,normalizeProduction} from '../service-orders.mjs';
import {serviceOrderPdf} from '../service-order-pdf.mjs';

const sample=productionModels.find(m=>m.source==='upper' && m.productIds.length && !m.review);
const sale={client:'Cliente de teste',company:'Empresa fictícia',email:'teste@example.test',title:'Teste',total:1234.56,
  items:[{catalogId:1,name:sample.name,quantity:1,unitPrice:1234.56}]};
const model=buildProduction(sale,[{id:1,source_id:sample.productIds[0]}],productionModels);
const eventRow={id:42,name:'Evento teste',proposal:sale,proposal_code:'AP-12-V1',model,deal_amount:999,
  items:[],expenses:[],notes:'Resumo comercial',tax_percent:5,commission_percent:8};
const json=(res,status,data)=>Object.assign(res,{status,data});

function fixture(initial={}) {
  const state=structuredClone({...eventRow,...initial,history:[]});
  let order=null,nextId=20;
  async function query(sql,params=[]){
    if(sql.includes('FROM crm.production_models'))return {rows:productionModels.map(composition=>({composition}))};
    if(sql.includes('FOR UPDATE'))return {rows:[{id:state.id}]};
    if(sql.includes('FROM crm.service_orders o WHERE')){
      const rows=order?[{id:order.id,eventId:state.id,version:order.version,productionVersion:state.version,count:1}]:[];
      return {rows};
    }
    if(sql.includes("nextval('crm.service_orders_id_seq')"))return {rows:[{id:nextId++}]};
    assert.equal(params[0]===42||params[1]===42,true);
    if(sql.includes('SELECT e.id,e.name,e.status')){
      assert.match(sql,/p\.deal_id=link\.deal_id AND p\.decision='approved'/);
      return {rows:[structuredClone({...state,order_id:order?.id,issued_at:order?.issuedAt,issued_version:order?.version})]};
    }
    if(sql.startsWith('INSERT INTO crm.event_production')){
      const [,version,action,production,totals,actor]=params;
      assert.equal(version,(state.version||0)+1);
      state.version=version;
      state.production=structuredClone(production);
      const createdAt=new Date('2026-12-01T10:00:00Z');
      state.history.unshift({version,action,createdAt,totals,actor});
      return {rows:[{created_at:createdAt}]};
    }
    if(sql.startsWith('INSERT INTO crm.service_orders')){
      const [id,eventId,version,snapshot,document,issuedAt]=params;
      assert.equal(eventId,42);assert.equal(version,state.version);
      order={id,version,snapshot,document,issuedAt};
      return {rows:[]};
    }
    if(sql.startsWith('SELECT id,version,document'))return {rows:order?[order]:[]};
    if(sql.startsWith('DELETE FROM crm.service_orders WHERE event_id=$1 AND id=$2')){
      assert.equal(params[1],order.id);
      order=null;
      return {rowCount:1,rows:[]};
    }
    assert.fail('Consulta inesperada durante a produção');
  }
  async function call(method='GET',body,path='/42',overrides={}) {
    const req={method,url:'/api/service-orders'+path,headers:{'content-type':'application/json'}};
    const res={writeHead(status,headers){Object.assign(this,{status,headers});return this;},end(data){this.data=data;}};
    const handled=await handleServiceOrders(req,res,{json,query,transaction:run=>run({query}),readJson:async()=>body,
      authenticatedUsername:()=> 'operador',sameOrigin:()=>true,...overrides});
    assert.equal(handled,true);
    return res;
  }
  return {call,state,order:()=>order};
}
const payload=record=>({version:record.version,source:record.source,production:record.production,orderId:record.order?.id});

test('proposta enviada pelo Apitinho permite planejar, mas a OS aguarda a venda',async()=>{
  const {call,order}=fixture({proposal:{...sale,source:'apitinho'},status:'quoted'});
  const first=(await call()).data;
  assert.equal(first.awaitingSale,true);
  assert.equal(first.production.contractedPrice,sale.total);
  assert.equal((await call('POST',payload(first))).status,409);
  assert.equal(order(),null);
  assert.equal((await call('PUT',payload(first))).status,200);
});

test('produção parte da proposta aceita e preserva o preço, os itens e o histórico ao emitir, editar e excluir a OS',async()=>{
  const {call,state,order}=fixture();
  const first=(await call()).data;
  assert.equal(first.version,0);
  assert.equal(first.event.client,sale.client);
  assert.equal(first.event.items[0].unitPrice,sale.total);
  assert.equal(first.production.notes,'');
  assert.equal(first.production.lines.length,model.lines.length);
  first.production.contractedPrice=1;
  first.production.notes='Montagem às 16h';
  first.production.lines[0].unitCost=12.34;
  first.production.amounts={commission:7.89};
  const saved=await call('PUT',payload(first));
  assert.equal(saved.status,200);
  assert.equal(saved.data.production.contractedPrice,sale.total);
  assert.equal(saved.data.history[0].actor,'operador');
  assert.equal(saved.data.history[0].totals.actual.margin,null);
  assert.equal(saved.data.order,null);
  assert.equal((await call('GET',null,'')).data.orders.length,0);
  const issued=await call('POST',payload(saved.data));
  assert.equal(issued.status,200);
  assert.equal(issued.data.order.code,'OS-000020');
  assert.equal(order().snapshot.totals.planned.commission,7.89);
  assert.equal(order().snapshot.event.client,sale.client);
  const pdf=await call('GET',null,'/42/pdf?version=2');
  assert.equal(pdf.headers['Content-Type'],'application/pdf');
  assert.match(pdf.headers['Cache-Control'],/no-store/);
  assert.equal(pdf.data.subarray(0,4).toString(),'%PDF');
  const list=await call('GET',null,'?q=OS-000020');
  assert.equal(list.data.orders[0].code,'OS-000020');
  for(const line of issued.data.production.lines){
    line.actualQuantity=line.quantity;
    line.actualUnitCost=line.unitCost;
  }
  issued.data.production.actualRates={tax:6};
  const draft=await call('PUT',payload(issued.data));
  assert.equal(draft.data.order.version,2);
  assert.equal(draft.data.version,3);
  assert.equal(order().document,pdf.data);
  const edited=await call('POST',payload(draft.data));
  assert.equal(edited.data.order.id,20);
  assert.equal(edited.data.order.version,4);
  assert.equal(edited.data.history[0].totals.actual.complete,true);
  assert.equal((await call('GET',null,'/42/pdf?version=2')).status,409);
  const deletion={orderId:20,version:4};
  assert.equal((await call('DELETE',deletion)).status,400);
  assert.equal((await call('DELETE',{...deletion,confirm:true,orderId:21})).status,409);
  assert.equal((await call('DELETE',{...deletion,confirm:true,version:3})).status,409);
  const removed=await call('DELETE',{...deletion,confirm:true});
  assert.equal(removed.status,200);
  assert.equal(removed.data.order,null);
  assert.equal(removed.data.event.id,42);
  assert.equal(removed.data.production.notes,'Montagem às 16h');
  assert.equal(removed.data.production.lines[0].unitCost,12.34);
  assert.equal(removed.data.history.length,5);
  assert.equal((await call('GET',null,'/42/pdf')).status,404);
  assert.equal((await call('POST',payload(removed.data))).data.order.id,21);
  assert.deepEqual(state.proposal,sale);
});

test('evento sem proposta usa cliente e valor da oportunidade e apenas despesas avulsas previstas',async()=>{
  const {call}=fixture({model:null,proposal:null,proposal_code:null,client:'Contato',items:[
    {id:7,name:'Cabo',inventory_id:8,quantity:1.5,unit_cost:8,unit_price:15}],
    expenses:[{id:1,description:'Apoio',kind:'expense',status:'planned',amount:45},
      {id:2,kind:'expense',status:'planned',amount:45,sale_forecast:true},{id:3,kind:'revenue',status:'planned',amount:500}]});
  const record=(await call()).data;
  assert.equal(record.event.client,'Contato');
  assert.equal(record.production.contractedPrice,eventRow.deal_amount);
  assert.equal(record.production.lines.length,2);
  assert.equal(record.production.lines[0].category,'material');
  assert.equal(calculateProduction(record.production).planned.directCost,57);
});

test('sem custos ou com valores incompletos o rascunho pode ser salvo, mas a emissão é bloqueada',async()=>{
  const {call}=fixture();
  const record=(await call()).data;
  record.production.lines[0].quantity=null;
  const saved=await call('PUT',payload(record));
  assert.equal(saved.status,200);
  assert.equal(saved.data.production.lines[0].quantity,null);
  assert.equal((await call('POST',payload(saved.data))).status,400);
  assert.equal((await call('PUT',payload(record))).status,409);
  assert.equal((await call('POST',{...payload(saved.data),source:'obsoleto'})).status,409);
});

test('valida identificação, categorias, quantidades, valores e limites dos percentuais',()=>{
  for(const patch of [{id:''},{name:' '},{category:'constructor'},{feeBase:'tax'},
    {quantity:-1},{quantity:0.5},{unitCost:'1e4'},{unitPrice:1.333},{actualUnitCost:Infinity},{actualQuantity:'NaN'}]){
    const draft=structuredClone(model);
    Object.assign(draft.lines[0],patch);
    assert.throws(()=>normalizeProduction(draft,model),{status:400});
  }
  assert.throws(()=>normalizeProduction({...model,actualRates:{tax:101}},model),{status:400});
  assert.throws(()=>normalizeProduction({...model,term:'__proto__'},model),{status:400});
  assert.throws(()=>normalizeProduction({...model,lines:[model.lines[0],model.lines[0]]},model),{status:400});
});

test('protege a consulta, o PDF e as mutações contra origem externa, sessão ausente e identificadores inválidos',async()=>{
  const {call}=fixture();
  for(const path of ['','/42','/42/pdf'])assert.equal((await call('GET',null,path,{authenticatedUsername:()=>null})).status,401);
  for(const method of ['POST','PUT','DELETE'])assert.equal((await call(method,{},'/42',{sameOrigin:()=>false})).status,403);
  for(const path of ['/0','/abc','/2147483648'])assert.equal((await call('GET',null,path)).status,400);
  assert.equal((await call('POST',{},'/42/pdf')).status,405);
});

test('composições internas preservam o preço e exigem revisão das quantidades marcadas na escolha manual',async()=>{
  const {call}=fixture();
  assert.equal((await call('GET',null,'/models',{authenticatedUsername:()=>null})).status,401);
  assert.equal((await call('POST',{},'/models')).status,405);
  const {models}= (await call('GET',null,'/models')).data;
  assert.equal(models.length,productionModels.length);
  assert.equal(new Set(models.map(m=>m.id)).size,productionModels.length);
  assert.deepEqual(new Set(models.map(m=>m.source)),new Set(['upper','direct']));
  const template=models.find(m=>m.review);
  assert.ok(template.lines.some(l=>l.quantity===null));
  const first=(await call()).data;
  Object.assign(first.production,{modelId:template.id,lines:template.lines,rates:template.rates,contractedPrice:123,
    notes:'Instruções de teste',actualRates:{commission:7.5}});
  assert.equal((await call('POST',payload(first))).status,400);
  const saved=(await call('PUT',payload(first))).data;
  assert.equal(saved.order,null);
  assert.equal(saved.production.modelName,template.name);
  assert.equal(saved.production.contractedPrice,sale.total);
  assert.equal(saved.production.notes,'Instruções de teste');
  assert.equal(saved.production.actualRates.commission,7.5);
  assert.deepEqual(saved.production.warnings,template.warnings);
  for(const line of saved.production.lines)if(line.quantity==null)line.quantity=0;
  assert.equal((await call('POST',payload(saved))).status,200);
  assert.throws(()=>normalizeProduction({...model,modelId:'sem modelo'},model),{status:400});
});

test('PDF interno pagina produtos, orientações e custos sem inserir links de aprovação',async()=>{
  const production={...model,notes:'Observações da montagem e do transporte. '.repeat(90)};
  const event={...sale,id:42,items:[{...sale.items[0],description:'Descrição do serviço 🎵 '.repeat(120)}]};
  const pdf=await serviceOrderPdf({production,event,totals:calculateProduction(production),issuedAt:new Date(),
    actor:'operador',code:'OS-000020',version:3});
  const doc=await PDFDocument.load(pdf);
  assert.match(doc.getTitle(),/OS-000020/);
  assert.ok(doc.getPageCount()>=3);
  for(const page of doc.getPages())assert.equal(page.node.lookup(PDFName.of('Annots'))?.size()??0,0);
});
