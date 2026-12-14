import { readFileSync } from 'node:fs'

export function loadKnowledge(file = process.env.APITINHO_BRIEFING) {
  const site = JSON.parse(readFileSync(new URL('./knowledge.json', import.meta.url),'utf8'))
  if (!file) return site
  const extra = JSON.parse(readFileSync(file,'utf8'))
  if (!Array.isArray(extra) || extra.length > 24 || extra.some(item =>
    !item || typeof item.tema !== 'string' || typeof item.resumo !== 'string' ||
    item.resumo.length > 850 || item.tema.length > 120 ||
    /(?:NPS|ROAS|\bR\$|\d\s*%|sk-proj-|https?:\/\/)/i.test(item.resumo))) {
    throw Error('Base institucional de atendimento inválida.')
  }
  return site.concat(extra.map(({tema,resumo})=>({tema,resumo})))
}
