import test from 'node:test';
import assert from 'node:assert/strict';
import {parseVoiceTaskIntent} from '../voice-task-intent.mjs';

const mar={username:'marilene@example.test',name:'Marilene Pinto'};
const kau={username:'kauann@example.test',name:'Kauann Pires'};
const ana={username:'asilva@example.test',name:'Ana Silva'};
const ana2={username:'asouza@example.test',name:'Ana Souza'};
const accounts=[kau,mar,ana,ana2];
const sentAt='2026-12-11T01:00:00.000Z'; // quinta, 22h no Brasil
const parse=(transcript,opts={})=>parseVoiceTaskIntent({transcript,accounts,sentAt,...opts});

test('atribui o pedido a Marilene, guarda o texto e calcula sexta a partir do áudio',()=>{
  const original='Uma tarefa pra Marilene. Confere com o hotel de Campinas se o café está incluído e me dá um retorno até sexta.';
  const r=parse(original);
  assert.equal(r.status,'create');
  assert.equal(r.assigneeUsername,mar.username);
  assert.equal(r.dueOn,'2026-12-11');
  assert.equal(r.transcript,original);
  assert.equal(r.description,original.slice(original.indexOf('Confere')));
});
test('nomes em outros formatos dependem da grafia aprovada e da conta habilitada',()=>{
  for(const text of ['Kauan, faz um orçamento para o hotel.', 'Kauann faça o orçamento para o hotel', 'Oi pessoal, uma tarefa pro Kauan: Envie o orçamento.']){
    assert.equal(parse(text).assigneeUsername,kau.username);
  }
  assert.equal(parse('Uma tarefa para Cacá: ligar para o hotel.',{accounts:[{...kau,aliases:['Cacá']}]}).assigneeUsername,kau.username);
  assert.equal(parse('Uma tarefa para Maria: ligar para o hotel.',{accounts:[{name:'Maria',username:'m',active:false}]}).status,'review');
});
test('distingue primeiro nome ambíguo, sobrenome completo e nome que só parece conhecido',()=>{
  assert.equal(parse('Uma tarefa para Ana. Falar com o hotel.').status,'review');
  assert.equal(parse('Uma tarefa para Ana Souza. Falar com o hotel.').assigneeUsername,ana2.username);
  assert.equal(parse('Uma tarefa para Marilene Pereira falar com o hotel.').status,'review');
  assert.equal(parse('Uma tarefa para Marília ligar para o hotel.').status,'review');
  assert.equal(parse('Uma tarefa pra Marilene ligar para o hotel.').status,'create');
});
test('menções, citações, comandos negados e comentários não geram tarefa',()=>{
  for(const t of ['A Marilene já falou com o hotel?', 'O cliente disse Kauan faz o orçamento','Se eu disser uma tarefa para Ana, o que ocorre?', 'Não crie uma tarefa para Kauann.', 'Kauann, faz tempo que o cliente saiu.', 'Opa, bom dia!', 'Kauan faz ideia de quando chega?', 'Não, Kauann, faz isso depois.']){
    assert.equal(parse(t).status,'ignore',t);
  }
});
test('deixa pedidos incompletos ou misturando responsáveis para revisão',()=>{
  for(const t of ['Uma tarefa para Marilene.','Kauann, faz isso aí.','Uma tarefa pra Marilene: organizar o hotel; outra tarefa pra Kauann: revisar o contrato.','Uma tarefa pra Ana Silva e Ana Souza: conferir o horário.','Uma tarefa pra Marilene: já foi concluída?', 'Uma tarefa pra Marilene: ligar para o hotel, quer dizer, pra Ana.']){
    assert.equal(parse(t).status,'review',t);
  }
});
test('guarda a data do evento no texto e só preenche data-limite explícita',()=>{
  assert.equal(parse('Uma tarefa pra Marilene: confirmar a reserva do hotel para sexta.').dueOn,null);
  assert.equal(parse('Uma tarefa pra Marilene: confirmar a reserva até amanhã.').dueOn,'2026-12-11');
  assert.equal(parse('Uma tarefa pra Marilene: ligar para o hotel até 20/12/2026.').dueOn,'2026-12-20');
  for(const deadline of ['sexta ou sábado','32/12','31/02/2027','o dia vinte e dois','às 17h','03/01/26']){
    assert.equal(parse('Uma tarefa pra Marilene: conferir a reserva até '+deadline).status,'review',deadline);
  }
  assert.equal(parse('Uma tarefa pra Marilene: confirmar a reserva até amanhã.',{sentAt:null}).status,'review');
});
test('nomes de pessoas mencionadas no corpo não substituem o destinatário e não corta detalhes',()=>{
  const transcript='Uma tarefa para Marilene: fale com o Kauann sobre a reserva. '+('Confirme com o hotel as acomodações. '.repeat(20));
  const r=parse(transcript);
  assert.equal(r.assigneeUsername,mar.username);
  assert.ok(r.title.length<=200);
  assert.equal(r.transcript,transcript);
  assert.ok(r.description.length>200);
});
