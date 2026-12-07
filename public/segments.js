const ContactSegments = (() => {
  const kinds = {'':'Qualquer evento',created:'Virou oportunidade',won:'Conversão em cliente',lost:'Oportunidade perdida',approved:'Orçamento aprovado',event:'Data do evento contratado ou orçado'};
  const options = pairs => Object.entries(pairs).map(([value,name]) => '<option value="'+value+'">'+name+'</option>').join('');
  function match(person, events, criteria) {
    if (criteria.groups) {
      const hits = criteria.groups.map(group => match(person,events,group));
      if (criteria.mode === 'all' ? hits.some(hit => !hit) : hits.every(hit => !hit)) return null;
      return [...new Set(hits.filter(Boolean).flat())];
    }
    const {kind,origin,from,to,profile} = criteria;
    const hasEmail = Boolean(person.email?.trim()), hasPhone = Boolean(person.phone?.trim());
    if ((profile === 'email' || profile === 'both') && !hasEmail ||
        (profile === 'phone' || profile === 'both') && !hasPhone ||
        profile === 'company' && !person.company) return null;
    const evidence = events.filter(e => (!kind || e.kind === kind) && (!origin || e.origin === origin) &&
      (!from || e.day && e.day >= from) && (!to || e.day && e.day <= to));
    if ((kind || origin || from || to) && !evidence.length) return null;
    return evidence;
  }
  function csvCell(value) {
    let text = String(value ?? '');
    if (/^\s*[=+@-]|^[\t\r\n]/.test(text)) text = "'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  }
  const symbols = {
    rules:'<path d="M3 4h18l-7 8v6l-4 2v-8z"/>',
    people:'<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5"/>',
    download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
    save:'<path d="M5 4h12l3 3v13H4V4zM8 4v5h8V4M8 20v-6h8v6"/>',
    plus:'<path d="M12 5v14M5 12h14"/>', close:'<path d="m6 6 12 12M18 6 6 18"/>',
    right:'<path d="m9 5 7 7-7 7"/>',left:'<path d="m15 5-7 7 7 7"/>',
    calendar:'<rect x="4" y="5" width="16" height="16" rx="3"/><path d="M4 10h16M8 3v4m8-4v4"/>',
    location:'<path d="M19 10c0 5-7 10-7 10S5 15 5 10a7 7 0 1 1 14 0z"/><circle cx="12" cy="10" r="2"/>',
    refresh:'<path d="M20 7v5h-5m5 0a8 8 0 1 0-2 5"/>',
    lists:'<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h.1m3 0h5m-8 6h.1m3 0h5"/>',
    trash:'<path d="M3 6h18M9 6V4h6v2M6 6l1 14h10l1-14M10 10v6m4-6v6"/>'
  };
  const icon = name => '<svg class="seg-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+symbols[name]+'</svg>';
  const origins = {'':'Todas as origens',Kommo:'Kommo',MeEventos:'MeEventos','CRM Apito':'CRM Apito'};
  const profiles = {'':'Qualquer contato',email:'Com e-mail',phone:'Com telefone',both:'Com e-mail e telefone',company:'Com empresa vinculada'};
  const periods = {all:'Todo o histórico',year:'Ano',month:'Mês e ano',day:'Dia específico',since:'A partir de',until:'Até',range:'Intervalo'};
  const formatNumber = new Intl.NumberFormat('pt-BR');
  const fmt = value => formatNumber.format(value);

  function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function listCriteriaSummary(criteria) {
    const groups = criteria?.groups || [criteria || {}];
    const fields = new Set();
    for (const group of groups) {
      if (group.kind) fields.add(kinds[group.kind] || 'Evento comercial');
      if (group.origin) fields.add(group.origin);
      if (group.profile) fields.add(profiles[group.profile] || 'Perfil do contato');
      if (group.from || group.to) fields.add('Período definido');
    }
    return {fields:[...fields],groups:groups.length};
  }

  function selectField(label, name, choices) {
    return '<label>'+label+'<select name="'+name+'">'+options(choices)+'</select></label>';
  }

  function filterField(label, name, choices, symbol) {
    return '<div class="seg-filter seg-filter-card"><div class="seg-filter-title">'+icon(symbol)+
      '<label for="seg-'+name+'-FIELD">'+label+'</label><button type="button" class="seg-clear" data-clear="'+name+
      '" aria-label="Limpar '+label.toLocaleLowerCase('pt-BR')+'">'+icon('close')+'</button></div>'+
      '<div class="seg-filter-control"><span class="seg-operator" aria-hidden="true">'+(name==='kind'?'Registrado como':'É igual a')+
      '</span><select id="seg-'+name+'-FIELD" name="'+name+'">'+options(choices)+'</select></div></div>';
  }

  function periodFor({from,to}) {
    if (!from) return to ? 'until' : 'all';
    if (!to) return 'since';
    if (from === to) return 'day';
    if (from.endsWith('-01-01') && to === from.slice(0,4)+'-12-31') return 'year';
    if (from.endsWith('-01') && to === monthEnd(from.slice(0,7))) return 'month';
    return 'range';
  }

  function monthEnd(value) {
    const [y,m] = value.split('-').map(Number);
    return value+'-'+new Date(Date.UTC(y,m,0)).getUTCDate();
  }

  async function mount(root, loadContext, apiFetch, openRecord, navigate) {
    const body = element('section','seg-workspace');
    body.setAttribute('aria-label','Segmentação de contatos');
    root.replaceChildren(body);
    let view = 0;
    let editorRequest;
    const current = version => body.isConnected && version===view;

    function action(className, label, symbol, onClick) {
      const button = element('button',className);
      button.type='button';
      if (symbol) button.innerHTML=icon(symbol);
      button.append(document.createTextNode(label));
      button.onclick=onClick;
      return button;
    }

    async function showLibrary(message = '') {
      const version=++view;
      editorRequest?.abort();
      body.innerHTML=`
        <div class="seg-library-view">
          <header class="seg-intro"><span class="seg-heading-icon">${icon('people')}</span>
            <div><h1>Segmentação de contatos</h1><p>Consulte e organize suas listas de contatos.</p></div>
            <button type="button" class="seg-back seg-home-link" aria-label="Voltar ao Dashboard" title="Voltar ao Dashboard">${icon('left')}</button>
            <button type="button" class="seg-primary seg-library-create">${icon('plus')}Criar lista segmentada</button>
          </header>
          <section class="seg-list-shell" aria-labelledby="seg-lists-title">
            <div class="seg-list-head"><div class="seg-panel-copy"><h2 id="seg-lists-title">Listas segmentadas <span class="seg-list-count" hidden></span></h2></div>
              <input class="seg-list-search" type="search" placeholder="Buscar lista" aria-label="Buscar lista" disabled>
            </div>
            <p class="seg-list-status" role="status">Carregando listas…</p>
            <div class="seg-list-grid"></div>
          </section>
        </div>`;
      const create=body.querySelector('.seg-library-create');
      create.onclick=()=>openEditor(null,lists);
      body.querySelector('.seg-home-link').onclick=()=>navigate('dashboard');
      const grid=body.querySelector('.seg-list-grid'), status=body.querySelector('.seg-list-status');
      const search=body.querySelector('.seg-list-search'), count=body.querySelector('.seg-list-count');
      let lists=[];

      function draw() {
        const term=search.value.trim().toLocaleLowerCase('pt-BR');
        const visible=lists.filter(list=>list.name.toLocaleLowerCase('pt-BR').includes(term));
        count.textContent=fmt(lists.length);
        count.hidden=false;
        grid.replaceChildren(...visible.map(card));
        if (!visible.length) {
          const empty=element('div','seg-library-empty');
          const illustration=element('span','seg-heading-icon');
          illustration.innerHTML=icon('lists');
          empty.append(illustration,element('h3','',term?'Nenhuma lista encontrada':'Nenhuma lista segmentada'),
            element('p','',term?'Tente outro nome.':'Crie uma lista para guardar os critérios de um público.'));
          if (!term) empty.append(action('seg-primary','Criar lista segmentada','plus',()=>openEditor(null,lists)));
          grid.append(empty);
        }
      }

      function card(list) {
        const item=element('article','seg-list-card');
        const head=element('div','seg-list-card-head');
        const mark=element('span','seg-heading-icon');
        mark.innerHTML=icon('lists');
        const summary=listCriteriaSummary(list.criteria);
        const copy=element('div','');
        copy.append(element('h3','',list.name),element('p','',summary.fields.length
          ? fmt(summary.groups)+(summary.groups===1?' grupo de critérios':' grupos de critérios')
          : 'Todos os contatos'));
        head.append(mark,copy);
        item.append(head);
        if (summary.fields.length) {
          const tags=element('ul','seg-list-tags');
          for (const field of summary.fields) tags.append(element('li','',field));
          item.append(tags);
        }
        const actions=element('div','seg-list-actions');
        const remove=action('seg-secondary seg-list-delete seg-danger','Excluir','trash',()=>confirmDelete(list,remove));
        remove.setAttribute('aria-label','Excluir lista '+list.name);
        const open=action('seg-secondary','Abrir lista','right',()=>openEditor(list.id,lists));
        open.setAttribute('aria-label','Abrir lista '+list.name);
        actions.append(open,remove);
        item.append(actions);
        return item;
      }

      function confirmDelete(list, trigger) {
        const dialog=element('dialog','seg-list-dialog');
        const title=element('h2','','Excluir lista segmentada?');
        title.id='seg-delete-heading';
        dialog.setAttribute('aria-labelledby',title.id);
        const error=element('p','seg-notice');
        error.setAttribute('role','status');
        const controls=element('div','seg-list-dialog-actions');
        const cancel=action('seg-secondary','Cancelar',null,()=>dialog.close());
        const confirm=action('seg-primary seg-danger','Excluir lista',null,async ()=>{
          confirm.disabled=cancel.disabled=true;
          error.textContent='';
          try {
            const response=await apiFetch('/api/contact-segments/lists/'+encodeURIComponent(list.id),{method:'DELETE'});
            const result=await response.json();
            if (!response.ok || !result.deleted) throw Error(result.error || 'Não foi possível excluir a lista.');
            if (!current(version)) return;
            lists=lists.filter(item=>String(item.id)!==String(list.id));
            if (!lists.length) search.value='';
            dialog.close();
            status.textContent='Lista excluída: '+list.name+'.';
            draw();
            create.focus();
          } catch (failure) {
            if (current(version)) error.textContent=failure.message;
          } finally {confirm.disabled=cancel.disabled=false;}
        });
        controls.append(cancel,confirm);
        dialog.append(title,element('p','','A lista “'+list.name+'” será excluída. Os contatos continuarão no CRM.'),error,controls);
        dialog.addEventListener('cancel',event=>{if(confirm.disabled)event.preventDefault();});
        dialog.addEventListener('close',()=>{dialog.remove();if(trigger.isConnected)trigger.focus();},{once:true});
        body.querySelector('.seg-library-view').append(dialog);
        dialog.showModal();
        cancel.focus();
      }

      try {
        const response=await apiFetch('/api/contact-segments/lists');
        if (!response.ok) throw Error();
        const payload=await response.json();
        if (!current(version)) return;
        lists=payload.lists;
        search.disabled=false;
        search.oninput=draw;
        status.textContent=message;
        draw();
      } catch {
        if (!current(version)) return;
        status.textContent='Não foi possível carregar as listas.';
        grid.append(action('seg-secondary','Tentar novamente','refresh',()=>showLibrary()));
      }
    }

    function openEditor(id, lists) {
      const version=++view;
      renderEditor(lists.slice(),id,version);
    }

    function renderEditor(lists, initialId, version) {
      const byContact = new Map();
      let jobs = new Map();
      let data,directory;
      let previewReady=false, previewMessage='';
      function indexHistory(records) {
        byContact.clear();
        for (const event of records) {
          if (!byContact.has(event.contact_id)) byContact.set(event.contact_id,[]);
          byContact.get(event.contact_id).push(event);
        }
      }
      body.innerHTML = `
        <header class="seg-intro"><span class="seg-heading-icon">${icon('people')}</span>
          <div><h1>Segmentação de contatos</h1><p>Crie listas segmentadas combinando critérios como eventos, origem, perfil e histórico de relacionamento.</p></div>
          <button type="button" class="seg-back seg-home-link" title="Voltar às listas" aria-label="Voltar às listas">${icon('left')}</button>
        </header>
        <nav class="seg-steps" aria-label="Etapas da segmentação">
          <button type="button" class="seg-step" data-step="criteria" aria-current="step"><b>1</b><span><strong>Defina os critérios</strong><small>Escolha os filtros da sua lista</small></span></button>
          <button type="button" class="seg-step" data-step="review"><b>2</b><span><strong>Revise os contatos</strong><small>Veja o resultado da segmentação</small></span></button>
          <button type="button" class="seg-step" data-step="save"><b>3</b><span><strong>Salve sua lista</strong><small>Nomeie e utilize depois</small></span></button>
        </nav>
        <div class="seg-layout">
          <section class="seg-builder" aria-labelledby="seg-builder-title">
            <div class="seg-panel-head"><span class="seg-heading-icon">${icon('rules')}</span><div class="seg-panel-copy"><h2 id="seg-builder-title">1. Defina os critérios da segmentação</h2><p>Combine filtros para encontrar os contatos que deseja.</p></div><span class="seg-counter" hidden></span></div>
            <div class="seg-mode"><span id="seg-mode-label" title="Cada grupo exige todos os critérios preenchidos. Escolha se o contato deve corresponder a todos os grupos ou a qualquer um deles.">Como combinar os filtros? ⓘ</span><div class="seg-toggle" role="group" aria-labelledby="seg-mode-label"><button type="button" data-mode="all" aria-pressed="false">Todos (E)</button><button type="button" data-mode="any" aria-pressed="true">Qualquer um (OU)</button></div></div>
            <div class="seg-groups"></div>
            <button type="button" class="seg-add" data-add>${icon('plus')}Adicionar filtro</button>
            <div class="seg-save"><label for="seg-name">Nome da lista</label><div class="seg-save-row"><input id="seg-name" name="listName" maxlength="100" placeholder="Ex.: Clientes convertidos em 2026"><button type="button" class="seg-primary" data-save>${icon('save')}Criar lista ${icon('right')}</button></div></div>
            <details class="seg-library"><summary>Listas salvas</summary><label>Escolher lista<select name="saved"><option value="">Nova segmentação</option></select></label></details>
            <small class="seg-draft" hidden>Regras alteradas. Dê um nome para salvar esta versão como nova lista.</small>
            <p class="seg-notice" role="status"></p>
          </section>
          <section class="seg-preview" aria-labelledby="seg-preview-title">
            <div class="seg-panel-head"><span class="seg-heading-icon">${icon('people')}</span><div class="seg-panel-copy"><h2 id="seg-preview-title" tabindex="-1">Resultado da segmentação</h2><p>Contatos que atendem aos critérios definidos.</p></div><button type="button" class="seg-secondary seg-refresh">${icon('refresh')}Atualizar resultado</button></div>
            <div class="seg-summary"><div class="seg-summary-count"><strong class="seg-total">—</strong><span>contatos encontrados</span></div><div class="seg-summary-share"><span class="seg-ring" aria-hidden="true"></span><div><strong class="seg-percentage">—</strong><small class="seg-share"></small></div></div></div>
            <div class="seg-results-head"><h3>Pré-visualização dos contatos</h3><button class="seg-export seg-secondary" type="button" data-export>${icon('download')}<span class="seg-export-label">Exportar CSV</span></button></div>
            <div class="seg-results"></div><div class="seg-pagination"></div>
            <details class="seg-preview-tools"><summary>Opções da lista</summary>
            <label>Filtrar por dados de contato<select data-channel><option value="">Todos os contatos da lista</option><option value="email">Com e-mail</option><option value="phone">Com telefone</option><option value="both">Com e-mail e telefone</option></select></label>
            <div class="seg-transfer" data-transfer hidden><label>Etapa de oportunidades<select data-stage></select></label><button type="button" class="seg-primary" data-send>Enviar lista para oportunidades</button><p role="status" data-progress></p></div>
            </details>
          </section>
        </div>`;
      const find = selector => body.querySelector(selector);
      const groups = find('.seg-groups'), saved = find('[name=saved]'), listName = find('[name=listName]');
      const preview = find('.seg-results'), notice = find('.seg-notice'), pagination = find('.seg-pagination');
      const save = find('[data-save]'), download = find('[data-export]');
      const editors = new Map();
      const pageSize = 5;
      const selected = new Set();
      let groupOrdinal = 0;
      const collator = new Intl.Collator('pt-BR',{sensitivity:'base',numeric:true});
      let sortKey = '', sortDirection = 1;
      let mode = 'any', results = [], offset = 0, saving = false, savedRules = '';

      let savedName = '';
      find('.seg-back').onclick = () => {
        if (saving || sending) return;
        const changed=JSON.stringify(readCriteria())!==savedRules || listName.value.trim()!==savedName;
        if (!changed || window.confirm('Voltar às listas e descartar as alterações deste rascunho?')) void showLibrary();
      };
      const stepButtons = [...body.querySelectorAll('[data-step]')];
      function activateStep(step) {
        for (const button of stepButtons) {
          if (button.dataset.step===step) button.setAttribute('aria-current','step');
          else button.removeAttribute('aria-current');
        }
      }
      for (const button of stepButtons) button.onclick = () => {
        const step = button.dataset.step;
        activateStep(step);
        ({criteria:find('[data-mode]'),review:find('#seg-preview-title'),save:listName})[step].focus();
      };
      listName.onfocus = () => activateStep('save');
      groups.onfocusin = () => activateStep('criteria');

      const transfer=find('[data-transfer]'), stage=find('[data-stage]'), send=find('[data-send]'), progress=find('[data-progress]');
      stage.add(new Option('Selecione a etapa',''));
      let sending=false;
      function updateTransfer() {
        transfer.hidden=!saved.value;
        send.disabled=sending || !stage.value || !results.length;
      }
      stage.onchange=updateTransfer;
      send.onclick=async () => {
        if (sending || !saved.value || !stage.value || !results.length) return;
        const destination=stage.value, people=exportRows().map(row=>row.person);
        if (!window.confirm('Enviar '+fmt(people.length)+' contatos para '+stageLabel(destination)+'? Cada oportunidade incluirá a empresa vinculada. Contatos que já têm oportunidade nessa etapa serão ignorados.')) return;
        sending=true;
        const controls=[...body.querySelectorAll('button,input,select')].filter(node=>!node.disabled);
        controls.forEach(node=>node.disabled=true);
        let created=0, skipped=0;
        try {
          const response=await apiFetch('/api/crm');
          if (!response.ok) throw Error('Falha ao consultar as oportunidades.');
          const existing=(await response.json()).deals;
          const present=new Set(existing.filter(deal=>deal.stage===destination).map(deal=>deal.contact));
          for (const person of people) {
            if (present.has(person.id)) {skipped++;continue;}
            const deal={name:person.name, contact:person.id, company:person.company || null, amount:0, stage:destination, notes:''};
            const res=await apiFetch('/api/deals',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...deal,fromSegment:true})});
            if (!res.ok) throw Error('O CRM interrompeu o envio.');
            const {id,skipped:alreadyPresent}=await res.json();
            if (alreadyPresent) {skipped++;continue;}
            data.deals.unshift({...deal,id});
            present.add(person.id);
            created++;
            progress.textContent=fmt(created)+' oportunidades criadas.';
          }
          progress.textContent=fmt(created)+' oportunidades criadas e '+fmt(skipped)+' contatos já presentes na etapa.';
        } catch {progress.textContent='Envio interrompido. '+fmt(created)+' criações confirmadas. Você pode retomar o envio.';}
        finally {sending=false;controls.forEach(node=>node.disabled=false);updateTransfer();}
      };
      function updateGroups() {
        const counter = find('.seg-counter');
        counter.textContent = editors.size+' grupos';
        counter.hidden = editors.size < 2;
        find('[data-add]').disabled = editors.size >= 30;
        for (const [index,group] of [...editors.keys()].entries()) {
          const title = 'Grupo '+(index+1);
          group.querySelector('legend').textContent = title;
          group.querySelector('.seg-group-title').textContent = title;
          group.querySelector('.seg-group-head').hidden = editors.size < 2;
          const remove = group.querySelector('.seg-remove');
          remove.disabled = editors.size===1;
          remove.setAttribute('aria-label','Remover '+title.toLowerCase());
          const connector = group.previousElementSibling;
          if (connector?.classList.contains('seg-connector')) connector.remove();
          if (index) group.before(element('div','seg-connector',mode==='any'?'OU':'E'));
        }
        body.querySelectorAll('[data-mode]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.mode===mode)));
      }

      function addGroup(initial = {}) {
        const group = element('fieldset','seg-group');
        const filters = filterField('Evento comercial','kind',kinds,'calendar')+
          filterField('Origem do evento','origin',origins,'location')+
          filterField('Perfil do contato','profile',profiles,'people');
        group.innerHTML = '<legend class="sr-only"></legend><div class="seg-group-head"><strong class="seg-group-title"></strong><button type="button" class="seg-remove" title="Remover grupo">'+icon('close')+'</button></div><div class="seg-fields">'+
          filters.replaceAll('FIELD',String(++groupOrdinal))+'</div><details class="seg-period"><summary>Período do evento</summary>'+
          selectField('Intervalo','period',periods)+'<div class="seg-dates"></div></details>';
        groups.append(group);
        const input = key => group.querySelector('[name="'+key+'"]');
        for (const key of ['kind','origin','profile']) input(key).value = initial[key] || '';
        input('period').value = periodFor(initial);
        group.querySelector('.seg-period').open = input('period').value !== 'all';
        const dateFields = group.querySelector('.seg-dates');
        function drawDates() {
          const unit = input('period').value;
          const type = {year:'number',month:'month',day:'date',since:'date',until:'date',range:'date'}[unit];
          const label = {year:'Ano',month:'Mês',day:'Dia',since:'Desde',until:'Até',range:'De'}[unit];
          dateFields.innerHTML = type ? '<label>'+label+'<input required name="start" type="'+type+'" '+(unit==='year'?'min="1000" max="9999"':'')+'></label>'+(unit==='range'?'<label>Até<input required name="end" type="date"></label>':'') : '';
        }
        drawDates();
        if (initial.from && input('start')) {
          const unit = input('period').value;
          input('start').value = unit==='year' ? initial.from.slice(0,4) : unit==='month' ? initial.from.slice(0,7) : initial.from;
        }
        if (initial.to && input('period').value==='until') input('start').value=initial.to;
        if (initial.to && input('end')) input('end').value = initial.to;
        editors.set(group,() => {
          const unit = input('period').value;
          let from = input('start')?.value || '', to = from;
          if (unit !== 'all' && (!from || !input('start').validity.valid)) return {error:'Preencha o período do grupo.'};
          if (unit==='year') { to=from+'-12-31'; from+='-01-01'; }
          if (unit==='month') { to=monthEnd(from); from+='-01'; }
          if (unit==='range') {
            to=input('end').value;
            if (!to || !input('end').validity.valid) return {error:'Preencha a data final do grupo.'};
            if (from>to) return {error:'A data final deve ser igual ou posterior à inicial.'};
          }
          if (unit==='since') to='';
          if (unit==='until') from='';
          return {kind:input('kind').value,origin:input('origin').value,profile:input('profile').value,from,to};
        });
        group.onchange = event => {
          if (event.target === input('period')) drawDates();
          editRules();
        };
        for (const button of group.querySelectorAll('[data-clear]')) button.onclick = () => {
          const field = input(button.dataset.clear);
          field.value = '';
          field.focus();
          editRules();
        };
        group.querySelector('.seg-remove').onclick = () => {
          const adjacent = group.nextElementSibling?.nextElementSibling || group.previousElementSibling?.previousElementSibling;
          const connector = group.previousElementSibling || group.nextElementSibling;
          if (connector?.classList.contains('seg-connector')) connector.remove();
          editors.delete(group);
          group.remove();
          updateGroups();
          editRules();
          adjacent?.querySelector('select')?.focus();
        };
        return group;
      }

      function readCriteria() {
        const rules = [];
        for (const read of editors.values()) {
          const rule = read();
          if (rule.error) return rule;
          if (editors.size>1 && Object.values(rule).every(v=>!v)) return {error:'Escolha uma condição em cada grupo ou remova o grupo vazio.'};
          rules.push(rule);
        }
        return {mode,groups:rules};
      }

      function latestHistory(records, requireDate = false) {
        return records.reduce((latest, record) => {
          if (requireDate && (!record.day || record.kind==='event')) return latest;
          return !latest || (record.day || '') > (latest.day || '') ? record : latest;
        }, null);
      }

      function exportRows() {
        return selected.size ? results.filter(({person})=>selected.has(String(person.id))) : results;
      }

      function addContactRow({person,job,company,origin,day}) {
        const row = element('tr','seg-person');
        const id = String(person.id);
        const name = person.name || 'Contato sem nome';
        const words = name.trim().split(/\s+/);
        const avatar = element('span','seg-avatar',((words[0]?.[0]||'')+(words.length>1?words.at(-1)[0]:'')).toLocaleUpperCase('pt-BR'));
        avatar.setAttribute('aria-hidden','true');
        const identity = element('span','seg-person-main');
        identity.append(element('strong','',name),element('small','',person.email || person.phone || ''));
        const open = () => openRecord('contacts',person.id,()=>current(version));
        const contact = element('button','seg-contact');
        contact.type = 'button';
        contact.onclick = open;
        contact.append(avatar,identity);
        const action = element('button','seg-row-action','⋯');
        action.type = 'button';
        action.setAttribute('aria-label','Abrir ficha de '+name);
        action.title = 'Abrir ficha';
        action.onclick = open;
        const check = element('input','seg-checkbox');
        check.type = 'checkbox';
        check.dataset.contact = id;
        check.checked = selected.has(id);
        check.setAttribute('aria-label','Selecionar '+name);
        check.onchange = () => {
          if (check.checked) selected.add(id);
          else selected.delete(id);
          drawSelection();
        };
        for (const content of [check,contact,job || '—',company || '—',
          origin ? element('span','seg-origin',origin) : '—',day?.split('-').reverse().join('/') || '—',action]) {
          const cell = row.insertCell();
          cell.append(content);
        }
        return row;
      }

      function drawSelection() {
        const checks = [...preview.querySelectorAll('[data-contact]')];
        for (const check of checks) check.checked = selected.has(check.dataset.contact);
        const header = preview.querySelector('[data-select-page]');
        if (header) {
          const count = checks.filter(check=>check.checked).length;
          header.checked = count===checks.length;
          header.indeterminate = count>0 && count<checks.length;
        }
        download.title = selected.size ? 'Exportar '+fmt(selected.size)+' contatos selecionados' : 'Exportar todos os resultados';
        find('.seg-export-label').textContent = selected.size ? 'Exportar '+fmt(selected.size) : 'Exportar CSV';
        send.textContent = selected.size ? 'Enviar contatos selecionados' : 'Enviar lista para oportunidades';
      }

      function updateSave() {
        const original = lists.find(list=>String(list.id)===saved.value);
        const criteria = readCriteria();
        const unchanged = original && original.name===listName.value.trim() && savedRules===JSON.stringify(criteria);
        save.disabled = saving || !previewReady || !!criteria.error || Boolean(unchanged);
        save.title = unchanged ? 'Digite outro nome para criar uma cópia' : '';
      }
      listName.oninput = updateSave;

      function drawResults(error) {
        const n=results.length, total=data?.contacts.length || 0;
        const unavailable=Boolean(error || !previewReady);
        find('.seg-total').textContent = unavailable ? '—' : fmt(n);
        const share = total ? 100*n/total : 0;
        find('.seg-percentage').textContent = unavailable ? '—' : share.toLocaleString('pt-BR',{maximumFractionDigits:1})+'%';
        find('.seg-share').textContent = data ? 'da base total ('+fmt(total)+' contatos)' : '';
        find('.seg-ring').style.setProperty('--share',(unavailable?0:share)+'%');
        find('.seg-results-head h3').textContent = 'Pré-visualização dos contatos'+(unavailable ? '' : ' ('+fmt(n)+')');
        updateTransfer();
        download.disabled = unavailable || n===0;
        updateSave();
        preview.replaceChildren();
        pagination.replaceChildren();
        if (unavailable || !n) {
          const status = element('p','seg-state',error ? 'Complete as regras para visualizar os contatos.' :
            previewReady ? 'Nenhum contato atende a essas regras. Ajuste os filtros para ampliar o público.' : previewMessage);
          if (!previewReady) status.setAttribute('role','status');
          preview.append(status);
          drawSelection();
          return;
        }
        const table = element('table','seg-table');
        const selectPage = element('input','seg-checkbox');
        selectPage.type='checkbox';
        selectPage.dataset.selectPage='';
        selectPage.setAttribute('aria-label','Selecionar contatos desta página');
        const pageRows = results.slice(offset,offset+pageSize);
        selectPage.onchange = () => {
          for (const {person} of pageRows) {
            const id=String(person.id);
            if (selectPage.checked) selected.add(id);
            else selected.delete(id);
          }
          drawSelection();
        };
        const heading = table.createTHead().insertRow();
        for (const [key,label] of [['',selectPage],['name','Contato'],['job','Cargo'],['company','Empresa'],['origin','Origem'],['day','Último registro'],['','']]) {
          const th = element('th','');
          th.scope='col';
          if (key) {
            const sort = element('button','',label);
            sort.type='button';
            sort.dataset.sort=key;
            const active=sortKey===key;
            if (active) th.setAttribute('aria-sort',sortDirection===1?'ascending':'descending');
            const arrow=element('span','',active?(sortDirection===1?'↑':'↓'):'↕');
            arrow.setAttribute('aria-hidden','true');
            sort.append(arrow);
            sort.onclick=()=>{
              sortDirection=active?-sortDirection:1;
              sortKey=key;
              sortResults();
              offset=0;
              drawResults();
              preview.querySelector('[data-sort="'+key+'"]').focus();
            };
            th.append(sort);
          } else th.append(label);
          heading.append(th);
        }
        table.createTBody().append(...pageRows.map(addContactRow));
        preview.append(table);
        drawSelection();
        pagination.append(element('span','', 'Mostrando '+fmt(offset+1)+'–'+fmt(Math.min(n,offset+pageSize))+' de '+fmt(n)+' contatos'));
        if (n<=pageSize) return;
        const buttons=element('div','seg-page-buttons');
        const current=Math.floor(offset/pageSize)+1, last=Math.ceil(n/pageSize);
        function pageButton(label, page, symbol) {
          const button=element('button','seg-secondary');
          button.type='button';
          button.setAttribute('aria-label',label);
          button.title=label;
          if (symbol) button.innerHTML=icon(symbol);
          else button.textContent=fmt(page);
          button.disabled = page<1 || page>last;
          if (!symbol && page===current) button.setAttribute('aria-current','page');
          button.onclick=()=>{
            offset=(page-1)*pageSize;drawResults();
            const next=pagination.querySelector('[aria-label="'+label+'"]:not(:disabled)') || pagination.querySelector('button:not(:disabled)');
            next?.focus();
          };
          buttons.append(button);
        }
        pageButton('Página anterior',current-1,'left');
        const start = Math.max(1,Math.min(current-2,last-4));
        const visible = [...new Set([1,...Array.from({length:Math.min(5,last)},(_,index)=>start+index),last])];
        for (const [index,page] of visible.entries()) {
          if (index && page-visible[index-1]>1) buttons.append(element('span','','…'));
          pageButton('Página '+page,page);
        }
        pageButton('Próxima página',current+1,'right');
        pagination.append(buttons);
      }

      const channel = find('[data-channel]');
      channel.onchange = refresh;
      const refreshButton = find('.seg-refresh');
      refreshButton.onclick = () => loadPreview(true);

      async function loadPreview(manual = false) {
        refreshButton.disabled=true;
        const request = new AbortController();
        editorRequest=request;
        if (!previewReady) {
          previewMessage='Carregando o histórico dos contatos…';
          refresh();
        }
        try {
          const [context,updated] = await Promise.all([
            data ? {data,directory} : loadContext(),
            apiFetch('/api/contact-segments',{signal:request.signal}).then(response=>{
              if (!response.ok) throw Error('Não foi possível carregar o histórico.');
              return response.json();
            })
          ]);
          if (!current(version)) return;
          if (!previewReady && initialId!=null && String(initialId)===saved.value &&
              !updated.lists.some(list=>String(list.id)===saved.value)) {
            return showLibrary('Essa lista já foi excluída.');
          }
          const freshContext = !data;
          ({data,directory}=context);
          if (freshContext) {
            for (const value of data.stages) stage.add(new Option(stageLabel(value),value));
          }
          indexHistory(updated.events);
          jobs = new Map((updated.titles || []).map(row=>[row.contact_id,row.job_title]));
          for (const list of updated.lists) {
            if (lists.some(saved=>String(saved.id)===String(list.id))) continue;
            lists.push(list);
            addList(list);
          }
          previewReady=true;
          if (manual) activateStep('review');
          const criteria=refresh();
          if (manual && !criteria.error) feedback('Resultados atualizados.');
        } catch {
          if (!current(version)) return;
          if (previewReady) feedback('Não foi possível atualizar o resultado. Tente novamente.');
          else {
            previewMessage='Não foi possível carregar o histórico. Clique em Atualizar resultado para tentar novamente.';
            refresh();
          }
        } finally {
          if (editorRequest === request) editorRequest=undefined;
          refreshButton.disabled=false;
        }
      }
      function sortResults() {
        if (!sortKey) return;
        results.sort((a,b)=>{
          const first=a[sortKey], second=b[sortKey];
          if (!first || !second) return Number(!first)-Number(!second);
          return sortDirection*collator.compare(first,second);
        });
      }
      function refresh() {
        const c=readCriteria();
        offset=0;
        selected.clear();
        results=[];
        if (previewReady && !c.error) {
          for (const person of data.contacts) {
            if (channel.value && !match(person,[],{profile:channel.value})) continue;
            const history=byContact.get(person.id) || [];
            const evidence=match(person,history,c);
            if (evidence) results.push({
              person,evidence,name:person.name,job:jobs.get(person.id) || person.job_title,
              company:directory.companies.get(person.company)?.name,
              origin:latestHistory(evidence.length ? evidence : history)?.origin,
              day:latestHistory(history,true)?.day,
            });
          }
        }
        sortResults();
        drawResults(c.error);
        notice.textContent = c.error || (previewReady ? fmt(results.length)+' contatos encontrados.' : '');
        notice.classList.toggle('sr-only',!c.error);
        return c;
      }
      function feedback(message) {
        notice.classList.remove('sr-only');
        notice.textContent=message;
      }

      function editRules() {
        const original = lists.find(list=>String(list.id)===saved.value);
        if (original && savedRules!==JSON.stringify(readCriteria())) {
          saved.value='';
          if (listName.value.trim()===original.name) listName.value='';
          find('.seg-draft').hidden=false;
        }
        refresh();
      }

      find('[data-add]').onclick = () => {
        const group=addGroup();
        updateGroups();editRules();group.querySelector('select').focus();
      };
      body.querySelectorAll('[data-mode]').forEach(button=>{
        button.onclick=()=>{if (mode!==button.dataset.mode) {mode=button.dataset.mode;updateGroups();editRules();}};
      });
      function addList(list) {saved.add(new Option(list.name,String(list.id)));}
      lists.forEach(addList);
      saved.onchange = () => {
        channel.value = '';
        const list=lists.find(item=>String(item.id)===saved.value);
        find('.seg-draft').hidden=true;
        editors.clear();groups.replaceChildren();listName.value=list?.name || '';
        savedName=listName.value.trim();
        const c=list?.criteria;
        mode=c?.mode || 'any';
        for (const group of c?.groups || [c]) addGroup(group);
        savedRules=JSON.stringify(readCriteria());
        updateGroups();refresh();
      };

      save.onclick = async () => {
        if (saving || !previewReady) return;
        const c=readCriteria(), name=listName.value.trim();
        if (c.error) {feedback(c.error);return;}
        if (!name) {listName.focus();feedback('Informe um nome para salvar a lista.');return;}
        saving=true;save.disabled=true;
        try {
          const response=await apiFetch('/api/contact-segments',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,criteria:c})});
          const list=await response.json();
          if (!response.ok) throw Error(list.error || 'Não foi possível salvar a lista.');
          if (body.isConnected) void showLibrary('Lista criada: '+list.name+'.');
        } catch(error) {feedback(error.message);}
        finally {saving=false;updateSave();}
      };
      download.onclick = () => {
        const lines=[['ID','Nome','Empresa','E-mail','Telefone','Histórico correspondente (origem, referência e data)']];
        for (const {person,evidence} of exportRows()) lines.push([person.id,person.name,directory.companies.get(person.company)?.name,person.email,person.phone,
          evidence.map(e=>[kinds[e.kind],e.origin,'#'+e.reference,e.day||'Data desconhecida'].join(' · ')).join(' | ')]);
        const url=URL.createObjectURL(new Blob(['\ufeff'+lines.map(cols=>cols.map(csvCell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
        const link=document.createElement('a');link.href=url;link.download='segmentacao-contatos.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      };
      if (initialId!=null) saved.value=String(initialId);
      saved.onchange();
      void loadPreview();
    }
    await showLibrary();
  }
  return {mount,match};
})();
