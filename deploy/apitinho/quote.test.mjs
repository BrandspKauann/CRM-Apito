
test('pede empresa apenas no contexto empresarial',async()=>{
 for(const empresa of ['','PJ','minha empresa','para uma empresa','evento corporativo','a definir','sim','não','CNPJ']){
   const r=run({empresa,evento:'Convenção de vendas'})
   assert.equal(r.profile.pendente,'empresa')
   assert.match(r.reply,/nome da empresa/)
   assert.ok(!r.items)
   await assert.rejects(quotePdf({...profile,evento:'Convenção de vendas',empresa},[],'AP-1'),/empresa contratante/)
 }
 const r=run({empresa:'',evento:'Convenção',servico:''})
 assert.doesNotMatch(r.reply,/nome da empresa/)
 assert.match(run({evento:'Evento empresarial',empresa:'',data:'',participantes:''}).reply,/nome da empresa.*data.*quantas pessoas/)
 for(const empresa of ['Grupo Horizonte','3M','PF','particular']){
   const ok=run({empresa})
   assert.ok(ok.items)
   assert.equal(ok.profile.empresa,['PF','particular'].includes(empresa)?'Pessoa física':empresa)
 }
})
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {PDFDocument} from 'pdf-lib'
import {quotePdf} from './quote.mjs'
import {coach} from './legacy-prompts.fixture.mjs'
import {v9Html} from './v9.mjs'
import {classifyEvent} from './event-types.mjs'
import prices from './prices.json' with {type:'json'}
const profile={servico:'Batucada',evento:'Festa',cidade:'São Paulo',data:'12/05/2027',empresa:'Particular',horario:'18h',local:'Salão',participantes:'70',duracao:'1h',infraestrutura:'Sem sonorização da Apito'}
const run=(p={},prior={},text='sim',intent='qualificacao')=>coach({intent,profile:{...profile,...p}},[],[text],prior)
test('perfis antigos geram somente títulos de catálogo e preservam o tipo correto',()=>{
 for(const [raw,title,id] of [
  ['evento pro fim do ano da minha empresa','Confraternização corporativa',1449143],
  ['Festa de fim de ano da firma','Confraternização corporativa',1449143],
  ['Quero casar em dezembro','Casamento',1449141],
  ['Encontro dos nossos vendedores','Convenção de vendas',1449143],
  ['Quero integrar meus funcionários','Integração de equipes',1449147],
  ['Aniversário de casamento','Bodas',1449149]
 ]){
   const p={...profile,evento:raw,empresa:'Empresa Exemplo'}
   const r=run(p)
   assert.equal(r.profile.evento,title)
   assert.equal(r.profile.tipoEventoId,id)
   const html=v9Html(p,r.items,'AP-TEST')
   assert.ok(html.includes('<small>'+title+'</small>'))
   assert.ok(!html.includes(raw))
 }
 assert.equal(run({evento:'Quero casar em dezembro',empresa:'',servico:'Team building'}).profile.empresa,'')
 assert.equal(run({evento:'Festa de fim de ano da firma',empresa:''}).profile.pendente,'empresa')
 const r=run({evento:'Festa de fim de ano da firma',empresa:'ACME'})
 assert.ok(r.items)
 assert.ok(!run({evento:'festa da empresa',empresa:'ACME'},r.profile).items)
})
test('proposta bloqueada sem ocasião válida, sem recorrer ao objetivo ou texto livre',()=>{
 for(const evento of ['Quero um negócio legal','Casamento ou formatura','', 'Não vai ser casamento']){
   const p={...profile,evento,objetivo:'uma ideia que veio do cliente'}
   const r=run(p)
   assert.ok(!r.items)
   assert.equal(r.profile.pendente,'evento')
   assert.throws(()=>v9Html(p,[{name:'Batucada',cents:123}],'AP-TEST'),/ocasião/)
 }
 assert.equal(classifyEvent('casamento','nome fora do catálogo').tipoEventoId,null)
 assert.equal(classifyEvent('evento pro fim do ano da minha empresa','Evento corporativo').evento,'Confraternização corporativa')
})
test('perguntas em bloco sem repetir dados',()=>{
 const r=run({data:'',participantes:''})
 assert.match(r.reply,/data.*quantas pessoas/)
 assert.ok(!r.items&&!r.reply.includes('comercial'))
})
test('Excel, som e repetição',()=>{
 const r=run()
 assert.equal(r.items[0].cents,prices.Batucada.cents)
 assert.equal(run({},r.profile).items,undefined)
 assert.equal(run({infraestrutura:'Cotar sonorização da Apito'},r.profile).items.length,2)
})
test('nenhuma proposta indevida',()=>{
 for(const r of [run({servico:'outro'}),run({infraestrutura:'talvez'}),run({canal:'email'}),run({}, {},'não quero proposta'),run({}, {},'parar','opt_out'),run({}, {},'oi','humano')])assert.ok(!r.items)
})
test('V9 completo para os 18 serviços, inclusive em casamentos',async()=>{
 assert.equal(Object.keys(prices).length,18)
 for(const servico of Object.keys(prices)){
 const r=run({servico})
 assert.equal(r.items[0].name,servico)
 const wedding={...r.profile,evento:'Casamento',empresa:''}
 const html=v9Html(wedding,r.items,'AP-1')
 assert.match(html,/<small>Casamento<\/small>/)
 for(const section of ['A causa que defendemos','Método RITMO','Conteúdo programático','Conheça nossas experiências','Vídeos de apresentação','Infraestrutura técnica','Investimento e pagamento','Ana Rosa'])assert.ok(html.includes(section),servico+' · '+section)
 const pdf=await quotePdf(wedding,r.items,'AP-1')
 assert.equal((await PDFDocument.load(pdf)).getPageCount(),5,servico)
 }
})

test('ocasião vem antes da empresa e eventos sociais dispensam empresa no PDF',async()=>{
 for(const evento of ['Casamento','Aniversário','Festa particular','Bodas']){
   const r=run({evento,empresa:''})
   assert.ok(r.items)
   assert.equal(r.profile.empresa,'')
   await quotePdf(r.profile,r.items,'AP-2')
 }
 const first=run({evento:'',empresa:'',servico:'Team building'})
 assert.match(first.reply,/evento|ocasião/)
 assert.doesNotMatch(first.reply,/empresa/)
 assert.equal(run({evento:'Encontro de líderes',servico:'Team building',empresa:''}).profile.pendente,'empresa')
})
