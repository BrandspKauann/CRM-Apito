import test from 'node:test'
import assert from 'node:assert/strict'
import {schedule,eventPlan} from './event-plan.mjs'
import {buildProduction} from '../../production-models.mjs'

test('horários locais e virada do dia sem inventar datas',()=>{
 assert.deepEqual(schedule({data:'1 de março de 2027',horario:'às 23h30',duracao:'90 minutos'}),
  {startsAt:'2027-03-01T23:30',endsAt:'2027-03-02T01:00'})
 for(const data of ['29/02/2027','dia 10','a confirmar'])assert.deepEqual(schedule({data,horario:'15h',duracao:'2 horas'}),{})
})

test('o orçamento usa o tipo do CRM, o preço enviado e a equipe da composição',()=>{
 const model={source:'upper',name:'Samba',warnings:[],rates:{agency:0,equipment:0,commission:10,tax:0},lines:[
  {id:'a',category:'cast',name:'Ritmista',quantity:2,unitCost:130}
 ]}
 const plan=eventPlan({evento:'Casamento',nome:'Exemplo',data:'dia 20',participantes:'90 pessoas'},
  [{name:'Samba',cents:101599}],[{model,catalogId:241}],buildProduction)
 assert.equal(plan.snapshot.tipoEvento,'Casamento')
 assert.equal(plan.snapshot.items[0].catalogId,241)
 assert.equal(plan.snapshot.guests,90)
 assert.equal(plan.snapshot.date,'dia 20')
 assert.equal(plan.production.contractedPrice,1015.99)
 assert.equal(plan.production.lines[0].quantity,2)
 assert.equal(plan.production.lines[0].unitCost,130)
 assert.equal(plan.production.rates.commission,10)
 assert.throws(()=>eventPlan({evento:'eu queria uma coisa diferente'},[],[],buildProduction))
})
