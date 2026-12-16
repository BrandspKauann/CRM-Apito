import prices from './prices.json' with {type:'json'}

// Keep "+" significant: the two Dynamics have different prices.
const key = text => String(text||'').normalize('NFD').replace(/\p{M}/gu,'')
  .toLowerCase().replace(/[^a-z0-9+]+/g,' ').trim()
const products = new Map(Object.keys(prices).map(name=>[key(name),name]))
function register(product, choices) {
  if(!Object.hasOwn(prices,product)) throw Error('Produto sem preço: '+product)
  for(const choice of choices)products.set(key(choice),product)
}
register('Trein. Dinâmica',[
  'dinâmica','team building','team building musical','dinâmica com bateria','dinâmica de bateria',
  'dinâmica de grupo','dinâmica com escola de samba','dinâmica com bateria de escola de samba',
  'team building com bateria de escola de samba','team building com bateria','treinamento com bateria'
])
register('Trein. Dinâmica +',['dinâmica +','dinâmica+','dinâmica com bateria +','dinâmica com bateria+'])
register('Trein. Palestra',['palestra','palestra motivacional','palestra seja o mestre da sua vida','palestra com música'])
register('Batucada',['show de batucada'])

export const formatMenu = 'Quero acertar o formato com você! Está pensando em Batucada, Grupo de Samba, Banda Completa, Palestra ou Dinâmica com bateria?'
export const formatOptions = ['Batucada','Grupo de Samba','Banda Completa','Palestra','Dinâmica com bateria']
export const selections = [...Object.keys(prices),'manter','esclarecer','recusado','fora_catalogo','duvida']

// The model interprets meaning. Only product identifiers cross into pricing.
// A literal phrase supports the decision against the customer's current turn,
// but does not have to match any commercial name or synonym.
export const selectionGuide = [
  'Decida selecao pelo sentido da conversa em português brasileiro, considerando linguagem informal, erros de transcrição, correções, referências ao que foi dito, a ordem das opções e mensagens em sequência. Não espere palavras-chave.',
  'Use um produto do catálogo apenas quando o cliente escolheu ou pediu orçamento para aquele formato. Em dados.servico copie o trecho literal da nova mensagem que sustenta a escolha, mesmo se for uma paráfrase, pronome ou número. Por exemplo, se o cliente aponta a opção anterior, o trecho é o que ele disse agora, nunca o nome copiado da sua pergunta. Ao mudar de ideia, vale a última decisão explícita.',
  'Trein. Dinâmica é a vivência participativa de bateria, inclusive quando as pessoas descrevem querer aprender a tocar juntas ou escolhem a dinâmica sugerida. Trein. Dinâmica + só quando a versão Plus for escolhida expressamente. Trein. Palestra é a palestra. Um show de bateria para assistir não é uma dinâmica. Batucada, Folião, Passistas e Estandarte são formações distintas. Não deduza a formação de um show genérico. Considere as referências de produtos. Nunca converta DJ ou outra atração sem preço em uma atração diferente.',
  'Use manter quando o assunto é outro ou a pessoa só completa dados do evento. Uma resposta sobre equipamento de som altera som, não o produto principal. Sonorização só é produto principal se o pedido for exclusivamente de som.',
  'Use duvida para perguntas exploratórias sem escolha. Use recusado se rejeitar a escolha sem substituí-la. Use fora_catalogo se pedir produto sem correspondente. Use esclarecer se houver alternativas, ambiguidade, múltiplos produtos principais ou uma escolha indefinida.',
  'Em esclarecer, escreva em perguntaFormato uma única pergunta breve e acolhedora que resolva a distinção que falta, sem repetir menus ou informações já respondidas. Não escreva preços, contatos, nomes de pessoas nem promessas. Nos demais casos use string vazia.',
].join('\n')

// Compatibility with old stored labels and unambiguous direct replies, including
// when the model extracts the entire utterance. Never match arbitrary substrings.
export function serviceName(text){
  if(!text || text.includes('?'))return ''
  const choice=key(text)
    .replace(/^(?:sim |por favor )?(?:(?:eu |nos |a gente )?(?:quero contratar|quero fazer|quero trocar para|quero|queria|queremos|prefiro|preferimos|gostaria de|vou querer|pode ser|escolho|escolhi|vamos de|vou de|tenho interesse em|tenho interesse na) )?(?:um |uma |a |o )?/,'')
    .replace(/ (?:por favor|por gentileza|mesmo|sim)$/,'')
  return products.get(choice)||''
}
export function displayService(product){
  if(product==='Trein. Dinâmica')return 'Dinâmica com bateria'
  if(product==='Trein. Dinâmica +')return 'Dinâmica +'
  if(product==='Trein. Palestra')return 'Palestra'
  return product
}

export function resolveService(result, incoming, ordinal, prior) {
  const decision=result.selecao
  const raw=incoming.join(' ')
  const literal=key(result.dados.servico)
  const evidence=literal.length>0 && (' '+key(raw)+' ').includes(' '+literal+' ')
  const direct=serviceName(raw)
  if(ordinal)return {choice:ordinal}
  if(decision==='duvida')return {status:'duvida'}
  if(['esclarecer','recusado','fora_catalogo'].includes(decision))return {status:decision}
  if(result.intencao==='duvida'&&!direct)return {status:'duvida'}
  // An isolated confirmation of a different detail cannot select a product.
  const vague=/^(?:sim|sim quero|quero|isso|isso mesmo|ok|claro|pode|pode ser|essa|esse|nao|certo|beleza|aham|ta bom)$/
  if(vague.test(key(raw)))return prior.pendente==='servico'?{status:'esclarecer'}:{}
  if(direct && !(direct==='Sonorização' && (prior.servico || prior.pendente==='infraestrutura')))return {choice:displayService(direct)}
  if(decision==='manter')return {}
  if(!Object.hasOwn(prices,decision) || !evidence || vague.test(literal))return {status:'esclarecer'}
  if(prior.pendente==='infraestrutura' && (decision==='Sonorização' ||
    (result.dados.infraestrutura && key(result.dados.infraestrutura)===literal)))return {}
  return {choice:displayService(decision)}
}
