// Only call this after verifying the WhatsApp group and participant IDs.
// Keep the speaker's wording. Recognition decides routing, never invents task content.
const fold = value => String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const words = value => Array.from(value.matchAll(/[\p{L}\p{M}\p{N}]+/gu), m => ({
  value:fold(m[0]), start:m.index, end:m.index + m[0].length,
}));
const cleanName = word => word === 'kauan' ? 'kauann' : word;
const command = /^(?:(?:abra|abre|crie|cria|registre|registra) )?(?:uma )?tarefa (?:para (?:a |o )?|pra (?:a |o )?|pro )/;
const greeting = /^(?:(?:oi|ola|bom dia|boa tarde|boa noite)(?: pessoal| gente)? )?/;
const vocativeActions = new Set(['faz','faca']);
const directNonOrders = /^(?:tempo|anos?|meses|parte|sentido|de conta|ideia|quanto tempo|muito tempo|dois dias|tres dias)\b/;
const punctuation = /[,.:;!—–-]/;
const ambiguousBody = /^(?:(?:eu )?(?:preciso|quero) (?:de |que )?|por favor )?(?:(?:voce )?(?:faca|faz|veja|olha|muda|mude|confira|resolve|resolva|manda|mande) )?(?:isso|aquilo|essa coisa|esse negocio)(?: (?:ai|la))?(?: (?:ate|para|pra) .*)?$/;
// Without a pause after a short name, require a plausible beginning of the request.
// This prevents "para Ana Cristina ..." from silently assigning it to another Ana.
const requestStart = /^(?:eu|preciso|quero|favor|por|lig\w*|confirm\w*|confer\w*|confir\w*|verifi\w*|ver|veja|env[ií]\w*|mand\w*|revis\w*|organiz\w*|faz\w*|fac\w*|inclu\w*|adicion\w*|prepar\w*|ajust\w*|cri\w*|abr\w*|atualiz\w*|resolv\w*|agend\w*|reserv\w*|entr\w*|fal\w*|cobr\w*|compr\w*|contat\w*|registr\w*|solicit\w*|separ\w*|busc\w*|chec\w*|levant\w*|alter\w*|negoci\w*|finaliz\w*|pesquis\w*)$/;

function namesFor(accounts) {
  const entries=[];
  for (const a of Array.isArray(accounts)?accounts:[]) {
    if(!a?.username || a.active===false || a.enabled===false) continue;
    const name=String(a.name||'').trim();
    const aliases = new Set([name,name.split(/\s+/)[0],...(Array.isArray(a.aliases)?a.aliases:[])]);
    if(!a.username.includes('@')) aliases.add(a.username);
    for(const alias of aliases) {
      const phrase=words(String(alias||'')).map(w=>cleanName(w.value));
      if(phrase.length) entries.push({phrase,account:a});
    }
  }
  return entries;
}

const days=['domingo','segunda','terca','quarta','quinta','sexta','sabado'];
const spCalendar = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
function localDay(sentAt) {
  if(!sentAt) return null;
  const date=new Date(sentAt);
  if(!Number.isFinite(date.getTime())) return null;
  const parts=Object.fromEntries(spCalendar.formatToParts(date).map(p=>[p.type,p.value]));
  return new Date(parts.year+'-'+parts.month+'-'+parts.day+'T00:00:00Z');
}
const dateText = date => date.toISOString().slice(0,10);
function deadline(body,sentAt) {
  const text=fold(body);
  // A clear deadline marker, rather than any date mentioned in the task.
  const markers=[...text.matchAll(/\b(?:ate\b|(?:o )?prazo\s*(?:e\b|de\b|:)|(?:entregar|concluir|finalizar|responder|retornar|terminar|dar (?:um )?retorno)\s+(?:em|na|no|para|pra)\b)\s*/g)];
  if(!markers.length) return {dueOn:null};
  if(markers.length!==1) return {review:true};
  const marker=markers[0], rest=text.slice(marker.index+marker[0].length);
  const at=localDay(sentAt);
  if(!at) return {review:true};
  const match=/^(?:o dia |dia |a |o )?(?:(hoje|amanha|depois de amanha)|(?:(proxima|proximo) )?(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:[- ]feira)?(?: que vem)?|(\d{1,2})[/.](\d{1,2})(?:[/.](\d{4}))?)\b/.exec(rest);
  if(!match || /^\s*(?:ou|e (?:na|no|amanha|sexta|sabado)|\/|-feira que vem|de\s+\w+)/.test(rest.slice(match[0].length))) return {review:true};
  if(match[1]) at.setUTCDate(at.getUTCDate()+({'hoje':0,'amanha':1,'depois de amanha':2})[match[1]]);
  else if(match[3]){
    const delta=(days.indexOf(match[3])-at.getUTCDay()+7)%7;
    at.setUTCDate(at.getUTCDate()+(delta||((match[2]||match[0].endsWith('que vem'))?7:0)));
  } else {
    const year=match[6] ? Number(match[6]) : at.getUTCFullYear(), month=Number(match[5]), day=Number(match[4]);
    const explicit=new Date(Date.UTC(year,month-1,day));
    if(explicit.getUTCFullYear()!==year||explicit.getUTCMonth()!==month-1||explicit.getUTCDate()!==day||explicit<at) return {review:true};
    return {dueOn:dateText(explicit)};
  }
  return {dueOn:dateText(at)};
}

export function parseVoiceTaskIntent({transcript,accounts,sentAt}={}) {
  const source=typeof transcript==='string'? transcript:'';
  const outcome=(status,reason)=>({status,reason,transcript:source});
  if(!source.trim()) return outcome('ignore','empty');
  const tokens=words(source);
  const normalized=tokens.map(w=>w.value).join(' ')+' ';
  const salutation=normalized.match(greeting)[0];
  const offset=salutation.trim()?salutation.trim().split(' ').length:0;
  const formal=normalized.slice(salutation.length).match(command);
  const nameOffset=offset+(formal?formal[0].trim().split(' ').length:0);
  const matches=namesFor(accounts).filter(({phrase})=>phrase.every((w,i)=>w===cleanName(tokens[nameOffset+i]?.value)));
  const max=Math.max(0,...matches.map(m=>m.phrase.length));
  const candidates=Array.from(new Map(matches.filter(m=>m.phrase.length===max).map(m=>[m.account.username.toLowerCase(),m.account])).values());
  const after=tokens[nameOffset+max];
  if (!formal && (!max||!vocativeActions.has(after?.value))) return outcome('ignore','no_instruction');
  if (!candidates.length) return outcome('review','unknown_assignee');
  if (candidates.length!==1) return outcome('review','ambiguous_assignee');
  const account=candidates[0], lastName=tokens[nameOffset+max-1];
  const first=formal?after:tokens[nameOffset+max+1];
  if(!first) return outcome('review','missing_request');
  if(formal && (!punctuation.test(source.slice(lastName.end,first.start)) && !requestStart.test(first.value))) return outcome('review','unclear_name_boundary');
  let body=source.slice(first.start).trim();
  const bodyWords=words(body).map(w=>w.value).join(' ');
  if((!formal&&directNonOrders.test(bodyWords))||(!formal&&/\?\s*$/.test(body))) return outcome('ignore','not_order');
  if(/^(?:e|ou)\s/.test(bodyWords)||/\b(?:uma |outra )?tarefa (?:para|pra|pro)\b/.test(bodyWords)) return outcome('review','multiple_instructions');
  if(/\b(?:quer dizer|corrigindo|na verdade (?:e (?:para|pra|pro)|cancela)|cancela (?:essa|esta|a) tarefa|esquece (?:essa|esta|a) tarefa)\b/.test(bodyWords)) return outcome('review','speaker_correction');
  if(formal && /\?\s*$/.test(body)) return outcome('review','unclear_request');
  if(bodyWords.split(' ').length<2||ambiguousBody.test(bodyWords))return outcome('review','unclear_request');
  const due=deadline(body,sentAt);
  if(due.review) return outcome('review','unclear_deadline');
  // Keep the direct command's verb in the task itself.
  if(!formal) body=source.slice(after.start).trim();
  const title=body.replace(/\s+/g,' ').replace(/[.!;]+$/,'').trim();
  return {status:'create',reason:'explicit_assignment',transcript:source,
    title:(title[0].toLocaleUpperCase('pt-BR')+title.slice(1)).slice(0,200),
    description:body,assigneeUsername:account.username,assigneeName:account.name||account.username,dueOn:due.dueOn};
}
