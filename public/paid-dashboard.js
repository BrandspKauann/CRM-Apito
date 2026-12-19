import {shift,platforms,format as fmt,summarize,series,complete,csvText,ratio} from './paid-metrics.js';

const labels={
  cost:'Investimento',clicks:'Cliques',impressions:'Impressões',conversions:'Conversões',interactions:'Interações',
  allConversions:'Todas as conversões',conversionValue:'Valor de conversão',allConversionValue:'Valor de todas as conversões',
  cpc:'CPC',cpm:'CPM',ctr:'CTR',cpa:'CPA',cpo:'Custo por oportunidade',cpl:'Custo por lead',cac:'Mídia por venda',
  conversionRate:'Taxa de conversão',winRate:'Leads em vendas',roas:'ROAS',cashRoas:'ROAS recebido',sales:'Valor vendido',received:'Recebido',
  sessions:'Sessões GA4',keyEvents:'Eventos principais',linkClicks:'Cliques no link',pending:'Em triagem',open:'Em aberto',pipeline:'Valor em aberto',
  opps:'Oportunidades',leads:'Leads',proposals:'Propostas',won:'Vendas',lost:'Perdas',overdue:'Retornos em atraso',coverage:'Rastreabilidade',
  closedSales:'Vendas no período',collected:'Recebimentos',budget:'Orçamento diário',totalBudget:'Orçamento total'
};
const names={SEARCH:'Pesquisa',DISPLAY:'Display',PERFORMANCE_MAX:'Performance Max',VIDEO:'Vídeo',DEMAND_GEN:'Geração de demanda',
  SHOPPING:'Shopping',DISCOVERY:'Discovery',MULTI_CHANNEL:'Multicanal',META:'Facebook e Instagram',
  ENABLED:'Ativa',PAUSED:'Pausada',REMOVED:'Removida',MAXIMIZE_CONVERSIONS:'Maximizar conversões',
  MAXIMIZE_CONVERSION_VALUE:'Maximizar valor das conversões',TARGET_CPA:'CPA desejado',TARGET_ROAS:'ROAS desejado',
  MANUAL_CPC:'CPC manual',TARGET_SPEND:'Maximizar cliques',MOBILE:'Celular',DESKTOP:'Computador',TABLET:'Tablet',CONNECTED_TV:'TV conectada',
  SEARCH_PARTNERS:'Parceiros de pesquisa',CONTENT:'Rede de Display',MIXED:'Rede mista',YOUTUBE_SEARCH:'Pesquisa no YouTube',YOUTUBE_WATCH:'YouTube',
  EXACT:'Exata',BROAD:'Ampla',PHRASE:'Frase',UNKNOWN:'Não identificado',OTHER:'Outros',UNSPECIFIED:'Não definido'};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const name=v=>esc(names[v]||v);
const stamp=d=>d.slice(8,10)+'/'+d.slice(5,7);
const fullDate=d=>new Date(d+'T12:00:00Z').toLocaleDateString('pt-BR',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).replaceAll(' de ',' ').replaceAll('.','');
const range=d=>d.start===d.end?fullDate(d.end):stamp(d.start)+' – '+fullDate(d.end);
const nowLocal=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
const accents=['#872040','#1b8074','#cf8a32','#576aaa','#844fa1','#617980','#b0506e'];
const svg=path=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+path+'</svg>';
const icons={
  refresh:svg('<path d="M20 10a8 8 0 1 0-2 7M20 4v6h-6"/>'),
  download:svg('<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>'),
  close:svg('<path d="m6 6 12 12M6 18 18 6"/>'),
  pie:svg('<path d="M10 3a9 9 0 1 0 11 11H10zM14 2v8h8a9 9 0 0 0-8-8Z"/>'),
  target:svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12l9-9m-3 0h3v3"/>'),
  chart:svg('<path d="M3 3v18h18M7 14l4-5 4 3 6-8M16 4h5v5"/>'),
  right:svg('<path d="M9 5l7 7-7 7"/>'),
  layers:svg('<path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>'),
  bolt:svg('<path d="M14 2 4 14h7l-1 8 10-12h-7z"/>'),
  pointer:svg('<path d="m8 8 14 6-6 2-2 6zM4 4l2 2m-4 5h2m7-9v2m-7 13 2-2m9-9 2-2"/>'),
};
const opt=(value,text,selected)=>'<option value="'+esc(value)+'"'+(value===selected?' selected':'')+'>'+esc(text)+'</option>';
const select=(id,label,options,selected)=>'<select class="pd-select" aria-label="'+esc(label)+'" data-select="'+id+'">'+options.map(([v,t])=>opt(v,t,selected)).join('')+'</select>';
const chip=(text,tone='')=>'<span class="pd-chip '+tone+'">'+esc(text)+'</span>';
const title=(icon,label,action='')=>'<div class="pd-heading"><h2>'+icon+esc(label)+'</h2>'+action+'</div>';
const dash=(key,t)=>'<div><span>'+labels[key]+'</span><b>'+fmt(t[key],key)+'</b></div>';
const delta=(key,v,p)=>{
  if(!Number.isFinite(v)||!Number.isFinite(p))return '';
  if(!p&&v)return chip('Antes '+fmt(0,key));
  if(!p&&!v)return chip('Sem variação');
  const pct=100*(v-p)/p;
  const change=Math.abs(pct)<0.05?0:pct;
  return chip((change>0?'↑ ':change<0?'↓ ':'')+Math.abs(change).toLocaleString('pt-BR',{maximumFractionDigits:1})+'%',
    !change||key==='cost'?'':change>0?'good':'bad');
};
const paths=(points)=>points.map(([x,y],i)=>(i?'L':'M')+x.toFixed(2)+' '+y.toFixed(2)).join(' ');
function spark(days,key,color){
  const values=days.map(x=>x[key]).filter(Number.isFinite);
  if(values.length<2||Math.max(...values)===Math.min(...values))return '';
  const max=Math.max(...values),min=Math.min(...values);
  const line=paths(values.map((v,i)=>[i*86/(values.length-1),27-23*(v-min)/(max-min)]));
  return `<svg class="pd-spark" viewBox="-1 0 88 32" aria-hidden="true"><defs><linearGradient id="shade-${key}" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".26"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><path fill="url(#shade-${key})" d="${line}L86 32H0Z"/><path fill="none" stroke="${color}" stroke-width="1.9" stroke-linejoin="round" d="${line}"/></svg>`;
}
const chartModes=[
  ['cost','opps','Investimento e oportunidades'],
  ['cost','leads','Investimento e leads'],
  ['clicks','conversions','Cliques e conversões'],
  ['impressions','clicks','Impressões e cliques'],
  ['sales','won','Valor vendido e vendas'],
  ['sessions','keyEvents','Sessões e eventos do GA4']
];
const ceilScale=n=>{
  const scale=Math.pow(10,Math.floor(Math.log10(Math.max(n,1))));
  return [1,1.2,1.6,2,2.4,3,4,5,6,8,10].map(v=>v*scale).find(v=>v>=n)||1;
};
const compact=n=>n.toLocaleString('pt-BR',{notation:'compact',maximumFractionDigits:1});
const displayAxis=(n,key)=>['cost','sales'].includes(key)?'R$ '+compact(n):compact(n);
function trend(days,mode,d){
  const [one,two]=chartModes[mode];
  const head=title(icons.chart,'Evolução diária',select('mode','Indicadores do gráfico',chartModes.map((x,i)=>[i,x[2]]),mode));
  const legend=`<div class="pd-legend"><span>${labels[one]}</span><span>${labels[two]}</span><small>${d.start===d.end?'7 dias até '+stamp(d.end):range(d)}</small></div>`;
  const a=days.map(x=>x[one]),b=days.map(x=>x[two]);
  if(![...a,...b].some(v=>v>0))return head+legend+'<p class="pd-no-chart">'+(a.some(Number.isFinite)||b.some(Number.isFinite)?'Nenhum resultado para esses indicadores no intervalo.':'Indicadores indisponíveis para esta seleção.')+'</p>';
  const max=ceilScale(Math.max(...a)),top=Math.max(4,Math.ceil(ceilScale(Math.max(...b))/4)*4);
  const count=days.length,spacing=720/count,bar=Math.min(spacing*.58,45);
  const x=i=>spacing*(i+.5);
  const bars=a.map((v,i)=>v>0?`<rect x="${x(i)-bar/2}" y="${180-180*v/max}" width="${bar}" height="${180*v/max}" rx="${Math.min(4,bar/2)}" fill="url(#pd-bar)"/>`:'').join('');
  const dots=b.flatMap((v,i)=>Number.isFinite(v)?[[x(i),180-180*v/top]]:[]);
  const line=dots.length?`<path d="${paths(dots)}" stroke="#138373" stroke-width="2.5" vector-effect="non-scaling-stroke" fill="none" stroke-linejoin="round"/>`:'';
  const axis=[4,3,2,1,0].map(i=>`<div class="pd-rule" style="top:${100-i*25}%"><span>${a.some(Number.isFinite)?displayAxis(max*i/4,one):''}</span><span>${b.some(Number.isFinite)?compact(top*i/4):''}</span></div>`).join('');
  const ticks=Array.from({length:Math.min(7,count)},(_,i)=>Math.round(i*(count-1)/Math.min(6,count-1))).map(i=>`<span style="left:${x(i)/7.2}%">${stamp(days[i].date)}</span>`).join('');
  const focus=days.map((row,i)=>`<button type="button" data-day="${i}" tabindex="${i===0?0:-1}" aria-label="${fullDate(row.date)}, ${labels[one]} ${fmt(row[one],one)}, ${labels[two]} ${fmt(row[two],two)}"></button>`).join('');
  return head+legend+`<div class="pd-plot" role="group" aria-label="Resultados diários. Use as setas para navegar">${axis}
    <svg viewBox="0 0 720 180" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="pd-bar" x2="0" y2="1"><stop stop-color="#85203f"/><stop offset="1" stop-color="#b74d6b"/></linearGradient></defs>${bars}${line}</svg>
    ${count<=31?dots.map(([px,py])=>`<i style="left:${px/7.2}%;top:${py/1.8}%"></i>`).join(''):''}
    <div class="pd-axis">${ticks}</div><div class="pd-hit">${focus}</div><div class="pd-tip" hidden></div></div>`;
}

function funnel(t,icon){
  const rows=[['leads','Leads recebidos'],['opps','Oportunidades'],['proposals','Com proposta'],['won','Vendas ganhas']];
  return title(icon,'Funil comercial')+`<div class="pd-stages">${rows.map(([k,text])=>`<div>
      <div><span>${text}</span><strong>${fmt(t[k])}${t.leads>0?'<small>'+fmt(ratio(t[k],t.leads,100),'ctr')+'</small>':''}</strong></div>
      <div class="pd-track"><i style="width:${ratio(t[k],t.leads,100)||0}%"></i></div>
    </div>`).join('')}</div>
    <div class="pd-stage-foot"><span>${fmt(t.open)} em aberto</span><b>${fmt(t.pipeline,'pipeline')}</b></div>
    ${t.pending>0?'<button type="button" class="pd-queue" data-nav="inbox">'+fmt(t.pending)+(t.pending===1?' lead aguarda':' leads aguardam')+' atendimento '+icons.right+'</button>':''}`;
}
function splitChart(stats){
  const sorted=stats.filter(x=>x.t.cost>0).sort((a,b)=>b.t.cost-a.t.cost);
  const shown=sorted.slice(0,4).map(x=>({name:x.c.name,n:x.t.cost,key:x.c.key}));
  if(sorted.length>4)shown.push({name:'Outras campanhas',n:sorted.slice(4).reduce((a,x)=>a+x.t.cost,0)});
  if(!shown.length)return '<p class="pd-empty">Sem investimento registrado nas fontes selecionadas.</p>';
  const total=shown.reduce((a,x)=>a+x.n,0);
  let base=0;
  const pie=shown.map(({n},i)=>{
    const s=100*n/total,a=base;
    base+=s;
    return `<circle cx="64" cy="64" r="53" fill="none" stroke="${accents[i]}" stroke-width="16" stroke-dasharray="${Math.max(0,s-(shown.length>1?0.55:0))} 100" stroke-dashoffset="${-a}" pathLength="100"/>`;
  });
  return `<div class="pd-split"><div class="pd-ring"><svg viewBox="0 0 128 128" aria-hidden="true">${pie.join('')}</svg><span><b>${sorted.length}</b>${sorted.length===1?'campanha':'campanhas'}</span></div>
    <div>${shown.map((item,i)=>`<button type="button" ${item.key?'data-detail="'+esc(item.key)+'"':'disabled'}><i style="background:${accents[i]}"></i><span>${esc(item.name)}</span><b>${fmt(item.n/total*100,'ctr')}</b></button>`).join('')}</div></div>`;
}
const columnGroups={
  'Comercial':['cost','conversions','leads','opps','cpo','proposals','won','sales','roas'],
  'Mídia':['cost','impressions','clicks','ctr','cpc','cpm','conversions','cpa'],
  'Qualidade':['leads','cpl','pending','open','lost','winRate','sessions','keyEvents'],
  'Financeiro':['cost','pipeline','sales','received','cac','roas','cashRoas']
};
const briefLabel={cpo:'Custo/oport.',cpl:'CPL',opps:'Oport.',sales:'Vendido',winRate:'Lead → venda',conversionValue:'Valor conv.',allConversionValue:'Valor total',conversions:'Conv. Ads',allConversions:'Todas conv.',keyEvents:'Eventos GA4'};
const td=(n,k)=>'<td data-stat="'+esc(briefLabel[k]||labels[k])+'">'+fmt(n,k)+'</td>';
function campaignName(c){
  return `<span class="pd-brand ${c.platform}">${c.platform==='google'?'<img src="/integration-icons/google-ads.svg" alt="">':c.platform==='meta'?'∞':esc(c.source[0])}</span><span class="pd-tag"><b>${esc(c.name)}</b><small>${esc(c.source)}${c.channel?' · '+name(c.channel):''}${c.status?' · <i data-status="'+esc(c.status)+'"></i>'+name(c.status):''}${!c.id?' · Sem vínculo':''}</small></span>`;
}
function table(stats,group,order,dir){
  // Preserve traffic-only rows in the GA4 view without filling the sales table with empty rows.
  const visible=stats.filter(({c,t})=>c.id||t.leads||t.closed||t.collected||group==='Qualidade');
  const hidden=visible.length>0?stats.length-visible.length:0;
  if(hidden)stats=visible;
  const keys=columnGroups[group];
  const header=(k,label)=>`<th aria-sort="${k===order?dir===1?'ascending':'descending':'none'}"><button type="button" data-sort="${k}" title="${labels[k]||'Campanha'}">${label} <span>${k===order?dir===1?'↑':'↓':'↕'}</span></button></th>`;
  return `<div class="pd-scroll" tabindex="0" role="region" aria-label="Indicadores das campanhas"><table class="pd-table">
    <thead><tr>${header('name','Campanha')}${keys.map(k=>header(k,briefLabel[k]||labels[k])).join('')}<th><span class="sr-only">Detalhes</span></th></tr></thead>
    <tbody>${stats.map(({c,t})=>`<tr data-detail="${esc(c.key)}"><td><button type="button" class="pd-row-link" aria-label="Detalhar ${esc(c.source+' '+c.name)}">${campaignName(c)}</button></td>
      ${keys.map(k=>td(t[k],k)).join('')}<td>${icons.right}</td></tr>`).join('')}</tbody></table>
    ${stats.length?'':'<p class="pd-empty">Nenhuma campanha com resultados neste período e seleção.</p>'}</div>
    ${hidden?'<div class="pd-extra"><button type="button" data-action="quality">Ver também as origens exclusivas do GA4 em Qualidade '+icons.right+'</button></div>':''}`;
}
function download(file,head,rows){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([csvText(head,rows)],{type:'text/csv;charset=utf-8'}));
  a.download=file+'.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),3000);
}
function notifications(sources,stats,t){
  const notes=[];
  const needs=stats.filter(x=>x.c.id&&x.t.cost>0&&x.t.leads===0).sort((a,b)=>b.t.cost-a.t.cost);
  if(t.overdue>0)notes.push(['Retomar negociações',fmt(t.overdue)+(t.overdue===1?' oportunidade':' oportunidades')+' com retorno em atraso.','deals']);
  if(t.leads>t.matched)notes.push(['Conferir a origem',fmt(t.leads-t.matched)+' de '+fmt(t.leads)+' '+(t.leads===1?'lead sem vínculo':'leads sem vínculo')+' com uma campanha.']);
  if(needs.length&&complete(sources.crm)&&complete(sources.kommo)){
    const amount=needs.reduce((a,x)=>a+x.t.cost,0);
    notes.push(['Checar o rastreamento',fmt(amount,'cost')+' em '+(needs.length===1?'uma campanha':needs.length+' campanhas')+' sem leads atribuídos. Confira as UTMs.']);
  }
  if(t.unpriced)notes.push(['Completar valores',fmt(t.unpriced)+(t.unpriced===1?' venda':' vendas')+' sem valor registrado.']);
  const ranked=stats.filter(x=>x.t.cpo>0).sort((a,b)=>a.t.cpo-b.t.cpo);
  if(ranked.length>1){
    const {c,t}=ranked[0];
    notes.push(['Menor custo por oportunidade',c.name+' · '+fmt(t.cpo,'cpo')+' por oportunidade ('+fmt(t.opps)+' no período).']);
  }
  if(t.pending>0)notes.push(['Revisar a triagem',fmt(t.pending)+' '+(t.pending===1?'lead aguarda':'leads aguardam')+' atendimento.','inbox']);
  const proposals=stats.find(x=>x.t.proposals>0&&x.t.open>0);
  if(proposals)notes.push(['Acompanhar propostas',proposals.c.name+' tem negociações em aberto.']);
  return notes.length?notes.slice(0,3).map(([heading,body,target])=>`<div class="pd-note"><i></i><div><strong>${heading}</strong><p>${esc(body)}</p></div>${target?'<button type="button" aria-label="'+heading+'" data-nav="'+target+'">'+icons.right+'</button>':''}</div>`).join(''):'<p class="pd-empty">Sem pendências identificadas nos dados disponíveis para esta seleção.</p>';
}
const breakdownNames={devices:'Dispositivos',networks:'Redes',hours:'Horários',groups:'Grupos',actions:'Conversões',keywords:'Palavras-chave',terms:'Termos de pesquisa'};
const weekdays=['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY','SUNDAY'];
const dayLabels=['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'];
const detailFields=group=>group==='actions'?['conversions','allConversions','conversionValue','allConversionValue']:['cost','impressions','clicks','ctr','cpc','conversions','cpa'];
function heatmap(section,field){
  const matrix=weekdays.map(()=>Array(8).fill(null));
  for(const row of section.rows){
    const weekday=weekdays.indexOf(row.day),h=Math.floor(row.hour/3);
    if(weekday===-1||!(h>=0&&h<8))continue;
    matrix[weekday][h]=(matrix[weekday][h]||0)+row[field];
  }
  const peak=Math.max(...matrix.flat(),0);
  const hours=matrix[0].map((_,i)=>String(3*i).padStart(2,'0')+'h');
  const cell=(value,i,j)=>{
    const v=peak&&value?value/peak:0;
    return `<td title="${dayLabels[i]} · ${hours[j]} a ${hours[j+1]||'24h'} · ${fmt(value,field)}"
      style="--amount:${v};color:${v>.6?'white':'#59233a'}">${fmt(value,field)}</td>`;
  };
  return `<div class="pd-heat-top">${select('heat','Indicador por horário',['cost','clicks','conversions','impressions'].map(k=>[k,labels[k]]),field)}
    <small>Totais a cada 3 horas, no fuso da conta de anúncios. Tons mais fortes indicam valores maiores.</small></div>
    <div class="pd-scroll" tabindex="0" role="region" aria-label="Por dia da semana e hora">
      <table class="pd-heat"><thead><tr><th>Início</th>${hours.map(h=>'<th>'+h+'</th>').join('')}</tr></thead>
      <tbody>${matrix.map((row,i)=>'<tr><th scope="row">'+dayLabels[i]+'</th>'+row.map((v,j)=>cell(v,i,j)).join('')+'</tr>').join('')}</tbody></table>
    </div>`;
}
function detailData(section,group,limit=12,heat='cost'){
  if(!section)return '';
  if(group==='hours'&&section.rows.length)return (section.note?'<p class="pd-notice">'+esc(section.note)+'</p>':'')+heatmap(section,heat);
  const stats=detailFields(group);
  const showBar=['devices','networks','groups'].includes(group);
  const total=section.rows.reduce((n,row)=>n+(row.cost||0),0);
  const rows=section.rows.slice(0,limit);
  return `${section.note?'<p class="pd-notice">'+esc(section.note)+'</p>':''}
    ${!rows.length?'<p class="pd-empty">Sem dados para este recorte.</p>':
    '<div class="pd-scroll"><table class="pd-table pd-detail-table"><thead><tr><th>'+breakdownNames[group]+'</th>'+stats.map(k=>'<th>'+(briefLabel[k]||labels[k])+'</th>').join('')+'</tr></thead><tbody>'+
    rows.map(r=>`<tr><td><b>${showBar?name(r.label):esc(r.label)}</b>${r.adGroup?'<small>'+esc(r.adGroup)+' · '+name(r.matchType)+'</small>':''}${showBar&&total?'<div class="pd-track"><i style="width:'+100*r.cost/total+'%"></i></div>':''}</td>${stats.map(k=>td(r[k],k)).join('')}</tr>`).join('')+'</tbody></table></div>'}
    ${limit<section.rows.length?'<button type="button" class="pd-action" data-action="more">Mostrar mais resultados</button>':''}`;
}

export function mount(host,{apiFetch,navigate,openDeal,filters,controls,glyph}){
  const icon=k=>icons[k]||glyph(k).outerHTML;
  let report,controller,detailAbort,disposed=false,applied='1',scope='all',pick='',mode=0,group='Comercial',order='cost',dir=-1;
  let stats=[],days=[],data,detailGroup,limit,heat='cost';
  const listeners=new AbortController();
  const on=(node,evt,cb)=>node.addEventListener(evt,cb,{signal:listeners.signal});
  const modal=document.createElement('dialog');
  modal.className='pd-modal';modal.setAttribute('aria-labelledby','pd-modal-label');
  document.body.append(modal);
  on(modal,'close',()=>detailAbort?.abort());
  const today=nowLocal();
  let end=shift(today,-1),start=end;
  const periods={'1':'Ontem','0':'Hoje','7':'Últimos 7 dias','30':'Últimos 30 dias','90':'Últimos 90 dias','180':'Últimos 180 dias'};
  const rangeLabel=()=>applied==='custom'?range({start,end}):periods[applied]+' · '+(start===end?fullDate(end):stamp(start)+' – '+stamp(end));
  function top(){
    controls.innerHTML=`<button type="button" class="pd-action" data-action="dates">${icon('calendar')} ${rangeLabel()} ${icon('chevron')}</button>
      <button type="button" class="pd-action primary" data-action="refresh">${icons.refresh}<span>Atualizar</span></button>`;
  }
  const close='<button type="button" class="pd-x" aria-label="Fechar" data-action="close">'+icons.close+'</button>';
  function dates(){
    modal.classList.add('compact');
    modal.innerHTML=`<div class="pd-modal-top"><h2 id="pd-modal-label">Período do painel</h2>${close}</div>
      <div class="pd-periods">${['1','0','7','30','90','180'].map(x=>`<button type="button" class="pd-action" data-days="${x}" aria-pressed="${applied===x}">${periods[x]}</button>`).join('')}</div>
      <form class="pd-dates"><label>De<input name="start" type="date" required min="2000-01-01" max="${nowLocal()}" value="${start}"></label>
      <label>Até<input name="end" type="date" required min="2000-01-01" max="${nowLocal()}" value="${end}"></label>
      <small>Até 180 dias. A comparação usa o período anterior de mesma duração.</small>
      <button type="submit" class="pd-action primary">Aplicar período</button></form>`;
    const form=modal.querySelector('form');
    form.onsubmit=event=>{
      event.preventDefault();
      const from=form.elements.start.value,to=form.elements.end;
      to.setCustomValidity(from>to.value||shift(from,179)<to.value?'Escolha uma data final entre o início e os 180 dias seguintes.':'');
      if(!form.reportValidity())return;
      start=from;end=to.value;applied='custom';modal.close();void load();
    };
    form.oninput=()=>form.elements.end.setCustomValidity('');
    modal.showModal();
  }
  async function load(force=false){
    controller?.abort();
    const request=controller=new AbortController();
    top();filters.replaceChildren();
    const update=controls.querySelector('[data-action=refresh]');
    update.disabled=true;
    host.setAttribute('aria-busy','true');
    host.innerHTML='<div class="pd-loading" role="status">Consultando campanhas e cruzando as vendas do CRM…</div>';
    try{
      const r=await apiFetch('/api/paid-traffic?start='+start+'&end='+end+(force?'&refresh=1':''),{signal:request.signal,cache:'no-store'});
      if(!r.ok)throw Error();
      const body=await r.json();
      if(request.signal.aborted||disposed)return;
      report=body;
      render();
    }catch(e){
      if(!request.signal.aborted && !disposed)host.innerHTML='<p role="alert" class="pd-notice">Não foi possível atualizar o painel. Use Atualizar para tentar de novo.</p>';
    }finally{
      if(!request.signal.aborted){host.removeAttribute('aria-busy');update.disabled=false}
    }
  }
  function controlsFor(campaigns){
    const list=Object.entries(platforms).filter(([k])=>k==='google'||k==='meta'||report.campaigns.some(c=>c.platform===k));
    const options=campaigns.filter(c=>c.days.some(r=>r.date>=start)||c.collected||c.closed||c.key===pick);
    filters.innerHTML=select('scope','Plataforma',[['all','Todas as plataformas'],...list],scope)+
      select('campaign','Campanha',[['','Todas as campanhas'],...options.map(c=>[c.key,(c.id?'':c.source+' · ')+c.name])],pick);
  }
  function sortRows(){
    stats.sort((a,b)=>{
      if(order==='name')return a.c.name.localeCompare(b.c.name,'pt-BR')*dir;
      const x=a.t[order],y=b.t[order];
      return (x==null)-(y==null)||((x??0)-(y??0))*dir;
    });
  }
  function render(){
    const {dates:d,campaigns,sources:s}=report;
    const available=campaigns.filter(c=>scope==='all'||scope===c.platform);
    if(!available.some(c=>c.key===pick))pick='';
    controlsFor(available);
    const rows=available.filter(c=>!pick||c.key===pick);
    const t=summarize(rows,s,d,scope),prev=summarize(rows,s,d.previous,scope);
    days=series(rows,s,d,scope);
    stats=rows.map(c=>({c,t:summarize([c],s,d,c.platform)})).filter(({c})=>c.days.some(x=>x.date>=start)||c.closed||c.collected||pick);
    sortRows();
    const scopeHas=k=>pick?rows[0].platform===k:scope==='all'||scope===k;
    const media=['google','meta'].filter(k=>scopeHas(k)&&complete(s[k]));
    const google=scopeHas('google');
    const incomplete=['crm','kommo',...(google?['google']:[]),'ga4',...(scopeHas('meta')&&s.meta.status!=='unconfigured'?['meta']:[])].filter(k=>!complete(s[k]));
    const roasHint=t.roas!=null?'Por R$ 1 investido':t.missingPrice?'Há vendas sem valor':
      !complete(s.crm)||!complete(s.kommo)?'Dados comerciais incompletos':
      t.cost==null?'Custo indisponível':!t.cost?'Sem investimento':'Sem lead ligado ao investimento';
    const cards=[['cost','wallet','#861f40',media.length===1?platforms[media[0]]:media.length?'Google Ads e Meta Ads':'Custo indisponível'],
      ['opps','target','#138373',fmt(t.leads)+(t.leads===1?' lead':' leads')],
      ['sales','trophy','#157454',fmt(t.won)+(t.won===1?' venda':' vendas')],
      ['roas','chart','#861f40',roasHint]];
    const tiles=cards.map(([key,i,color,hint])=>`<section class="pd-box pd-kpi" style="--tile:${color}">
        <div class="pd-metric-label"><i>${icon(i)}</i>${labels[key]}${spark(days,key,color)}</div>
        <strong>${fmt(t[key],key)}</strong><div class="pd-metric-foot">${delta(key,t[key],prev[key])}<span>${esc(hint)}</span></div></section>`).join('');
    const note=[];
    if(d.end===d.today)note.push('Hoje está em andamento. O dia anterior inclui o dia inteiro.');
    if(incomplete.length)note.push('Dados incompletos ou indisponíveis em '+incomplete.map(k=>({crm:'CRM',kommo:'Kommo',google:'Google Ads',meta:'Meta Ads',ga4:'GA4'})[k]).join(', ')+'.');
    if(scopeHas('meta')&&s.meta.status==='unconfigured')note.push('Custos da Meta indisponíveis. '+(media.length?'Investimento e ROAS consideram apenas '+media.map(k=>platforms[k]).join(' e ')+'. Os totais comerciais incluem todas as origens pagas.':'Os leads identificados no CRM continuam visíveis.'));
    if(!report.aliasesComplete && complete(s.google) && google)note.push('Nem todos os destinos dos anúncios puderam ser consultados.');
    const stamped=new Date(report.generatedAt).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'});
    const availableDates=rows.flatMap(c=>c.days.filter(r=>r.sessions>0&&r.date>=d.start).map(r=>r.date));
    const sessionDays=new Set(availableDates).size;
    const periodDays=1+(Date.parse(d.end)-Date.parse(d.start))/86400000;
    host.innerHTML=`<div class="pd-view">
      <div class="pd-meta"><span>${icon('clock')} Consultado às ${stamped} · Brasília</span><span>Comparação com ${range(d.previous)}</span></div>
      ${note.length?'<div class="pd-notice '+(incomplete.length?'warn':'')+'">'+icon(incomplete.length?'attention':'integrations')+'<span>'+esc(note.join(' '))+'</span></div>':''}
      <div class="pd-kpis">${tiles}</div>
      <div class="pd-main-grid"><section class="pd-box pd-chart">${trend(days,mode,d)}</section>
        <section class="pd-box pd-funnel">${funnel(t,icon('funnel'))}</section></div>
      <section class="pd-box pd-list">
        ${title(icons.layers,'Campanhas',`<div class="pd-tools">${select('group','Colunas da tabela',Object.keys(columnGroups).map(k=>[k,k]),group)}
        <button type="button" class="pd-action" data-action="csv" ${stats.length?'':'disabled'}>${icons.download} Exportar CSV</button></div>`)}
        <div class="pd-tabular">${table(stats,group,order,dir)}</div>
        <div class="pd-foot">Selecione uma campanha para ver o detalhamento. <span>— indica dado indisponível ou sem base de cálculo.</span></div>
      </section>
      <section class="pd-box pd-strip">${['impressions','clicks','ctr','cpc','conversions'].map(k=>dash(k,t)).join('')}
        <div><span>Sessões GA4</span><b>${fmt(t.sessions)}</b>${t.sessions!=null&&sessionDays<periodDays?'<small>Com sessões em '+sessionDays+' de '+periodDays+' dias</small>':''}</div>
      </section>
      <div class="pd-lower-grid">
        <section class="pd-box">${title(icons.pie,'Distribuição do investimento')}${splitChart(stats)}</section>
        <section class="pd-box">${title(icons.bolt,'Pontos de atenção')}${notifications(s,stats,t)}</section>
      </div>
      <section class="pd-box pd-ledger">${title(icon('wallet'),'Fechamentos e caixa',chip(range(d)))}
      <p>Valores fechados e recebidos nas datas selecionadas, inclusive de leads captados antes do período.</p>
        <div class="pd-strip">${dash('closedSales',t)}<div><span>Negócios ganhos</span><b>${fmt(t.closed)}</b></div>${dash('collected',t)}</div>
      </section>
      <details class="pd-box pd-notes"><summary>Fontes e critérios de atribuição</summary>
      <p>Os cartões e o funil acompanham as entradas do período até a situação atual da venda. O valor vendido usa o preço do evento ou o valor do negócio ganho. O recebido soma receitas realizadas no CRM. Fechar uma venda não garante recebimento.</p>
      <p>Oportunidades incluem negócios abertos automaticamente no CRM e oportunidades da Kommo fora da triagem. A etapa de proposta considera envios registrados ou a etapa comercial correspondente. Algumas vendas podem pular essa etapa.</p>
      <p>As fontes são combinadas pelo identificador do negócio ou da Kommo. Entradas com mesmo telefone ou e-mail, campanha e até dois minutos de diferença são consolidadas quando não representam negócios distintos em andamento.</p>
      <p>Ligamos cada entrada à plataforma e à campanha por ID, nome único ou UTM identificada nos destinos dos anúncios e no GA4. Sem uma correspondência segura, o lead fica separado. ${t.coverage==null?'':fmt(t.coverage,'coverage')+' dos leads pagos têm vínculo com uma campanha.'}</p>
      <p>ROAS de vendas divide o valor vendido atribuído pelo investimento das campanhas com custo conhecido. ROAS recebido usa as receitas realizadas. CPL e custo por oportunidade usam apenas leads e oportunidades ligados às campanhas com investimento disponível.</p>
      <p>Conversões são ações medidas pelo Google Ads, que podem incluir várias ações por pessoa. Não equivalem a leads ou vendas no CRM. As parcelas de impressão são do último dia informado. Orçamentos e status refletem a configuração atual.</p>
      <p>O CRM usa o horário de Brasília. Google Ads · ${esc(s.google.timeZone||'indisponível')}. GA4 · ${esc(s.ga4.timeZone||'indisponível')}. ${complete(s.ga4)?'O GA4 retornou sessões pagas em '+new Set(availableDates).size+' dias do período. Os dados recentes podem mudar.':''}</p>
      ${Object.values(s).filter(x=>x.note).map(x=>'<p>'+esc(x.note)+'</p>').join('')}
      </details></div>`;
  }

  function updateDetails(){
    if(!data)return;
    modal.querySelector('[data-report]').innerHTML=detailData(data[detailGroup],detailGroup,limit,heat);
    modal.querySelector('[data-action=detailcsv]').disabled=!data[detailGroup]?.rows.length;
    for(const b of modal.querySelectorAll('[data-group]'))b.setAttribute('aria-pressed',String(b.dataset.group===detailGroup));
  }
  async function showDetail(key){
    const {c,t}=stats.find(x=>x.c.key===key);
    data=null;
    const google=!!c.id && c.platform==='google';
    modal.classList.remove('compact');
    const share=[['searchImpressionShare','Parcela de impressões'],['searchBudgetLostImpressionShare','Perda por orçamento'],['searchRankLostImpressionShare','Perda por classificação']].map(([k,label])=>{
      const x=c.days.findLast(row=>row.date>=start&&row[k]!=null);
      if(!x)return '';
      const pct=Math.abs(x[k]-9.99)<.001?'&lt; 10%':Math.abs(x[k]-90.01)<.001?'&gt; 90%':fmt(x[k],'share');
      return '<div><span>'+label+' · '+stamp(x.date)+'</span><b>'+pct+'</b></div>';
    }).join('');
    const settings=[c.id?'ID '+esc(c.id):'Sem ID de campanha',c.biddingStrategy?name(c.biddingStrategy):'',...c.tags.map(x=>'UTM '+esc(x))].filter(Boolean).join(' · ');
    const showBudget=google && report.sources.google.currency==='BRL';
    const summaryKeys=['cost','leads','opps','proposals','sales','roas','cpl','cpo','won','lost','received','cashRoas','impressions','clicks','cpc','ctr','sessions','keyEvents',
      ...(google?['conversions','allConversions','cpa','conversionRate','interactions','conversionValue']:c.platform==='meta'?['linkClicks']:[])];
    modal.innerHTML=`<div class="pd-modal-top"><div><small>${esc(c.source)} · ${name(c.channel||'CRM')} · ${range(report.dates)}</small><h2 id="pd-modal-label">${esc(c.name)}</h2></div>${close}</div>
      <p class="pd-settings">${settings}</p>
      ${showBudget&&c.budget!=null?'<p class="pd-settings">Orçamento '+(c.budgetPeriod==='DAILY'?'diário':'do período')+(c.budgetShared?' compartilhado':'')+' · '+fmt(c.totalBudget||c.budget,'cost')+'</p>':''}
      <div class="pd-detail-kpis">${summaryKeys.map(k=>dash(k,t)).join('')}</div>
      ${share?'<div class="pd-detail-kpis pd-shares">'+share+'</div>':''}
      ${google?`<div class="pd-detail-head"><h3>Desempenho no Google Ads</h3><button type="button" class="pd-action" data-action="detailcsv" disabled>${icons.download} Exportar dados</button></div><div class="pd-reports">${Object.entries(breakdownNames).map(([k,v])=>`<button type="button" data-group="${k}" aria-pressed="${k==='devices'}">${v}</button>`).join('')}</div>
      <div data-report><p role="status" class="pd-empty">Consultando detalhes…</p></div>`:''}
      <h3>Oportunidades no CRM Apito</h3>${c.deals.length?c.deals.map(x=>`<button type="button" class="pd-deal" data-deal="${Number(x.id)}"><b>Negócio #${Number(x.id)}</b> <span>${esc(x.stage==='Prospecção'?'Entrada':x.stage)} · ${fullDate(x.day)}${x.due?' · Retorno '+stamp(x.due):''}</span><b>${fmt(x.amount,'cost')}</b>${icons.right}</button>`).join(''):'<p>Nenhum negócio local vinculado a esta seleção.</p>'}
      <p class="pd-settings">Oportunidades exclusivas da Kommo aparecem apenas nos totais. O valor de conversão da plataforma pode representar pontos ou valores definidos na campanha.</p>`;
    modal.showModal();
    modal.scrollTop=0;
    if(!google)return;
    detailGroup='devices';limit=12;heat='cost';
    detailAbort?.abort();
    const request=detailAbort=new AbortController();
    try{
      const response=await apiFetch('/api/paid-traffic/detail?start='+start+'&end='+end+'&id='+encodeURIComponent(c.id),{cache:'no-store',signal:request.signal});
      if(!response.ok)throw Error();
      const result=await response.json();
      if(request.signal.aborted||disposed)return;
      data=result;updateDetails();
    }catch{
      if(!request.signal.aborted)modal.querySelector('[data-report]').innerHTML='<p class="pd-empty">Não foi possível consultar os detalhes agora.</p>';
    }
  }
  function change(event){
    const {value,dataset}=event.target;
    if(dataset.select==='heat'){heat=value;updateDetails();modal.querySelector('[data-select=heat]').focus({preventScroll:true})}
    if(dataset.select==='scope'){scope=value;pick='';render()}
    if(dataset.select==='campaign'){pick=value;render()}
    if(dataset.select==='mode'){mode=+value;host.querySelector('.pd-chart').innerHTML=trend(days,mode,report.dates);host.querySelector('[data-select=mode]').focus({preventScroll:true})}
    if(dataset.select==='group'){group=value;order=group==='Qualidade'?'leads':'cost';dir=-1;sortRows();redrawTable()}
  }
  function redrawTable(){
    host.querySelector('.pd-tabular').innerHTML=table(stats,group,order,dir);
  }
  async function click(event){
    const target=event.target.closest('[data-action],[data-sort],[data-detail],[data-days],[data-group],[data-deal],[data-nav]');
    if(!target)return;
    const f=target.dataset;
    if(f.action==='csv'||f.action==='detailcsv'){
      try{
        const response=await apiFetch('/api/security',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'export'})});
        if(!response.ok)return alert((await response.json()).error);
      }catch{return alert('Não foi possível validar a exportação.')}
    }
    if(f.action==='dates') dates();
    if(f.action==='refresh')void load(true);
    if(f.action==='quality'){
      const select=host.querySelector('[data-select=group]');
      select.value='Qualidade';
      change({target:select});
      select.focus({preventScroll:true});
    }
    if(f.action==='close') modal.close();
    if(f.action==='more'){limit+=30;updateDetails()}
    if(f.group){detailGroup=f.group;limit=12;updateDetails()}
    if(f.deal){modal.close();openDeal(+f.deal)}
    if(f.nav)navigate(f.nav==='inbox'?'commercialInbox':'deals');
    if(f.days){
      applied=f.days;end=shift(nowLocal(),applied==='0'?0:-1);start=shift(end,1-Math.max(1,+applied));
      modal.close();void load();
    }
    if(f.sort){
      dir=order===f.sort?-dir:f.sort==='name'?1:-1;order=f.sort;
      sortRows();redrawTable();host.querySelector('[data-sort="'+order+'"]').focus({preventScroll:true});
    }
    if(f.detail)void showDetail(f.detail);
    if(f.action==='detailcsv'&&data){
      const keys=detailFields(detailGroup);
      download('apito-'+data.campaignId+'-'+detailGroup+'-'+start+'-a-'+end,
        ['De','Até','Campanha (ID)','Recorte','Grupo','Correspondência','Dia','Hora',...keys.map(k=>labels[k])],
        data[detailGroup].rows.map(r=>[start,end,data.campaignId,r.label,r.adGroup,r.matchType,dayLabels[weekdays.indexOf(r.day)],r.hour,...keys.map(k=>r[k]==null?null:+r[k].toFixed(4))]));
    }
    if(f.action==='csv'){
      const keys=[...new Set(Object.values(columnGroups).flat())];
      download('apito-trafego-'+start+'-a-'+end,['De','Até','Plataforma','Campanha','ID','UTM','Tipo','Status',...keys.map(k=>labels[k]),'Vendido no período','Recebido no período'],
       stats.map(({c,t})=>[start,end,c.source,c.name,c.id,c.tags.join(' / '),names[c.channel]||c.channel,names[c.status]||c.status,...keys.map(k=>t[k]==null?null:+t[k].toFixed(4)),t.closedSales,t.collected]));
    }
  }
  function tip(e){
    const b=e.target.closest('[data-day]');
    if(!b)return;
    const n=Number(b.dataset.day),day=days[n],popup=host.querySelector('.pd-tip');
    const [a,c]=chartModes[mode];
    popup.innerHTML='<b>'+fullDate(day.date)+'</b><br>'+labels[a]+' · '+fmt(day[a],a)+'<br>'+labels[c]+' · '+fmt(day[c],c);
    popup.style.left=Math.min(100,100*(n+.5)/days.length)+'%';
    popup.style.transform='translateX('+(n<days.length*.3?'-10%':n>=days.length*.7?'-90%':'-50%')+')';
    popup.hidden=false;
  }
  function clearTip(e){
    if(e.target.dataset.day!=null){const el=host.querySelector('.pd-tip');if(el)el.hidden=true}
  }
  on(host,'focusin',tip);on(host,'pointerover',tip);on(host,'pointerout',clearTip);on(host,'focusout',clearTip);
  on(host,'keydown',e=>{
    if(e.target.dataset.day==null)return;
    if(e.key==='Escape')return clearTip(e);
    const b=e.key==='ArrowLeft'?e.target.previousElementSibling:e.key==='ArrowRight'?e.target.nextElementSibling:null;
    if(b){e.preventDefault();b.tabIndex=0;e.target.tabIndex=-1;b.focus()}
  });
  for(const el of [host,filters,controls,modal]){on(el,'click',click);on(el,'change',change)}
  on(document,'visibilitychange',()=>{
    if(document.hidden||modal.open||applied==='custom'||!report||disposed)return;
    if(report.dates.today!==nowLocal()){
      end=shift(nowLocal(),applied==='0'?0:-1);start=shift(end,1-Math.max(1,+applied));void load();
    }
  });
  void load();
  return ()=>{disposed=true;controller?.abort();detailAbort?.abort();listeners.abort();modal.remove()};
}
