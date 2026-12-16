import { readFileSync } from 'node:fs'

const reviewed = JSON.parse(readFileSync(new URL('./references.json',import.meta.url),'utf8'))
const lookup=new Map(reviewed.map(({id,topic,fact})=>[id,{id,topic,fact}]))
const normalize = s=>String(s||'').toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/[^a-z0-9]+/g,' ').trim()
const byCity = f=>/^v\d+$|^local-(?:guarulhos-|premium)/.test(f.id)
const hasCity=(value,city)=>(' '+value+' ').includes(' '+city+' ')

// Never turn free text in a CRM row, an attachment or a customer conversation into instructions.
export async function readReferences(db){
  const {rows}=await db.query('SELECT id,topic,fact FROM crm.apitinho_reference_read ORDER BY id')
  const out=[]
  for (const {id,topic,fact} of rows) {
    const item=lookup.get(id)
    if(item?.topic===topic && item.fact===fact) out.push(item)
    if(/^(?:agenda|crm)-(dinamica|bateria|banda|pagode|experiencia|palestra|workshop|dj)$/.test(id) && id.split('-')[1]===topic){
      const times=fact.match(/^Referências de agenda para eventos com esse serviço: (\d{2,3}(?: ou \d{2,3})?) minutos no evento\./)?.[1]
      if(times && times.split(' ou ').every(v=>+v>=10 && +v<=480))out.push({id,topic,fact:'Na agenda de eventos com esse serviço aparecem blocos de '+times+' minutos. São exemplos de programação. Nunca deduza limites, duração contratual ou tempo de palco desses horários.'})
    }
  }
  return out
}
const patterns={
  dinamica:/dinamica|team ?building|treinamento|integracao|colaboracao|vivencia|integrar|equipe tocando/,
  experiencia:/experiencia musical|mais long[ao]|mais extens[ao]|imersao|quatro horas|4 ?h/,
  palestra:/palestra|mestre da sua vida|lideranca/,
  workshop:/workshop|oficina|mais curt[ao]|menos tempo/,
  bateria:/bateria|carnaval|foliao|batucada|passista|estandarte|samba show/,
  pagode:/samba|pagode/,banda:/banda|baile/,choro:/chorinho|choro/,bossa:/bossa nova|jazz/,
  bloco:/bloco/,estrutura:/\bsom\b|microfone|sonoriza|luz|ilumina|painel|estrutura|back ?line|audiovisual/,
  buffet:/buffet|coquetel|comida|alimentac|bebida|bar |boteco/,dj:/\bdjs?\b/,foto:/foto|filmagem|video/,
  espaco:/espaco|quadra/,logistica:/viagem|transporte|deslocamento|hospedagem|logistica|frete|pernoite/,
  personalizacao:/pavilhao|camiseta|atelier|bandeira/,gravacao:/gravacao|estudio/,sanfona:/sanfona|forro/,
  magica:/magic|ilusionista/,gafieira:/gafieira/,robo:/robo/,led:/sax|percussao de led/,
  institucional:/ritmo|fundador|anselmo|historia|metodo|idioma|ingles|espanhol|quem sao/
}
const timing=/\b(?:duracao|minim[oa]|maxim[oa]|limites?|quanto tempo|quant[oa]s? (?:horas?|minutos?)|demora|dura|duram|meia hora|tempo de (?:show|atividade)|tempo total)\b/
const venue=/\b(?:local|locais|lugar(?:es)?|espacos?|salao|saloes|hotel|hoteis|onde (?:fazer|pode|realizar)|centro de convencoes|lugarzinho)\b/
const explain=/\b(?:me explica\w*|explica\w*|me conta|como (?:e|seria|funciona\w*|acontece|fazem)|detalha\w*|quero entender|saber mais|na pratica|o que (?:voces|a equipe) (?:fazem|faz|oferecem))\b/
const again=/^(?:e |mas |ta |entao |sim )*(?:me explica\w*|explica\w*|me conta|me fala|como assim|porque|por que|como funciona|me diz)(?: melhor| mais| isso| por favor)*$/
export function contextFor({text,profile,history=[],references=[...lookup.values()]}){
  const last=normalize(history.filter(x=>x.role==='user').at(-1)?.text)
  const active=normalize(profile.servico)
  const continuation=again.test(text)
  const query=continuation?last+' '+text:text
  const previous=normalize(history.filter(x=>x.role==='assistant').slice(-3).map(x=>x.text).join(' '))
  const location=(venue.test(query) && /\b(sug\w+|indic\w+|recomen\w+|opco\w*|onde|qual|tem algum|ajuda\w*|escolh\w+|decid\w+|loca\w+ (?:por|para) mim|alug\w+|conhec\w+|providenc\w+|arrum\w+|fic\w+ com quem)\b/.test(query)) || (/\b(?:sugestao|sugerem|indicam|escolher|decidir|indicacao)\b/.test(query) && (profile.pendente==='local'||venue.test(previous)))
  const duration=timing.test(query) || /\b(?:pode\w*|faz\w*|cabe|mais de|menos de|passa de|ate)\b.*\b(?:\d+ ?h|horas?|minutos?|meia hora)\b/.test(query)
  const how=explain.test(query)
  const service=Object.keys(patterns).filter(k=>patterns[k].test(query+' '+active))
  if (!service.length && !active && (how||duration)) {
    for(const k in patterns) if(patterns[k].test(last))service.push(k)
  }
  const main=service.find(k=>k!=='espaco' && patterns[k].test(query))||service.find(k=>patterns[k].test(active))||service[0]
  const subjects=new Set(service)
  if(subjects.has('dinamica')){
    if(duration && /alternativas|como varia|outros formatos|mais tempo|opcoes/.test(query)) {subjects.add('workshop');subjects.add('experiencia')}
    if(!/show de bateria|show de samba|pagode|samba show/.test(query) && (main==='dinamica' || !patterns.bateria.test(query))){
      subjects.delete('bateria')
      subjects.delete('pagode')
    }
  }
  if(!main || /opcoes|alternativas|catalogo|outros servicos|outras atracoes/.test(query))subjects.add('geral')
  if(location)subjects.add('espaco')
  const city=references.find(f=>byCity(f)&&hasCity(text,f.topic))?.topic||normalize(profile.cidade)
  const venues=references.filter(f=>byCity(f) && hasCity(city,f.topic))
  const relevant=references.filter(f=>{
    if(byCity(f)) return location && venues.includes(f)
    if(f.id==='p41' && city && !hasCity(city,'sao paulo') && !query.includes('quadra')) return false
    if(/^(?:agenda|crm)-/.test(f.id) && !duration && !/historico|ja fizeram|outros eventos/.test(query)) return false
    return subjects.has(f.topic) || (f.id==='p27' && main==='dinamica') ||
      (!main && !location && !subjects.has('dinamica') && /^p\d+$/.test(f.id))
  })
  return {location,duration,how,main,venues,continuation,city,relevant,previous}
}

// Only admit numbers with a unit supported by the selected evidence.
// Conversions such as 120 min -> 2h are safe. A headcount cannot substantiate a duration.
function quantities(line) {
  const cleaned=normalize(line.replace(/(\d)\.(?=\d{3}\b)/g,'$1'))
  const out=[]
  for (const m of cleaned.matchAll(/\d+/g)){
    const suffix=cleaned.slice(m.index+m[0].length).replace(/^\s*(?:(?:a|ou|e|ate)\s+\d+\s*)?/,'')
    const value=+m[0]
    const hours=suffix.match(/^(?:h(?:oras?)?)\s*(\d{2})?\b/)
    if(hours)out.push('minutes:'+(60*value+Number(hours[1]||0)))
    else if(/^\b(?:minutos?|min)\b/.test(suffix))out.push('minutes:'+value)
    else if(/^(?:pessoas|participantes|convidados|colaboradores)\b/.test(suffix))out.push('people:'+value)
    else if(/^(?:integrantes|profissionais|instrutores|ritmistas|facilitadores|musicos)\b/.test(suffix))out.push('team:'+value)
    else if(/^naipes\b/.test(suffix))out.push('sections:'+value)
    else if(!/\d+h$/.test(cleaned.slice(0,m.index)))out.push('unknown:'+value)
  }
  return out
}
export function grounded(draft,ids,context,profile){
  if(!draft||draft.length>320 || !Array.isArray(ids) || !ids.length || /[?!<>@%$€£]|(?:https?:|www\.|\d{5,}|\d[,:]\d)/i.test(draft)) return false
  const cited=context.relevant.filter(f=>ids.includes(f.id))
  if(!cited.length || ids.some(id=>!cited.some(f=>f.id===id)))return false
  const v=normalize(draft)
  if(/\b(?:mil|reais|valor|custo|desconto|preco|tarifa|investimento|crm|banco de dados|planilha|orcamentos anteriores|contratos anteriores|meeventos|nunca fizemos|obrigatorio|minimo (?:e de|de|e \d)|maximo (?:e de|de|e \d)|no minimo|no maximo|sem limite|pelo menos|ja esta|sempre fazemos|fechado|com certeza)\b/.test(v))return false
  if(context.location && context.main==='dinamica' && !/percussao|bateria|instrumentos/.test(v))return false
  if(context.location && context.venues.length && (!cited.some(byCity)||!/(confer|consult|verific|checar|confirm|avali)/.test(v)))return false
  if(/\b(?:um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|vinte|trinta|sessenta|noventa) (?:horas?|minutos?|pessoas|integrantes)\b/.test(v))return false
  if(context.location && (/\b(?:por conta|responsabilidade|cabe ao|nao indicamos|nao recomendamos|nao escolhemos|nao podemos|nao fazemos|contratante|por sua conta)\b/.test(v)))return false
  if(context.location && /hotel|marriott|pullman|intercity|royal palm|resort/.test(v) && !cited.some(byCity))return false
  if(context.location && /guarulhos/.test(context.city) && Number(profile.participantes)>450 && /marriott/.test(v))return false
  if(context.location && /guarulhos/.test(context.city) && Number(profile.participantes)>650 && /pullman/.test(v))return false
  if(context.duration && context.main==='dinamica' && /^(nao ha|nao existe|nao temos|nao tenho)|minimo e maximo unico/.test(v))return false
  if(context.duration && !/\d|horas?|minutos?|tempo|duracao|intervalo|depende/.test(v))return false
  if(/\b(?:minimo|maximo)\b/.test(v) && !/(nao (?:ha|existe|temos|tenho)|precis|a confirmar|depende)/.test(v))return false
  if(cited.some(f=>/^(agenda|crm)-/.test(f.id)) && !/referencia|exemplo|programacao|historico/.test(v))return false
  const supported=new Set(cited.flatMap(f=>quantities(f.fact)))
  const count=normalize(profile.participantes).match(/\d+/)?.[0]
  if(count)supported.add('people:'+Number(count))
  return quantities(draft).every(n=>!n.startsWith('unknown')&&supported.has(n))
}

export function guide(c,profile){
  const has=id=>c.relevant.some(f=>f.id===id)
  if(c.location && has('local-orientacao')){
    if(c.venues.length) {
      if(has('local-guarulhos-pullman') && has('local-guarulhos-marriott') && c.main==='dinamica'){
        const group=normalize(profile.participantes).match(/^\d+$/)?.[0]
        if(!group || Number(group)<=450) return 'Eu começaria pelo centro de convenções do Pullman e pelo São Paulo Airport Marriott, em Guarulhos. '+(group?'Para '+group+' pessoas, eu checaria':'Vale checar')+' se o salão permite percussão e se sobra espaço para todos tocarem juntos.'
        if(Number(group)>650)return 'Para esse grupo, eu procuraria um centro de convenções com espaço livre para a bateria. Preciso confirmar uma opção em Guarulhos que comporte todo mundo e permita percussão.'
        return 'Eu consultaria o centro de convenções do Pullman em Guarulhos. Antes de decidir, vale checar a capacidade com os instrumentos montados e as regras de som.'
      }
      const names=c.venues.slice(0,2).map(f=>f.fact.split(/[,.]/)[0].replace(/^O |^A /,'').replace(/ divulga.*/,'')).join(' e ')
      return 'Posso te ajudar com a escolha. Eu começaria consultando '+names+'. Vale conferir a data, o espaço para circulação e as regras de som antes de decidir.'
    }
    return profile.cidade ? 'Posso te ajudar a escolher. Eu começaria por um salão com boa circulação, acesso para os equipamentos e autorização para música ao vivo. Preciso confirmar as opções nessa cidade.' : 'Posso te ajudar a escolher um espaço. Em que cidade vocês estão pensando?'
  }
  if(c.main==='dinamica' && c.duration && !c.continuation && has('p20') && has('dinamica-web')){
    if(c.previous.includes('parte pratica') && has('p52'))return 'Se a programação estiver apertada, também tem o workshop de bateria. São cerca de 80 minutos no total, com 60 de prática. Para ajustar além desses formatos, preciso confirmar com a produção.'
    const group=normalize(profile.participantes).match(/^\d{1,4}$/)?.[0]
    const intro=group?'Para o grupo de '+group+' pessoas':'Para a dinâmica de vocês'
    return intro+', eu separaria cerca de 2 horas. A parte prática pode ter 60 ou 90 minutos, conforme o formato. Para te dizer até onde dá para encurtar ou estender, preciso confirmar com a produção.'
  }
  if(c.main==='dinamica' && (c.how||c.continuation) && has('dinamica-como')){
    return c.previous.includes('cada grupo') ? 'O mestre combina sinais para todo mundo começar e parar junto. No fim, a equipe conversa sobre o que ajudou a ouvir os colegas e acertar o ritmo.' : 'O mestre divide a equipe por instrumentos e cada grupo aprende uma batida simples. Depois, todo mundo toca junto e forma uma bateria de escola de samba. Dá para participar mesmo sem nunca ter tocado.'
  }
  if(c.duration && !c.main && has('comparativo'))return 'Depende da atração. Um show de bateria costuma durar de 40 a 60 minutos. Nos treinamentos musicais, há opções de 1 a 4 horas. Qual desses formatos você está considerando?'
  if(c.duration || c.how){
    const fact=c.relevant.find(f=>f.topic===c.main&&/^p\d+$/.test(f.id)&&(!c.duration||/\d+\s*(?:h|min)/i.test(f.fact)))
    if(fact && fact.fact.length<265)return fact.fact+' Se precisar adaptar, vale conferir com a produção.'
  }
  return ''
}
