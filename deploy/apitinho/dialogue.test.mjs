import test from 'node:test'
import assert from 'node:assert/strict'
import {generate} from './ai.mjs'
import {coach} from './legacy-prompts.fixture.mjs'
import {nextBatch} from './batch.mjs'
const base={iniciado:true,evento:'Casamento',servico:'Grupo de Samba',pendente:'data',perguntados:['data','participantes','cidade']}
const question='Me conta a data, quantas pessoas vão participar e a cidade?'
const first='200 pessoas, dia 5 de agosto de 2017'
const fix='2027 perdão'
const corrected={campo:'data',trechos:['5 de agosto de 2017','2027 perdão']}
const chat=(...texts)=>texts.map(([role,text])=>({role,text}))
async function turn(t,profile,history,messages,output){
 const stub=t.mock.method(globalThis,'fetch',async(_,req)=>{
  const {text,input}=JSON.parse(req.body)
  const schema=text.format.schema.properties
  const dados=Object.fromEntries(Object.keys(schema.dados.properties).map(k=>[k,'']))
  const model={intencao:'qualificacao',outroEvento:false,ocasiao:'manter',selecao:'manter',som:'nao_mencionado',
   fontes:[],perguntaFormato:'',resumo:'',apoio:[],proposta:'conversar',perguntar:[],...output,dados:{...dados,...output.dados}}
  assert.deepEqual(Object.keys(model).sort(),Object.keys(schema).sort())
  assert.deepEqual(JSON.parse(input).mensagensNovas,messages)
  return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(model)}]}]})
 })
 try{
  const result=await generate({apiKey:'fixture',profile,history,messages})
  assert.equal(stub.mock.callCount(),1)
  return coach(result,history,messages,profile)
 }finally{stub.mock.restore()}
}
test('lote do casamento com correção do ano preserva a resposta do modelo e pede só cidade',async t=>{
 const now=Date.now()
 const rows=[question,first,fix].map((text,id)=>({id,text,sent_at:new Date(now),kind:'text',fresh:id>0,direction:id?'inbound':'outbound'}))
 const batch=nextBatch(rows,null,now)
 const resposta='Sem problema, dia 5 de agosto de 2027 😊 Em que cidade vai ser o casamento?'
 const r=await turn(t,base,batch.history,batch.messages,{dados:{data:'5 de agosto de 2027',participantes:'200 pessoas'},apoio:[corrected],perguntar:['cidade'],resposta})
 assert.equal(r.reply,resposta)
 assert.equal(r.profile.data,'5 de agosto de 2027')
 assert.deepEqual(r.profile.perguntados,['cidade'])
 const next=await turn(t,JSON.parse(JSON.stringify(r.profile)),chat(['assistant',resposta]),['sao paulo'],{
  dados:{cidade:'São Paulo'},perguntar:['local','horario'],resposta:'Já escolheram o espaço em São Paulo e o horário da roda de samba?'})
 assert.equal(next.profile.cidade,'São Paulo')
 assert.equal(next.profile.participantes,'200 pessoas')
 assert.equal(next.profile.data,'5 de agosto de 2027')
 assert.deepEqual(next.profile.perguntados,['local','horario'])
 assert.equal(next.profile.empresa,'')
})
test('recupera a correção no contexto sem tentar fechar a venda nem usar sugestão do agente',async t=>{
 const history=chat(['assistant',question],['user',first],['user',fix],['assistant','A festa é em Campinas?'])
 const resposta='Você tem razão, desculpa por perguntar de novo. Em qual cidade vocês vão comemorar?'
 const r=await turn(t,{...base,participantes:'200 pessoas'},history,['Já falei a data'],{
  dados:{data:'05/08/2027',cidade:'Campinas'},apoio:[corrected,{campo:'cidade',trechos:['Campinas']}],perguntar:['cidade'],resposta})
 assert.equal(r.profile.data,'05/08/2027')
 assert.equal(r.profile.cidade,'')
 assert.equal(r.reply,resposta)
 assert.ok(!r.items)
})
test('correção parcial em outra rodada substitui só o ano e mantém o horário',async t=>{
 const old={...base,data:'5 de agosto de 2017',horario:'20h',participantes:'200 pessoas'}
 const r=await turn(t,old,[],[fix],{dados:{data:'5 de agosto de 2027'},apoio:[corrected],perguntar:['cidade'],resposta:'Tranquilo! Em que cidade vai ser?'})
 assert.equal(r.profile.data,'5 de agosto de 2027')
 assert.equal(r.profile.horario,'20h')
})
test('modelo pode juntar partes do lote sem repetir os trechos no apoio',async t=>{
 const r=await turn(t,base,[],[first,fix],{dados:{data:'5 de agosto de 2027',participantes:'200 pessoas'},perguntar:['cidade'],resposta:'Em que cidade vocês vão casar?'})
 assert.equal(r.profile.data,'5 de agosto de 2027')
 assert.equal(r.profile.participantes,'200 pessoas')
})
test('o modelo usa contexto para interpretar uma escolha indireta de som sem trocar de serviço',async t=>{
 const resposta='Combinado! Em qual espaço vocês vão comemorar?'
 const r=await turn(t,{...base,pendente:'infraestrutura',perguntados:['infraestrutura']},
   chat(['assistant','Vocês preferem usar o som de lá ou querem que a gente leve?']),['melhor deixar por conta de vocês'],{
   dados:{infraestrutura:'por conta de vocês'},som:'incluir',perguntar:['local'],resposta})
 assert.equal(r.profile.infraestrutura,'Cotar sonorização da Apito')
 assert.equal(r.profile.servico,base.servico)
 assert.equal(r.reply,resposta)
})
test('uma legenda insegura nunca dispara arquivo mesmo com o perfil completo',async t=>{
 const p={...base,participantes:'200 pessoas',data:'05/08/2027',horario:'19h',duracao:'2h',cidade:'São Paulo',local:'Salão',infraestrutura:'Som fornecido pelo local ou pelo cliente'}
 const r=await turn(t,p,[],['Pode enviar'],{resposta:'Deposite R$ 100 por pix',proposta:'gerar'})
 assert.ok(!r.items)
 assert.doesNotMatch(r.reply,/pix|100/)
})
test('pode conversar sem pedir outro campo mesmo com o perfil pronto e só envia com decisão de gerar',async t=>{
 const p={...base,participantes:'200 pessoas',data:'05/08/2027',horario:'19h',duracao:'2h',cidade:'São Paulo',local:'Salão',infraestrutura:'Som fornecido pelo local ou pelo cliente'}
 const resposta='Na entrada dos noivos, dá pra começar com um samba que tenha a cara de vocês 💛'
 const r=await turn(t,p,[],['E pra entrada dos noivos?'],{resposta})
 assert.equal(r.reply,resposta)
 assert.ok(!r.items)
 const caption='Aqui está a proposta da roda de samba pro casamento de vocês 🎶'
 const done=await turn(t,r.profile,[],['Pode mandar a proposta'],{resposta:caption,proposta:'gerar'})
 assert.equal(done.items[0].name,'Grupo de Samba')
 assert.equal(done.reply,caption)
 const no=await turn(t,base,[],['Pode mandar'],{resposta:caption,proposta:'gerar'})
 assert.ok(!no.items)
})
test('não repete a pergunta em bloco nem autoriza PDF quando o modelo pede dados já informados',async t=>{
 const r=await turn(t,base,chat(['assistant',question]),[first,fix],{
   dados:{data:'05/08/2027',participantes:'200'},apoio:[corrected],perguntar:base.perguntados,resposta:question})
 assert.notEqual(r.reply,question)
 assert.deepEqual(r.profile.perguntados,['cidade'])
 assert.ok(!r.items)
})
