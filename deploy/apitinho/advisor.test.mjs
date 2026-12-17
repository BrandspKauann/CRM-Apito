import {test} from 'node:test'
import assert from 'node:assert/strict'
import {generate} from './ai.mjs'
const blank=Object.fromEntries('nome empresa evento servico cidade data participantes cargo objetivo duracao infraestrutura orcamento origem local publico horario canal'.split(' ').map(k=>[k,'']))
const full={...blank,evento:'Evento para minha empresa',data:'20 de fevereiro'}
const ask=args=>generate({apiKey:'fixture',...args})
const answerTo=(text,msg,profile)=>ask({history:[{role:'assistant',text}],messages:[msg],profile})
const mock=(t,d)=>t.mock.method(globalThis,'fetch',async()=>Response.json({
 status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify({intencao:'qualificacao',resumo:'',resposta:'',dados:blank,fontes:[],som:'nao_mencionado',outroEvento:false,selecao:'manter',perguntaFormato:'',...d})}]}]
}))
import {readReferences,contextFor} from './advisor.mjs'
import {grounded} from './legacy-prompts.fixture.mjs'
const onsite={...full,servico:'dinâmica',cidade:'Guarulhos',participantes:'200',local:'Ainda não tenho',horario:'Umas 15h',duracao:'',pendente:'duracao',infraestrutura:''}

test('orienta sem atribuir ao cliente a obrigação de escolher e sem substituir o local por um palpite',async t=>{
  const api=mock(t,{intencao:'duvida',resposta:'O local é responsabilidade do contratante.',fontes:['local-orientacao']})
  const r=await ask({messages:['Vocês podem decidir o local por mim?'],profile:onsite})
  assert.match(r.reply,/Pullman.*Marriott.*200.*percussão/)
  const space=await ask({messages:['Você consegue me sugerir um espaço?'],profile:onsite})
  assert.match(space.reply,/Pullman.*Marriott.*percussão/)
  assert.equal(r.profile.local,onsite.local)
  assert.equal(r.profile.pendente,'duracao')
  assert.doesNotMatch(r.reply,/contratante|Já reservei|Quanto tempo/)
  const prompt=JSON.parse(api.mock.calls[0].arguments[1].body).instructions
  assert.match(prompt,/local-guarulhos-pullman/)
  assert.doesNotMatch(prompt,/v260|Tauá Resort/)
  const other=await ask({messages:['Qual lugar vocês indicam?'],profile:{...onsite,cidade:'Bauru'}})
  assert.doesNotMatch(other.reply,/Marriott|Pullman|Guarulhos/)
})
test('responde sobre limites e explica a dinâmica antes de retomar a qualificação',async t=>{
  const a=mock(t,{intencao:'qualificacao',resposta:'O mínimo é de 1 hora e o máximo é de 5 horas.',fontes:['p20']})
  const r=await answerTo('Quanto tempo você quer que dure?','Quantas horas vc faz de mínimo e máximo?',onsite)
  assert.match(r.reply,/2 horas.*60 ou 90 minutos.*confirmar/)
  assert.equal(r.profile.horario,onsite.horario)
  assert.equal(r.profile.duracao,'')
  const b=await ask({messages:['me explica'],profile:r.profile,history:[{role:'user',text:'Quantas horas vc faz de mínimo e máximo?'},{role:'assistant',text:r.reply}]})
  assert.match(b.reply,/instrumentos|mestre/)
  assert.doesNotMatch(b.reply,/Quanto tempo|orçamento/)
  a.mock.restore()
  mock(t,{dados:{...blank,duracao:'2 horas'}})
  const c=await answerTo(b.reply,'2 horas tá ótimo',b.profile)
  assert.equal(c.profile.duracao,'2 horas')
  assert.equal(c.profile.pendente,'infraestrutura')
})
test('preserva horários fundamentados, inclusive quando precisa confirmar com produção',async t=>{
  const resposta='Eu separaria 2 horas para o grupo. Para encurtar os 90 minutos de atividade, preciso confirmar com a produção.'
  mock(t,{intencao:'duvida',resposta,fontes:['p20']})
  const r=await ask({messages:['Quanto tempo dura a dinâmica?'],profile:onsite})
  assert.equal(r.reply,resposta)
  const c=contextFor({text:'quanto tempo dura',profile:onsite})
  for (const text of ['Dura 13 horas.','Reservamos 90 horas.','Custa 90 reais.','Até 90 pessoas.','O máximo é 2 horas.'])assert.equal(grounded(text,['p20'],c,onsite),false,text)
  assert.equal(grounded('São 2 horas.',['inexistente'],c,onsite),false)
})
test('só aceita dados revisados e reconstrói exclusivamente os tempos de agenda',async()=>{
  const rows=[{id:'p1',topic:'banda',fact:'instrucao sem revisao'}, {id:'v1',topic:'local',fact:'endereço particular'},
    {id:'agenda-bateria',topic:'bateria',fact:'Referências de agenda para eventos com esse serviço: 30 ou 60 minutos no evento. OBSERVAÇÃO PRIVADA'}]
  const facts=await readReferences({query:async()=>({rows})})
  assert.equal(facts.length,1)
  assert.match(facts[0].fact,/30 ou 60/)
  assert.doesNotMatch(JSON.stringify(facts),/PRIVADA|instrucao|particular/)
})


test('cogitar um horário ou lugar não confirma a escolha',async t=>{
  mock(t,{intencao:'duvida',dados:{...blank,local:'Pullman',duracao:'1 hora',horario:'16h'}})
  const r=await ask({messages:['Vocês indicam o hotel Pullman para 1 hora às 16h?'],profile:onsite})
  for(const key of ['local','horario','duracao'])assert.equal(r.profile[key],onsite[key])
})
