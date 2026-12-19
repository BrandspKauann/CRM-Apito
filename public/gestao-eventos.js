window.ApitoGestaoEventos = (() => {
  const money = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
  const decimal = new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2});
  const labels = {draft:'Rascunho',quoted:'Em negociação',confirmed:'Confirmado',completed:'Concluído',cancelled:'Cancelado'};
  const tabs = [['budget','Orçamento','layers'],['proposal','Proposta','file'],['production','Produção','calendar'],['finance','Financeiro','wallet'],['fiscal','Nota fiscal','receipt']];
  const icons = {
    plus:'M12 5v14M5 12h14',calendar:'M3 9h18M7 3v4m10-4v4M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
    file:'M5 3h9l5 5v13H5zM14 3v6h5M8 13h8m-8 4h6',search:'M20 20l-5-5M17 10A7 7 0 1 1 3 10a7 7 0 0 1 14 0Z',
    layers:'m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5',wallet:'M4 6h16v14H4a2 2 0 0 1-2-2V7l15-4v3m4 5h-6v5h6',
    receipt:'M5 3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2zM8 9h8m-8 4h8',people:'M7 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-5 9v-2a5 5 0 0 1 10 0v2m3-16a4 4 0 0 1 0 7m1 2a5 5 0 0 1 5 5v2',
    pin:'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0Zm-5 0a2 2 0 1 0-4 0 2 2 0 0 0 4 0Z',
    arrow:'m9 5 7 7-7 7',back:'m13 5-7 7 7 7',edit:'m4 16 12-12 4 4L8 20l-5 1zM13 7l4 4',
    check:'m4 12 5 5L20 6',close:'m6 6 12 12M18 6 6 18',filter:'M3 6h18M6 12h12m-9 6h6',
    chart:'M4 4v16h17M8 15l4-5 4 2 5-7',box:'m3 7 9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10',
    clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 6v6l4 3', external:'M14 3h7v7m0-7-11 11M11 5H4v15h15v-7',
    send:'m3 10 18-7-7 18-3-8-8-3Zm8 3L21 3',refresh:'M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5m-4 5a8 8 0 0 0 14 4l3-3m0 5v-5h-5',
    email:'M3 5h18v14H3zM3 6l9 7 9-7',whatsapp:'M20 11.5a8 8 0 0 1-11.5 7.2L4 20l1.3-4.4A8 8 0 1 1 20 11.5ZM9 8c0 3 2 5 5 6l1-1-2-1-1 1a6 6 0 0 1-2-2l1-1-1-2H9Z'
  };
  const icon = name => '<svg viewBox="0 0 24 24" class="ge-icon" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+icons[name]+'"/></svg>';
  const esc = value => String(value ?? '').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const brl = value => money.format(Number(value)||0);
  const idEq = (a,b) => a != null && b != null && String(a) === String(b);
  const fold = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
  const date = (value,opts={day:'2-digit',month:'short',year:'numeric'}) => value?new Date(value).toLocaleDateString('pt-BR',opts):'Sem data';
  const time = value => value?new Date(value).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}):'';
  const localInput = value => value?new Date(new Date(value).getTime()-new Date(value).getTimezoneOffset()*60000).toISOString().slice(0,16):'';
  const selectOptions = (entries,value) => entries.map(([id,label])=>'<option value="'+esc(id)+'" '+(String(id)===String(value)?'selected':'')+'>'+esc(label)+'</option>').join('');
  const price = e => Number(e.effective_price??e.proposal_price??e.suggested_price??0);
  const testWedding = e => e.id===2 && e.deal_id===78 && e.status==='quoted' && e.proposal_code==='AP-2572';
  const tag = e => '<span class="ge-tag" data-state="'+esc(e.status)+'"><i></i>'+esc(e.status==='confirmed'&&e.won_deal_id?'Venda ganha':labels[e.status]||e.status)+'</span>';
  const button = (action,label,glyph,style='') => '<button type="button" class="ge-btn '+style+'" data-ge="'+action+'">'+(glyph?icon(glyph):'')+esc(label)+'</button>';
  const tile = (label,value,glyph,tone='')=>'<div class="ge-metric '+tone+'"><span class="ge-tile-icon">'+icon(glyph)+'</span><div><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div></div>';
  function blank(title,subtitle,glyph='calendar',action='') {
    return '<div class="ge-blank"><span>'+icon(glyph)+'</span><strong>'+esc(title)+'</strong><p>'+esc(subtitle)+'</p>'+action+'</div>';
  }

  function render(host,{apiFetch,data={},directory,navigate,eventId,loadDirectory}={}) {
    const root=document.createElement('section');
    root.className='ge-workspace';
    host.replaceChildren(root);
    root.innerHTML='<div class="ge-status" role="status"></div><div class="ge-body" aria-busy="true"></div>';
    const body=root.querySelector('.ge-body'),status=root.querySelector('.ge-status');
    let records, selected=eventId, phase='budget', filter='', search='', page=1, order='recent', workflow=null,workflowError='',revision=0;
    let contacts=data.contacts||Array.from(directory?.contacts?.values()||[]);
    let deals=data.deals||[];
    const contactMap=new Map(contacts.map(row=>[String(row.id),row]));
    const dealMap=new Map(deals.map(row=>[String(row.id),row]));
    const lookup=(rows,id)=>rows.find(row=>idEq(row.id,id));
    const current=()=>lookup(records.events,selected);
    const venue=e=>lookup(records.venues,e.venue_id);
    const client=e=>[e.proposal_company,e.proposal_client||contactMap.get(String(e.contact_id??dealMap.get(String(e.deal_id))?.contact))?.name].filter(Boolean).join(' · ');
    const selectedVenue=e=>[venue(e)?.name||e.venue_name||e.proposal_venue,venue(e)?.city].filter(Boolean).join(' · ');
    const notice=(message='',bad=false)=>{status.textContent=message;status.classList.toggle('ge-error',bad);};
    async function request(path,method='GET',payload) {
      const response=await apiFetch(path,method==='GET'?undefined:{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const value=await response.json().catch(()=>null);
      if(!response.ok||value===null) throw Error(value?.error||'Não foi possível carregar os dados do evento.');
      return value;
    }
    async function refresh(message='') {
      const ticket=++revision;
      body.setAttribute('aria-busy','true');
      try {
        const result=await request('/api/operations');
        if(ticket!==revision||!root.isConnected) return;
        if(!Array.isArray(result.events)) throw Error('A lista de eventos está indisponível.');
        // As antigas simulações continuam no histórico comercial até o Ganho.
        records={...result,events:result.events.filter(e=>e.won_deal_id||testWedding(e)||
          !(['draft','quoted'].includes(e.status)&&(e.proposal_id||/^Simulação do Apitinho · AP-/.test(e.notes||''))))};
        if(selected&&!current()) selected=null;
        if(selected) await loadWorkflow(ticket);
        if(ticket!==revision||!root.isConnected) return;
        notice(message); draw();
      } catch(error) {
        if(ticket!==revision||!root.isConnected) return;
        notice((message?message+' ':'')+error.message,true);
        body.innerHTML=button('retry','Atualizar dados','calendar');
      } finally {if(ticket===revision)body.setAttribute('aria-busy','false');}
    }
    async function loadWorkflow(ticket) {
      try {
        const value=await request('/api/event-workflow/'+selected);
        if(revision===ticket){workflow=value;workflowError='';}
      } catch(error) {if(revision===ticket){workflow=null;workflowError=error.message;}}
    }
    async function openEvent(id) {
      selected=id;phase='budget';notice();workflow=null;workflowError='';
      const ticket=++revision;draw();await loadWorkflow(ticket);
      if(ticket!==revision||!root.isConnected)return;
      if(phase==='production')body.querySelector('[data-sale]').innerHTML=confirmation(current());
      if(phase==='fiscal')draw();
    }
    function findRows() {
      const q=fold(search);
      return records.events.filter(e=>(!filter||e.status===filter)&&(!q||fold([e.name,e.proposal_code,client(e),selectedVenue(e),lookup(deals,e.deal_id)?.name].join(' ')).includes(q)))
        .sort((a,b)=>order==='name'?a.name.localeCompare(b.name,'pt-BR'):order==='date'?(new Date(a.starts_at||'9999-01-01')-new Date(b.starts_at||'9999-01-01')):(Number(b.id)-Number(a.id)));
    }
    function drawRows() {
      const rows=findRows(),pages=Math.max(1,Math.ceil(rows.length/10));page=Math.min(page,pages);
      const target=body.querySelector('.ge-results');
      target.innerHTML=rows.length?'<div class="ge-table-wrap"><table class="ge-table"><thead><tr><th>Evento / cliente</th><th>Data do evento</th><th>Situação</th><th class="ge-value">Valor da proposta</th><th></th></tr></thead><tbody>'+
        rows.slice((page-1)*10,page*10).map(e=>'<tr data-row="'+esc(e.id)+'"><td><div class="ge-identity"><span class="ge-calendar">'+icon('calendar')+'</span><div><button class="ge-txtbtn" data-ge="open" data-id="'+esc(e.id)+'">'+esc(e.name)+'</button><small>'+esc(client(e)||selectedVenue(e)||'Cliente a definir')+'</small></div></div></td><td>'+esc(date(e.starts_at))+'</td><td>'+tag(e)+'</td><td class="ge-value">'+brl(price(e))+'</td><td>'+icon('arrow')+'</td></tr>').join('')+
        '</tbody></table></div><footer class="ge-pager"><span>'+((page-1)*10+1)+'–'+Math.min(page*10,rows.length)+' de '+rows.length+' eventos</span><div><button type="button" data-ge="prev" aria-label="Página anterior" '+(page===1?'disabled':'')+'>'+icon('back')+'</button><strong>'+page+' / '+pages+'</strong><button type="button" data-ge="next" aria-label="Próxima página" '+(page===pages?'disabled':'')+'>'+icon('arrow')+'</button></div></footer>':
        blank(records.events.length?'Nenhum evento encontrado':'Seu primeiro evento começa aqui',records.events.length?'Ajuste a busca ou a situação selecionada.':'Crie um orçamento e acompanhe a proposta, a produção e o resultado neste painel.','calendar',records.events.length?button('clear','Limpar filtros','filter'):button('new','Criar evento','plus','ge-primary'));
    }
    function list() {
      const events=records.events,negotiating=events.filter(e=>['draft','quoted'].includes(e.status)),confirmed=events.filter(e=>e.status==='confirmed');
      const upcoming=events.filter(e=>e.starts_at&&new Date(e.ends_at||e.starts_at)>=new Date()&&e.status==='confirmed').sort((a,b)=>new Date(a.starts_at)-new Date(b.starts_at))[0];
      body.innerHTML='<div class="ge-banner"><div class="ge-banner-main"><span class="ge-banner-icon">'+icon('calendar')+'</span><div>'+(upcoming?'<span class="ge-overline">Próximo evento confirmado</span>':'')+'<h2>'+esc(upcoming?.name||'Novo orçamento')+'</h2><p>'+esc(upcoming?[date(upcoming.starts_at),time(upcoming.starts_at),selectedVenue(upcoming)].filter(Boolean).join(' · '):'Escolha os serviços e calcule o preço de venda do evento.')+'</p></div></div><div class="ge-banner-controls">'+(upcoming?'<button class="ge-btn ge-inverse" type="button" data-ge="open" data-id="'+esc(upcoming.id)+'">Abrir evento '+icon('arrow')+'</button>':'')+button('new','Novo evento','plus','ge-white')+'</div></div>'+
        '<div class="ge-metrics">'+tile('Em orçamento',negotiating.length,'file')+tile('Eventos confirmados',confirmed.length,'calendar','ge-green')+tile('Valor em negociação',brl(negotiating.reduce((n,e)=>n+price(e),0)),'wallet','ge-gold')+tile('Eventos concluídos',events.filter(e=>e.status==='completed').length,'check','ge-blue')+'</div>'+

        '<section class="ge-panel"><header class="ge-panel-head"><h3>'+icon('layers')+' Eventos e orçamentos <small>'+events.length+'</small></h3></header><div class="ge-filters"><label class="ge-search">'+icon('search')+'<input type="search" aria-label="Buscar eventos" placeholder="Buscar por evento, cliente ou local" value="'+esc(search)+'"></label><select data-filter aria-label="Filtrar por situação">'+selectOptions([['','Todas as situações'],...Object.entries(labels)],filter)+'</select><select data-sort aria-label="Ordenar eventos">'+selectOptions([['recent','Mais recentes'],['date','Data do evento'],['name','Nome (A–Z)']],order)+'</select></div><div class="ge-results"></div></section>';
      drawRows();
      body.querySelector('input[type=search]').oninput=e=>{search=e.target.value;page=1;drawRows();};
      body.querySelector('[data-filter]').onchange=e=>{filter=e.target.value;page=1;drawRows();};
      body.querySelector('[data-sort]').onchange=e=>{order=e.target.value;page=1;drawRows();};
    }

    function section(title,content,actions='') {
      return '<section class="ge-panel"><header class="ge-panel-head"><h3>'+esc(title)+'</h3><div class="ge-actions">'+actions+'</div></header>'+content+'</section>';
    }
    function facts(entries) {
      return '<dl class="ge-facts">'+entries.map(([label,value])=>'<div><dt>'+esc(label)+'</dt><dd>'+esc(value||'A definir')+'</dd></div>').join('')+'</dl>';
    }
    const originalPdf = path => '<a class="ge-btn ge-primary" target="_blank" rel="noopener" href="'+esc(path)+'/pdf">'+icon('external')+'Ver PDF original</a>';
    async function archivedProposal(host,e) {
      const base='/api/event-proposals/'+encodeURIComponent(e.id);
      host.innerHTML='<p class="ge-notes" role="status">Buscando a proposta original…</p>';
      try {
        const versions=await request(base);
        const proposal=versions.find(p=>p.decision==='approved') || versions[0];
        host.innerHTML=proposal?section('Proposta comercial',facts([
          ['Proposta',proposal.code],['Data',date(proposal.created_at)],['Cliente',proposal.client],['Valor',brl(proposal.total)]
        ]),originalPdf(base+'/'+encodeURIComponent(proposal.id))):
          blank('Sem proposta vinculada','As propostas comerciais ficam disponíveis no funil de negócios.','file');
      } catch(err) {host.innerHTML=blank('Não foi possível consultar a proposta',err.message,'file',button('retry','Tentar novamente','refresh'));}
    }
    function contract(e){
      const rows=(e.items||[]).map(i=>'<tr><td>'+esc(i.name)+'</td><td>'+esc(i.quantity)+'</td><td>'+brl(i.unit_price)+'</td></tr>').join('');
      const accepted=Boolean(e.won_deal_id),stamp=e.accepted_at||e.proposal_sent_at;
      return section(accepted?'Proposta contratada':'Proposta enviada · Em negociação',facts([['Proposta',e.proposal_code],[e.accepted_at?'Aceite':'Envio',stamp?date(stamp)+' · '+time(stamp):'Sem registro'],['Cliente',client(e)],['Local',e.proposal_venue||selectedVenue(e)]])+
        '<div class="ge-table-wrap"><table class="ge-table"><thead><tr><th>Item</th><th>Qtd.</th><th>Preço unit.</th></tr></thead><tbody>'+rows+
        '</tbody></table></div><div class="ge-total"><span>'+(accepted?'Valor contratado':'Valor proposto')+'</span><strong>'+brl(price(e))+'</strong></div>',
        originalPdf('/api/deal-proposals/'+encodeURIComponent(e.proposal_id)));
    }
    function costs(e){
      const value=v=>v==null?'A conferir':brl(v);
      const breakdown=e.has_production&&e.estimated_cost!=null?[
        ['Custos diretos',value(e.production_direct)],['Comissão de vendas',value(e.production_commission)],['Imposto da nota fiscal',value(e.production_tax)]
      ]:[];
      return section('Produção e ordem de serviço',facts([...breakdown,
        ['Custo previsto',value(e.estimated_cost)],['Resultado previsto',value(e.production_profit)],
        ['Margem prevista',e.net_margin==null?'A conferir':decimal.format(e.net_margin)+'%'],
        ['Custo realizado',value(e.actual_production_cost)],['Resultado realizado',value(e.actual_production_profit)]
      ])+'<p class="ge-footnote">Preencha os gastos reais para conferir o resultado do evento. A emissão da ordem é opcional.</p>'+
        '<div class="ge-panel-foot">'+button('order','Editar produção e gerar OS','file','ge-primary')+'</div>');
    }
    function budget(e) {
      const charges=e.has_production?
        [['Imposto incluso',e.estimated_cost==null?'A conferir':brl(e.production_tax)],['Comissão inclusa',e.estimated_cost==null?'A conferir':brl(e.production_commission)]]:
        [['Impostos',decimal.format(e.tax_percent||0)+'%'],['Comissão',decimal.format(e.commission_percent||0)+'%']];
      const totals=[['Custo estimado',e.estimated_cost==null?'A conferir':brl(e.estimated_cost)],...charges,['Margem desejada',decimal.format(e.target_margin??33)+'%'],[e.has_production?'Venda sugerida':'Preço mínimo',e.suggested_price==null?'A conferir':brl(e.suggested_price)]];
      const items=e.items||[];
      return '<div class="ge-detail-grid">'+section('Composição do orçamento',items.length?'<div class="ge-table-wrap"><table class="ge-table"><thead><tr><th>Item</th><th>Qtd.</th><th>Custo unit.</th><th>Preço unit.</th><th></th></tr></thead><tbody>'+items.map(i=>'<tr><td><b>'+esc(i.name)+'</b></td><td>'+decimal.format(i.quantity)+'</td><td>'+brl(i.unit_cost)+'</td><td>'+brl(i.unit_price)+'</td><td><button type="button" class="ge-round" data-ge="item" data-id="'+esc(i.id)+'" aria-label="Editar '+esc(i.name)+'">'+icon('edit')+'</button></td></tr>').join('')+'</tbody></table></div>':blank('Nenhum item no orçamento','Adicione equipe, equipamentos ou serviços para compor o preço.','layers'),button('item','Adicionar item','plus'))+
        section('Precificação',facts(totals)+'<div class="ge-total"><span>Valor da proposta</span><strong>'+brl(price(e))+'</strong></div>'+(e.net_margin!=null?'<p class="ge-footnote '+(Number(e.net_margin)<Number(e.target_margin)?'ge-warning':'')+'">Margem calculada de '+decimal.format(e.net_margin)+'%.</p>':'')+'<div class="ge-panel-foot">'+(['draft','quoted'].includes(e.status)?button('travel','Custos por cidade','pin'):'')+button('edit','Ajustar valores','edit')+'</div>')+'</div>';
    }
    function forecastNotice(e) {
      if(!workflow?.confirmation||!e.forecast_outdated)return '';
      return '<div class="ge-panel-foot"><p class="ge-footnote ge-warning">Os custos da produção mudaram desde a última previsão.</p>'+
        button('reconcile','Atualizar previsão','refresh')+'</div>';
    }
    function confirmation(e) {
      if(workflowError)return '<p class="ge-notes">'+esc(workflowError)+'</p><div class="ge-panel-foot">'+button('retry','Tentar novamente','refresh')+'</div>';
      if(!workflow)return '<p class="ge-notes" role="status">Consultando a venda…</p>';
      const confirmed=!!workflow?.confirmation;
      if(confirmed)return '<div class="ge-info"><span class="ge-tile-icon">'+icon('check')+'</span><div><strong>Venda confirmada</strong><p>'+esc(date(workflow.confirmation.confirmedAt))+' · '+brl(workflow.confirmation.price)+'</p></div></div>'+forecastNotice(e);
      if(e.has_production&&e.estimated_cost==null&&!['cancelled','completed'].includes(e.status))return '<p class="ge-notes">Complete a ficha de produção para preparar as reservas e o financeiro.</p>'+button('order','Conferir custos','file');
      return '<div class="ge-panel-foot">'+(['cancelled','completed'].includes(e.status)?tag(e):button('confirm',e.won_deal_id?'Preparar reservas e financeiro':'Confirmar venda','check','ge-primary'))+'</div>';
    }
    function production(e) {
      const summary=facts([['Local',selectedVenue(e)],['Parceiro principal',e.partner_name||lookup(records.partners,e.partner_id)?.name],['Oportunidade',lookup(deals,e.deal_id)?.name]]);
      return '<div data-event-team></div><div class="ge-detail-grid">'+costs(e)+section('Ficha de produção',summary+(e.notes?'<p class="ge-notes">'+esc(e.notes)+'</p>':'')+
        '<div data-sale>'+confirmation(e)+'</div><div class="ge-panel-foot">'+button('operations','Itens e reservas','box')+(e.status==='confirmed'?button('finish','Concluir evento','check'):'')+'</div>')+'</div>';
    }
    function financialComparison(e) {
      if(e.has_production&&e.estimated_cost==null)return section('Previsto e realizado','<p class="ge-notes">Complete a composição de custos para comparar com os pagamentos.</p>',button('order','Conferir custos','file'));
      const received=Number(e.actual_revenue)||0,paid=Number(e.actual_cost)||0,estimate=Number(e.estimated_cost)||0,quoted=Number(workflow?.confirmation?.price??price(e));
      const max=Math.max(1,received,paid,estimate,quoted);
      const bar=(label,planned,actual)=>'<div class="ge-comparison-row"><strong>'+label+'</strong><div>'+[['Previsto',planned],['Realizado',actual]].map(([kind,value])=>'<div class="ge-bar"><span>'+kind+'</span><i><b class="'+(kind==='Realizado'?'ge-actual':'')+'" style="width:'+Math.round(value/max*100)+'%"></b></i><em>'+brl(value)+'</em></div>').join('')+'</div></div>';
      return section('Previsto e realizado','<div class="ge-comparison">'+bar('Receitas',quoted,received)+bar('Custos operacionais',estimate,paid)+'</div>'+forecastNotice(e));
    }
    function finance(e) {
      const expenses=e.expenses||[];
      return '<div class="ge-metrics ge-three">'+tile('Recebido',brl(e.actual_revenue),'wallet','ge-green')+tile('Pago',brl(e.actual_cost),'receipt','ge-gold')+tile('Saldo realizado',brl(e.actual_balance),'chart')+'</div>'+financialComparison(e)+section('Movimentações do evento',
        expenses.length?'<div class="ge-table-wrap"><table class="ge-table"><thead><tr><th>Lançamento</th><th>Tipo</th><th>Situação</th><th>Valor</th><th></th></tr></thead><tbody>'+expenses.map(x=>'<tr><td><b>'+esc(x.description)+'</b><small>'+esc([x.category,x.occurred_on?date(String(x.occurred_on).slice(0,10)+'T12:00:00'):null].filter(Boolean).join(' · '))+'</small></td><td>'+(x.kind==='revenue'?'Receita':'Despesa')+'</td><td>'+(x.status==='realized'?'Realizado':'Previsto')+'</td><td>'+brl(x.amount)+'</td><td><button class="ge-round" type="button" data-ge="expense" data-id="'+esc(x.id)+'" aria-label="Editar lançamento">'+icon('edit')+'</button></td></tr>').join('')+'</tbody></table></div>':blank('Nenhuma movimentação','Registre uma receita ou despesa vinculada ao evento.','wallet'),button('expense','Novo lançamento','plus'));
    }
    function fiscal(e) {
      const f=workflow?.fiscal;
      return section('Nota fiscal de serviço',facts([['Tomador',f?.customerName||client(e)],['Município da prestação',f?.serviceMunicipality||venue(e)?.city],['Serviço',f?.description||e.name],['Valor do serviço',brl(f?.amountCents!=null?f.amountCents/100:price(e))]])+
        '<div class="ge-panel-foot">'+(workflowError?button('retry','Atualizar dados fiscais','calendar'):button('nfse','Preparar nota fiscal','receipt','ge-primary'))+'</div>');
    }
    function detail(e) {
      const phases=e.proposal_id?tabs.slice(1):tabs;
      if(e.proposal_id&&phase==='budget')phase=e.won_deal_id||testWedding(e)?'production':'proposal';
      const content={budget,production,finance,fiscal,proposal:()=>e.proposal_id?contract(e):'<section class="ge-archive"></section>'};
      const editButton=phase==='proposal'?'':button('edit','Editar evento','edit','ge-white');
      body.innerHTML='<div class="ge-topline">'+button('back','Todos os eventos','back','ge-flat')+'</div><div class="ge-banner ge-detail-banner"><div><div class="ge-banner-meta">'+tag(e)+'<span>Evento #'+esc(e.id)+'</span></div><h2>'+esc(e.name)+'</h2><p>'+[client(e)?icon('people')+' '+esc(client(e)):'',e.starts_at?icon('calendar')+' '+esc(date(e.starts_at))+' · '+esc(time(e.starts_at)):'',selectedVenue(e)?icon('pin')+' '+esc(selectedVenue(e)):''].filter(Boolean).map(text=>'<span class="ge-event-meta">'+text+'</span>').join('')+'</p></div>'+editButton+'</div>'+
        '<div class="ge-phases" role="group" aria-label="Etapas do evento">'+phases.map(([key,title,glyph])=>'<button type="button" data-ge="phase" data-id="'+key+'" aria-pressed="'+(key===phase)+'">'+icon(glyph)+esc(title)+'</button>').join('')+'</div>'+content[phase](e);
      const top=body.querySelector('.ge-topline');
      if(phase!=='proposal'&&phase!=='production')top.insertAdjacentHTML('beforeend',button('order','Custos e ordem de serviço','file','ge-primary'));
      if(phase==='production')window.ApitoEventTeam.mount(body.querySelector('[data-event-team]'),e,{request,refresh,simulation:testWedding(e),icon,esc,brl,selectOptions});
      if(phase==='proposal'&&!e.proposal_id)void archivedProposal(body.querySelector('.ge-archive'),e);
    }
    function draw(){if(selected&&current())detail(current());else list();}

    let sequence=0;
    function openModal(title,fields,saveLabel,onSave) {
      const dialog=document.createElement('dialog');
      dialog.className='ge-dialog';
      const headingId='ge-popup-'+(++sequence);
      dialog.setAttribute('aria-labelledby',headingId);
      dialog.innerHTML='<form><header><span class="ge-tile-icon">'+icon('file')+'</span><h2 id="'+headingId+'">'+esc(title)+'</h2><button type="button" class="ge-round" aria-label="Fechar" data-dismiss>'+icon('close')+'</button></header><div class="ge-form">'+fields+'</div><footer><p role="alert"></p><button type="button" class="ge-btn" data-dismiss>Cancelar</button><button type="submit" class="ge-btn ge-primary">'+esc(saveLabel)+'</button></footer></form>';
      document.body.append(dialog);
      const form=dialog.querySelector('form'),error=dialog.querySelector('[role=alert]');let busy=false;
      const dismiss=()=>{if(!busy)dialog.close();};
      dialog.querySelectorAll('[data-dismiss]').forEach(b=>b.onclick=dismiss);
      dialog.addEventListener('close',()=>dialog.remove(),{once:true});
      dialog.addEventListener('cancel',ev=>{if(busy)ev.preventDefault();});
      dialog.onclick=ev=>{if(ev.target===dialog)dismiss();};
      form.onsubmit=async ev=>{
        ev.preventDefault();if(busy)return;busy=true;
        const values=Object.fromEntries(new FormData(form));
        form.inert=true;form.setAttribute('aria-busy','true');error.textContent='';
        try {const message=await onSave(values);dialog.close();await refresh(message||'Alteração salva.');}
        catch(err){error.textContent=err.message;}
        finally {busy=false;form.inert=false;form.removeAttribute('aria-busy');}
      };
      dialog.showModal();
      return form;
    }
    const field=(label,name,value='',type='text',attrs='',wide=false)=>'<label class="'+(wide?'ge-wide':'')+'">'+esc(label)+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+attrs+'></label>';
    const select=(label,name,choices,value='',wide=false)=>'<label class="'+(wide?'ge-wide':'')+'">'+esc(label)+'<select name="'+name+'">'+selectOptions(choices,value)+'</select></label>';
    const namedOptions=(rows,label='Selecionar…')=>[['',label],...rows.map(r=>[r.id,r.name])];
    const lineTextarea=(label,name,value)=>'<label class="ge-wide">'+esc(label)+'<textarea name="'+name+'" rows="3" maxlength="3000">'+esc(value)+'</textarea></label>';
    const lookupValue=row=>row?row.name+' (#'+row.id+')':'';
    function searchField(label,name,id,rows) {
      const initial=lookup(rows,id);
      return '<label>'+esc(label)+'<input name="'+name+'" type="search" autocomplete="off" list="ge-list-'+name+'" placeholder="Buscar por nome" value="'+esc(initial?lookupValue(initial):id?'#'+id:'')+'"><datalist id="ge-list-'+name+'"></datalist></label>';
    }
    function registerSearch(form,name,rows){
      const control=form.elements[name],list=form.querySelector('#ge-list-'+name);
      function populate(){
        control.setCustomValidity('');
        const q=fold(control.value);
        list.replaceChildren(...rows.filter(row=>!q||fold(row.name).includes(q)||fold(row.email).includes(q)).slice(0,35).map(row=>{const o=document.createElement('option');o.value=lookupValue(row);o.label=row.email||row.company||'';return o;}));
      }
      control.addEventListener('input',populate);control.addEventListener('focus',populate);
    }
    function getLookup(form,name,rows,original) {
      const control=form.elements[name],txt=control.value.trim();
      if(!txt)return null;if(original&&txt==='#'+original)return original;
      const chosen=rows.find(r=>lookupValue(r)===txt);
      if(chosen)return chosen.id;
      throw Error('Escolha uma das sugestões de '+(name==='contact_id'?'contato.':'oportunidade.'));
    }
    async function editEvent(e={}) {
      if(loadDirectory){
        notice('Carregando opções de vínculo…');
        const ticket=revision;
        try{
          const all=await loadDirectory();
          if(!root.isConnected||ticket!==revision)return;
          contacts=all.contacts;deals=all.deals;
          for(const row of contacts)contactMap.set(String(row.id),row);
          for(const row of deals)dealMap.set(String(row.id),row);
          loadDirectory=null;notice();
        }catch(error){notice(error.message,true);return;}
      }
      const opts=namedOptions(records.venues,'Local a definir'), partners=namedOptions(records.partners,'Sem parceiro');
      const form=openModal(e.id?'Editar evento':'Novo evento',
        field('Nome do evento','name',e.name,'text','required maxlength="160" autofocus',true)+searchField('Contato do cliente','contact_id',e.contact_id,contacts)+searchField('Oportunidade','deal_id',e.deal_id,deals)+
        field('Início','starts_at',localInput(e.starts_at),'datetime-local')+field('Término','ends_at',localInput(e.ends_at),'datetime-local')+
        select('Local do evento','venue_id',opts,e.venue_id)+select('Parceiro principal','partner_id',partners,e.partner_id)+
        '<h3 class="ge-wide">Condições comerciais</h3>'+field('Margem desejada (%)','target_margin',e.target_margin??33,'number','min="0" max="99.99" step=".01" required')+
        field('Impostos (%)','tax_percent',e.tax_percent??0,'number','min="0" max="99.99" step=".01" required')+
        field('Comissão (%)','commission_percent',e.commission_percent??0,'number','min="0" max="99.99" step=".01" required')+
        field('Preço negociado (R$)','proposal_price',e.proposal_price??'','number','min="0" step=".01" placeholder="Usar preço calculado"')+lineTextarea('Observações internas','notes',e.notes??''),
        e.id?'Salvar alterações':'Criar evento',async v=>{
          v.contact_id=getLookup(form,'contact_id',contacts,e.contact_id);v.deal_id=getLookup(form,'deal_id',deals,e.deal_id);
          for(const key of ['starts_at','ends_at'])v[key]=v[key]?new Date(v[key]).toISOString():null;
          const payload={...v,status:e.status||'draft',staffing_event_id:e.staffing_event_id||null};
          const val=await request('/api/operations/events'+(e.id?'/'+e.id:''),e.id?'PUT':'POST',payload);
          selected=val.id;phase='budget';return e.id?'Evento atualizado.':'Evento criado.';
        });
      registerSearch(form,'contact_id',contacts);registerSearch(form,'deal_id',deals);
      if(e.won_deal_id||e.proposal_id)form.elements.deal_id.readOnly=true;
      if(e.proposal_id){
        for(const name of ['proposal_price','tax_percent','commission_percent','target_margin'])form.elements[name].readOnly=true;
        form.querySelector('.ge-form').insertAdjacentHTML('beforeend','<p class="ge-wide ge-footnote">O valor está vinculado à proposta. Ajuste taxas e custos em Custos e ordem de serviço.</p>');
      }
    }
    function editItem(e,id) {
      const i=lookup(e.items||[],id)||{};
      const options=[['','Personalizado'],...(records.catalog||[]).map(r=>['c'+r.id,r.name+' · Catálogo']),...(records.inventory||[]).map(r=>['i'+r.id,r.name+' · Estoque'])];
      const form=openModal(i.id?'Editar item':'Adicionar item',select('Origem do item','source',options,i.catalog_id?'c'+i.catalog_id:i.inventory_id?'i'+i.inventory_id:'',true)+
        field('Descrição','name',i.name,'text','required maxlength="180"',true)+field('Quantidade','quantity',i.quantity??1,'number','required min=".001" step=".001"')+
        field('Custo unitário (R$)','unit_cost',i.unit_cost??0,'number','required min="0" step=".01"')+
        field('Preço unitário (R$)','unit_price',i.unit_price??0,'number','required min="0" step=".01"'),
        'Salvar item',async({source,...v})=>{
          const chosen=source.slice(1);
          v.catalog_id=source.startsWith('c')?chosen:null;v.inventory_id=source.startsWith('i')?chosen:null;
          await request('/api/operations/events/'+e.id+'/items'+(i.id?'/'+i.id:''),i.id?'PUT':'POST',v);
        });
      form.elements.source.onchange=()=>{
        const key=form.elements.source.value;
        const source=lookup(key.startsWith('c')?records.catalog:records.inventory,key.slice(1));
        if(source){form.elements.namedItem('name').value=source.name;form.elements.unit_cost.value=source.cost||0;form.elements.unit_price.value=source.price||0;}
      };
    }
    function editExpense(e,id){
      const x=lookup(e.expenses||[],id)||{};
      const managed=x.sale_forecast&&x.kind==='expense';
      const form=openModal(x.id?'Editar lançamento':'Novo lançamento',(managed?'<p class="ge-wide ge-notes">A previsão acompanha a ficha de produção. Para registrar um pagamento, selecione Realizado e informe o valor pago.</p>':'')+field('Descrição','description',x.description,'text','required maxlength="240"',true)+
        select('Tipo','kind',[['expense','Despesa'],['revenue','Receita']],x.kind)+select('Situação','status',[['planned','Previsto'],['realized','Realizado']],x.status)+
        field('Valor (R$)','amount',x.amount,'number','required min=".01" step=".01"')+field('Vencimento ou baixa','occurred_on',x.occurred_on?.slice(0,10),'date')+
        field('Categoria','category',x.category,'text','maxlength="120"')+select('Fornecedor ou parceiro','partner_id',namedOptions(records.partners,'Sem parceiro'),x.partner_id),'Salvar lançamento',async v=>{
          await request('/api/operations/events/'+e.id+'/expenses'+(x.id?'/'+x.id:''),x.id?'PUT':'POST',v);
        });
      if(managed){
        form.elements.kind.querySelector('[value="revenue"]').disabled=true;
        const adjust=()=>{
          const locked=form.elements.status.value==='planned';
          form.elements.amount.readOnly=locked;
          if(locked)form.elements.amount.value=x.amount;
        };
        form.elements.status.onchange=adjust;
        adjust();
      }
    }
    function confirmEvent(e,reconcile=false){
      const action=reconcile?'Atualizar previsão':e.won_deal_id?'Preparar reservas e financeiro':'Confirmar venda';
      const description=reconcile?'Atualize a despesa prevista com a ficha de produção. Pagamentos e lançamentos manuais serão preservados.':e.won_deal_id?'A equipe vem da proposta. Confira o vencimento antes de gerar as reservas e previsões financeiras.':'Registre o aceite para preparar as reservas e as previsões financeiras do evento.';
      openModal(action,'<div class="ge-wide ge-confirm"><h3>'+esc(e.name)+'</h3><strong>Venda de '+brl(price(e))+'</strong><p>Custo previsto de '+brl(e.estimated_cost)+' com comissão e imposto inclusos.</p><p>'+description+'</p></div>'+
        (reconcile?'':field('Vencimento do recebimento','dueOn','','date','',true)),
        action,async values=>{
          await request('/api/event-workflow/'+e.id+'/confirm','POST',{confirm:true,expectedPrice:price(e).toFixed(2),...(values.dueOn?{dueOn:values.dueOn}:{})});
          if(reconcile)return 'Previsão de despesas atualizada.';
          return e.won_deal_id?'Reservas e previsões financeiras preparadas.':'Venda confirmada.';
        });
    }
    root.addEventListener('click',ev=>{
      const b=ev.target.closest('[data-ge]'),row=ev.target.closest('tr[data-row]');
      if(!b&&!row)return;
      const compact=window.matchMedia?.('(max-width: 760px)').matches;
      const a=b?.dataset.ge||'open',id=b?.dataset.id||row?.dataset.row,e=records&&current();
      if(a==='retry'){void refresh();return;}
      if(a==='new'){editEvent();return;}
      if(a==='clear'){filter='';search='';page=1;list();return;}
      if(a==='prev'||a==='next'){page+=a==='prev'?-1:1;drawRows();return;}
      if(a==='open'){
        void openEvent(id);
        if(compact)body.querySelector('.ge-topline')?.scrollIntoView({block:'start'});
        return;
      }
      if(a==='back'){
        const previous=selected;
        revision++;selected=null;notice();draw();
        if(compact){
          const target=Array.from(body.querySelectorAll('[data-row] button')).find(btn=>btn.dataset.id===String(previous));
          target?.focus({preventScroll:true});
          (target||body).scrollIntoView({block:target?'center':'start'});
        }
        return;
      }
      if(!e)return;
      if(a==='phase'&&phase!==id){
        phase=id;notice();draw();
        if(compact){
          const active=body.querySelector('.ge-phases [aria-pressed=true]');
          active?.focus({preventScroll:true});
          active?.scrollIntoView({block:'start',inline:'center'});
        }
      }
      if(a==='order')return window.ServiceOrders.open({apiFetch,eventId:e.id,onUpdate:()=>refresh()});
      if(a==='edit')editEvent(e);
      if(a==='item')editItem(e,id);
      if(a==='expense')editExpense(e,id);
      if(a==='confirm')confirmEvent(e);
      if(a==='reconcile'&&workflow?.confirmation)confirmEvent(e,true);
      if(a==='finish')openModal('Concluir evento','<div class="ge-wide ge-confirm"><h3>'+esc(e.name)+'</h3><p>Encerrar a produção e marcar o evento como concluído?</p>'+facts([['Receitas realizadas',brl(e.actual_revenue)],['Despesas realizadas',brl(e.actual_cost)],['Saldo realizado',brl(e.actual_balance)]])+'</div>','Concluir evento',async()=>{await request('/api/event-workflow/'+e.id+'/complete','POST',{confirm:true});return 'Evento concluído.';});
      if(a==='travel')window.EventTravel.open({...e,venue_city:venue(e)?.city},{apiFetch,onSaved:()=>refresh()});
      if(a==='operations')navigate('operations',{eventId:e.id,focusFinance:false});
      if(a==='nfse'&&workflow?.fiscal)navigate('nfse',{eventId:e.id,prefill:workflow.fiscal});
    });
    notice('Carregando eventos…');void refresh();
  }
  return {render};
})();
