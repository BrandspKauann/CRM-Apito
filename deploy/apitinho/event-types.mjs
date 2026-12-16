// IDs dos valores do campo "Tipo de evento" já importados da Kommo na Apito.
// Os títulos são usados na proposta. Uma categoria pode agrupar vários títulos.
const types = [
  [1449143, 'Corporativo', [
    'Evento corporativo', 'Confraternização corporativa', 'Convenção', 'Convenção de vendas',
    'Encontro de líderes', 'Aniversário da empresa', 'Congresso', 'Reunião corporativa', 'Seminário'
  ]],
  [1449141, 'Casamento', ['Casamento']],
  [1449149, 'Festa', [
    'Festa', 'Festa particular', 'Aniversário', 'Formatura', 'Bodas', 'Noivado',
    'Confraternização familiar', 'Festa de fim de ano', 'Batizado', 'Chá de bebê'
  ]],
  [1449145, 'Debutante', ['Festa de 15 anos']],
  [1449147, 'Dinâmica / Team Building', ['Integração de equipes', 'Dinâmica de grupo']],
  [1445325, 'Treinamentos', ['Treinamento corporativo']],
  [1449155, 'Workshop / Cursos', ['Workshop', 'Workshop de liderança', 'Curso']],
  [1449153, 'Palestras', ['Palestra']],
  [1449139, 'Ativações / Experiências', ['Ativação de marca', 'Lançamento de produto', 'Experiência de marca']],
  [1464731, 'Prefeitura e Orgãos Públicos', ['Evento público']],
  [1449151, 'Gravação de Samba e Jingle', ['Gravação musical']],
  [1455787, 'Frete', ['Frete']],
  [1464733, 'Outro', ['Festival', 'Evento cultural', 'Carnaval', 'Evento esportivo']]
]
const fold = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()
const titles = new Map()
for (const [tipoEventoId, tipoEvento, names] of types) {
  for (const evento of names) titles.set(fold(evento), { evento, tipoEvento, tipoEventoId })
}
export const occasions = ['manter','esclarecer', ...Array.from(titles.values(), v => v.evento)]
export const occasionGuide = [
  'Classifique semanticamente a ocasião em ocasiao usando as mensagens novas em conjunto com o contexto do mesmo evento.',
  'Em dados.evento guarde o trecho exato da mensagem nova que comprova a escolha ou correção. Use manter e trecho vazio quando nada mudou, inclusive em dúvidas, hipóteses e exemplos.',
  'Use esclarecer quando a ocasião informada for vaga, contraditória ou não couber na lista. Não presuma que uma atração, uma data, um local ou um produto seja a ocasião.',
  'Fim de ano da firma é Confraternização corporativa. Reunir vendedores em encontro comercial é Convenção de vendas. Unir os funcionários é Integração de equipes se ainda não há ocasião mais específica.',
  'Preserve a ocasião principal quando a pessoa detalhar o objetivo ou a atração. Exemplo: uma dinâmica de bateria em uma convenção de vendas continua sendo Convenção de vendas.',
  'Se houver correção, use a ocasião mais recente afirmada pelo cliente. Não use opções descartadas nem deduza empresa pelo serviço.'
].join(' ')

// Perfis antigos e chamadas sem o campo semântico precisam da mesma lista fechada.
function legacyTitle(value) {
  const s = fold(value)
  if (titles.has(s)) return s
  if (!s || /\b(nao|talvez|ou|exemplo|indefinido|a definir|a confirmar)\b/.test(s) || /\?/.test(value)) return ''
  const company = /\b(empresa|firma|companhia|corporativ[ao]|empresarial|funcionarios|colaboradores|equipe|time)\b/.test(s)
  const yearEnd = /\b(fim|final|encerramento) (do |de )?ano\b/.test(s)
  if (/\baniversario de casamento\b/.test(s)) return 'bodas'
  if (/\b(bodas|noivado|formatura|batizado)\b/.test(s)) return s.match(/\b(bodas|noivado|formatura|batizado)\b/)[1]
  if (/\b(casamento|casar|casamos|matrimonio|casorio)\b/.test(s)) return 'casamento'
  if (/\b(debutante|festa de 15 anos)\b/.test(s)) return 'festa de 15 anos'
  if (/\baniversario\b/.test(s)) return company ? 'aniversario da empresa' : 'aniversario'
  if (/\b(convencao|encontro|reuniao)\b.*\b(vendas|vendedores|comercial|representantes comerciais)\b/.test(s)) return 'convencao de vendas'
  if (/\bconvencao\b/.test(s)) return 'convencao'
  if (/\bcongresso\b/.test(s)) return 'congresso'
  if (company && (yearEnd || /\b(confraternizacao|confraternizar|festa|celebracao)\b/.test(s))) return 'confraternizacao corporativa'
  if (/\b(familia|familiar)\b/.test(s)) return 'confraternizacao familiar'
  if (yearEnd) return 'festa de fim de ano'
  if (/\b(integrar|unir|aproximar|integracao)\b.*\b(equipes?|times?|funcionarios|colaboradores|pessoal)\b/.test(s) || /^(integracao|team building)$/.test(s)) return 'integracao de equipes'
  if (/^(corporativo|empresarial)$/.test(s) || (company && /\bevento\b/.test(s))) return 'evento corporativo'
  if (/^(treinamento|treinamentos)$/.test(s)) return 'treinamento corporativo'
  if (s==='debutante') return 'festa de 15 anos'
  return ''
}
export function classifyEvent(value, semantic) {
  // A categoria ampla não deve apagar uma ocasião específica já identificável.
  let key = semantic === undefined ? legacyTitle(value) : fold(semantic)
  if (key === 'evento corporativo' || key === 'festa') {
    const specific = legacyTitle(value)
    if (specific) key = specific
  }
  const entry = titles.get(key)
  return entry ? {...entry} : {evento:'', tipoEvento:'', tipoEventoId:null}
}
export function proposalTitle(profile) {
  const {evento} = classifyEvent(profile.evento)
  if (!evento) throw new Error('Confirme a ocasião antes de gerar a proposta')
  return evento
}
