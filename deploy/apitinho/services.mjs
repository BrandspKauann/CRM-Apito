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

export const selections = [...Object.keys(prices),'manter','esclarecer','recusado','fora_catalogo','duvida']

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
