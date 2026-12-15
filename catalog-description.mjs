import {DOMParser} from '@xmldom/xmldom';

// Decode entities as a single text node. Never parse imported tags as XML.
function decode(value) {
  if (!value.includes('&')) return value;
  const text = value.replace(/&amp;(?=(?:#\w+|[a-z]+);)/gi, '&')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const parser = new DOMParser({onError() {}});
  return parser.parseFromString('<p>' + text + '</p>', 'text/html').documentElement.textContent;
}

export function catalogDescription(value) {
  if (typeof value !== 'string') return '';
  return decode(value).normalize('NFC')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(script|style|template|head|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<([a-z][\w:-]*)\b[^>]*\s(?:hidden\b|aria-hidden=["']true["']|style\s*=\s*["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden))[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<\/?(?:br|p|div|ul|ol|li|tr|h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u200b-\u200f\ufeff]/g, '')
    .replace(/\r\n?|\t+/g, '\n').replace(/\p{Zs}+/gu, ' ')
    // Imported lists often lost their line breaks. Leave model numbers,
    // prices, dimensions, times and quantities embedded in prose intact.
    .replace(/(?<=\p{Lu}): *(?=\p{L}|\d|- )/gu, ':\n')
    .replace(/(?<=\p{Ll}):(?=\p{Lu}|\d+ )/gu, ':\n')
    .replace(/(?<=\p{L}[.;])(?=\p{Lu}\p{Ll}|[AO] |- |\* |\d+ )/gu, '\n')
    .replace(/(?<=;)(?=\d+ - )/g, '\n')
    .replace(/(?<=\S)(?=• )/g, '\n')
    .replace(/(?<=[\p{Ll})])(?=- |\p{Lu}{3,}|[AO] |Van[.\d]|Observação|Necessário|Orçamentos|Sistema|Diária|Distribuição|Edição|Formato|Para |Já |Investimento|Descrição|Caracteristicas|Técido)/gu, '\n')
    .replace(/(?<=\p{Lu}{3})(?<!QSC)(?=\p{Lu}\p{Ll}{2,})/gu, '\n')
    .replace(/(?<=\d)(?=SISTEMA |Locações)/g, '\n')
    .replace(/(?<=[\p{Ll})])(?<!\d[xX])(?=\d{1,3} (?:- )?\p{L})/gu, '\n')
    .replace(/(?<=(?<!\p{L})(?:PA|RL|LED|ÁUDIO|SONORIZAÇÃO|MONITOR|PALCO|VISUAL|FRETE|EQUIPE TÉCNICA|INTEGRANTES|FOTOGRAFO|VÍDEOMAKER))(?=\d+ )/gu, '\n')
    .replace(/(?<=\b(?:Produtor|Bandeira)) +(?=\d+ \p{Lu})/gu, '\n')
    .replace(/(?<=\bCOCKTAILS|CLÁSSICOS)(?=\p{Lu})/gu, '\n')
    .replace(/(?<=[\p{Ll}\d])(?=Aperol |Kir |Jack |Especiarias |Vodka |Cachaça |Rum |Os coquetéis)/gu, '\n')
    .replace(/ *\n[ \n]*/g, '\n').trim().slice(0, 3200).toWellFormed();
}
