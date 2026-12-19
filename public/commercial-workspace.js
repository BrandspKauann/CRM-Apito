window.CommercialWorkspace = (() => {
  const base = '/api/commercial-workspace';
  const active = new WeakMap();
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
  const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('pt-BR');
  const money = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
  const formatDate = new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeZone:'America/Sao_Paulo'});
  const leadTime = new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'});
  const day = value => value ? formatDate.format(new Date(String(value).length === 10 ? value + 'T12:00:00Z' : value)) : '';
  const taskKinds = {followup:'Retorno',meeting:'Reunião',task:'Tarefa'};
  const taskColumns = {
    overdue:{label:'Atrasadas',icon:'clock',empty:'Nenhuma tarefa atrasada'},
    today:{label:'Para hoje',icon:'calendar',empty:'Nenhuma tarefa nesta data'},
    scheduled:{label:'Agendadas',icon:'calendar',empty:'Nenhuma tarefa agendada'},
    undated:{label:'Sem prazo',icon:'calendar',empty:'Nenhuma tarefa sem prazo'},
    completed:{label:'Realizadas',icon:'check',empty:'Nenhuma tarefa realizada'},
    not_done:{label:'Não realizadas',icon:'x',empty:'Nenhuma tarefa não realizada'}
  };
  const taskIcons = {
    calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    check:'<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>',
    x:'<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/>',
    person:'<circle cx="12" cy="8" r="3"/><path d="M4 20a8 6 0 0 1 16 0Z"/>',
    case:'<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    plus:'<path d="M12 5v14M5 12h14"/>',
    chevron:'<path d="m6 9 6 6 6-6"/>',
    link:'<path d="M13 5h6v6m0-6-8 8m5 0v6H5V8h6"/>'
  };
  const taskIcon = key => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+taskIcons[key]+'</svg>';
  const taskDateFormat = new Intl.DateTimeFormat('pt-BR',{day:'numeric',month:'short',timeZone:'America/Sao_Paulo'});
  const taskLongDateFormat = new Intl.DateTimeFormat('pt-BR',{day:'numeric',month:'short',year:'numeric',timeZone:'America/Sao_Paulo'});
  const taskTodayFormat = new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'America/Sao_Paulo'});
  function taskDateLabel(value, format=taskDateFormat) {
    if (!value) return '';
    const date = new Date(value.length === 10 ? value+'T12:00:00Z' : value);
    return format.format(date).replace(/ de /g,' ').replaceAll('.','');
  }
  function taskToday() {
    const {year,month,day} = Object.fromEntries(taskTodayFormat.formatToParts(new Date()).map(part=>[part.type,part.value]));
    return year+'-'+month+'-'+day;
  }
  const sources = {manual:'Manual',form:'Formulário',email:'E-mail',chat:'Chat',kommo:'Kommo',whatsapp:'WhatsApp'};
  const states = {new:'Pendentes',converted:'Convertidos',archived:'Arquivados'};
  const recordNames = {contacts:'Contato',companies:'Empresa',deals:'Oportunidade'};
  const button = (label, action, value='', primary=false) =>
    '<button type="button" class="cw-button' + (primary ? ' cw-primary' : '') + '" data-cw-action="'+action+'" data-cw-value="'+esc(value)+'">'+esc(label)+'</button>';
  const option = (value,label,selected) => '<option value="'+esc(value)+'"'+(String(selected)===String(value) ? ' selected' : '')+'>'+esc(label)+'</option>';
  const field = (label,input) => '<label>'+label+input+'</label>';
  const empty = label => '<p class="cw-empty">'+esc(label)+'</p>';
  const segments = (values, chosen, action) => '<div class="cw-tabs" role="group" aria-label="Filtro">' +
    Object.entries(values).map(([value,label])=>'<button type="button" data-cw-action="'+action+'" data-cw-value="'+value+'" aria-pressed="'+(chosen===value)+'">'+label+'</button>').join('')+'</div>';

  async function request(apiFetch, path, method='GET', content) {
    const response = await apiFetch(path,{method,cache:'no-store',...(content === undefined ? {} : {headers:{'Content-Type':'application/json'},body:JSON.stringify(content)})});
    const data = await response.json().catch(()=>({}));
    if (!response.ok) throw Error(data.error || 'Não foi possível concluir a consulta.');
    return data;
  }
  function picker(table, name, selected, search='') {
    return '<div class="cw-picker" data-cw-pick="'+table+'" data-cw-selected="'+esc(selected)+'">'+
      field('Buscar '+recordNames[table].toLowerCase(),'<input type="search" value="'+esc(search)+'" maxlength="120" autocomplete="off">')+
      field(recordNames[table],'<select name="'+name+'"></select>')+'</div>';
  }
  function mountPickers(host, records, directoryMatch) {
    for (const box of host.querySelectorAll('[data-cw-pick]')) {
      const input = box.querySelector('input');
      const select = box.querySelector('select');
      const rows = records[box.dataset.cwPick] || [];
      select.innerHTML = option(box.dataset.cwSelected,'',box.dataset.cwSelected);
      const render = () => {
        const selected = select.value;
        const term = normalize(input.value.trim());
        const contactMatch = box.dataset.cwPick === 'contacts' ? directoryMatch(term) : null;
        const options = [];
        if (selected) {
          const current = rows.find(row=>String(row.id)===selected);
          if (current) options.push(option(current.id,current.name,selected));
        }
        for (const row of rows) {
          if (options.length >= 20) break;
          if (String(row.id)!==selected && (contactMatch?.(row) ||
              normalize([row.name,row.email,row.phone,row.city,row.id].filter(Boolean).join(' ')).includes(term))) {
            options.push(option(row.id,row.name,selected));
          }
        }
        select.innerHTML = option('',options.length ? 'Selecione se aplicável' : 'Nenhum resultado',selected)+options.join('');
      };
      input.oninput = render;
      render();
    }
  }

  function mount(host,{view,apiFetch,data,form,changePage,refresh,taskId,taskToolbar,leadCard,directoryMatch}) {
    const version = Symbol(view);
    active.set(host,version);
    host.innerHTML = '<div class="cw-workspace"><p class="cw-message" role="status">Carregando…</p><div data-cw-toolbar></div><div data-cw-editor></div><div data-cw-body></div></div>';
    const root = host.firstElementChild;
    const message = root.querySelector('.cw-message');
    const toolbar = taskToolbar ?? root.querySelector('[data-cw-toolbar]');
    const editor = root.querySelector('[data-cw-editor]');
    const output = root.querySelector('[data-cw-body]');
    const records = {data, pipelines:[], assignments:[], kommo:[], items:[], next:null};
    let selected = '', stage = '', query = '', limit = 24, state = 'new';
    let tab = 'history', loading = false;
    let taskDay = view === 'commercialTasks' ? taskToday() : '';
    let taskRevision = 0, editingTask, changingTaskStatus = false;
    const conversationMessages = new Map();
    const current = () => active.get(host)===version && root.isConnected;
    const call = (path,method,content) => request(apiFetch,base+path,method,content);
    function note(text,error=false) {
      if (!current()) return;
      message.classList.toggle('cw-error',error);
      message.textContent = text;
    }
    async function run(fn,control) {
      if (control) control.disabled = true;
      try { await fn(); } catch (error) { note(error.message,true); }
      finally { if (control) control.disabled = false; }
    }
    function setEditor(markup,save) {
      const shell = document.createElement('section');
      shell.className = 'cw-panel cw-editor';
      shell.innerHTML = markup;
      const formEl = shell.querySelector('form');
      if (formEl) formEl.onsubmit = event => {
        event.preventDefault();
        run(async()=>{
          const payload = Object.fromEntries(new FormData(formEl));
          await save(payload,formEl);
        },event.submitter);
      };
      editor.replaceChildren(shell);
      mountPickers(shell,data,directoryMatch);
      shell.querySelector('input,select,textarea')?.focus();
    }
    function editorFoot(label='Salvar') {
      return '<div class="cw-actions">'+button('Cancelar','cancel')+'<button type="submit">'+esc(label)+'</button></div>';
    }
    function selectedPipeline() { return records.pipelines.find(p=>String(p.id)===String(selected)) || records.pipelines[0]; }
    function pipelineLabels(pipeline,target='') {
      return (pipeline?.stages || []).map(item=>option(item.key,item.label,target)).join('');
    }
    function pipelineOptions(target) {
      return records.pipelines.map(item=>option(item.id,item.name,target)).join('');
    }
    function loadFilters() {
      if (view === 'commercialPipelines') {
        const pipeline = selectedPipeline();
        if (!pipeline) return;
        selected = String(pipeline.id);
        toolbar.innerHTML = '<div class="cw-panel cw-toolbar">'+
          field('Funil','<select data-cw-filter="pipeline">'+pipelineOptions(selected)+'</select>')+
          field('Etapa','<select data-cw-filter="stage">'+option('','Todas as etapas',stage)+pipelineLabels(pipeline,stage)+'</select>')+
          field('Buscar oportunidade','<input type="search" data-cw-query value="'+esc(query)+'" placeholder="Nome, cliente ou empresa">')+
          '<div class="cw-actions">'+button('Editar funil','edit-pipeline',pipeline.id)+button('Novo funil','new-pipeline','',true)+'</div></div>';
      } else if (view === 'commercialTasks') {
        if (!toolbar.querySelector('[data-cw-task-date]')) {
          toolbar.innerHTML = '<div class="cw-task-controls"><label class="cw-task-day">'+taskIcon('calendar')+
            '<span data-cw-task-day-caption></span>'+taskIcon('chevron')+
            '<input type="date" data-cw-task-date aria-label="Data de referência" min="0001-01-01" max="9999-12-31"></label>'+
            '<button type="button" class="cw-button" data-cw-action="voice-review">Pedidos por áudio</button>'+
            '<button type="button" class="cw-button cw-primary cw-task-new" data-cw-action="new-task">'+taskIcon('plus')+'Nova tarefa</button></div>';
          const input = toolbar.querySelector('[data-cw-task-date]');
          input.addEventListener('click',()=>{ try { input.showPicker?.(); } catch { /* The native input remains editable. */ } });
        }
        toolbar.querySelector('[data-cw-task-date]').value = taskDay;
        toolbar.querySelector('[data-cw-task-day-caption]').textContent = taskDateLabel(taskDay,taskLongDateFormat);
      } else if (view === 'commercialInbox') {
        toolbar.innerHTML = '<div class="cw-toolbar cw-inline">'+segments(states,state,'list-state')+
          '<div class="cw-actions">'+button('Buscar na Kommo','sync-kommo')+button('Nova entrada','new-lead','',true)+'</div></div>';
      } else {
        toolbar.innerHTML = '<div class="cw-toolbar cw-inline">'+segments({history:'Conversas',templates:'Modelos',bots:'Bots'},tab,'conversation-tab')+
          button('Regras e automações','automations','',true)+'</div>';
      }
    }
    function drawPipelines() {
      const pipeline = selectedPipeline();
      if (!pipeline) { output.innerHTML = empty('Nenhum funil disponível.'); return; }
      const assigned = new Map(records.assignments.map(row=>[row.deal_id,row.pipeline_id]));
      const main = records.pipelines.find(row=>row.is_main);
      const term = normalize(query.trim());
      const people = new Map(data.contacts.map(item=>[item.id,item.name]));
      const businesses = new Map(data.companies.map(item=>[item.id,item.name]));
      const inPipeline = data.deals.filter(row => (assigned.get(row.id) ?? main?.id) === pipeline.id);
      const filtered = inPipeline.filter(row=>(!stage || row.stage===stage) &&
        normalize([row.name,people.get(row.contact),businesses.get(row.company)].filter(Boolean).join(' ')).includes(term));
      const byStage = new Map(pipeline.stages.map(item=>[item.key,0]));
      for (const row of inPipeline) byStage.set(row.stage,(byStage.get(row.stage)||0)+1);
      const summary = '<div class="cw-metrics">'+pipeline.stages.map(item =>
        '<button type="button" class="cw-metric" data-cw-action="metric-stage" aria-pressed="'+(stage===item.key)+'" data-cw-value="'+esc(item.key)+'">'+
        '<span>'+esc(item.label)+'</span><strong>'+byStage.get(item.key)+'</strong></button>').join('')+'</div>';
      const deals = filtered.slice(0,limit).map(row=>'<article class="cw-row"><div class="cw-row-copy"><h3>'+esc(row.name)+'</h3><p>'+
        esc([people.get(row.contact),businesses.get(row.company),money.format(row.amount || 0)].filter(Boolean).join(' · '))+'</p></div><div class="cw-row-controls">'+
        field('Etapa','<select data-cw-stage="'+row.id+'">'+pipelineLabels(pipeline,row.stage)+'</select>')+
        field('Funil','<select data-cw-assign="'+row.id+'">'+pipelineOptions(pipeline.id)+'</select>')+
        button('Abrir ficha','open-deal',row.id)+'</div></article>').join('');
      const kommo = records.kommo.length ? '<details class="cw-panel cw-details"><summary>Funis importados da Kommo</summary>'+
        records.kommo.map(item=>'<div class="cw-row"><div class="cw-row-copy"><h3>'+esc(item.name || 'Funil #'+item.source_id)+'</h3><p>'+
          esc((Array.isArray(item.stages) ? item.stages : []).map(s=>s.name).filter(Boolean).join(' · '))+'</p></div>'+
          (item.archived ? '<span class="cw-badge">Arquivado</span>' : button('Usar nome','copy-pipeline',item.name || ''))+'</div>').join('')+'</details>' : '';
      output.innerHTML = summary+'<section class="cw-panel"><header class="cw-panel-head"><h2>Oportunidades</h2><span>'+
        filtered.length.toLocaleString('pt-BR')+'</span></header>'+
        (deals || empty('Nenhuma oportunidade com esses filtros.'))+
        (filtered.length > limit ? '<div class="cw-actions">'+button('Mostrar mais','more')+'</div>' : '')+'</section>'+kommo;
    }
    function editPipeline(pipeline, suggested='') {
      const steps = pipeline?.stages || data.stages.map(key=>({key,label:key}));
      const html = '<h2>'+ (pipeline ? 'Editar funil' : 'Novo funil') +'</h2><form class="cw-form">'+
        field('Nome do funil','<input name="name" required maxlength="100" value="'+esc(pipeline?.name || suggested)+'">')+
        '<fieldset><legend>Etapas e ordem neste funil</legend><p>Personalize os nomes de exibição e a ordem. As regras continuam vinculadas às etapas comerciais do CRM.</p>'+
        steps.map((item,index)=>'<div class="cw-stage-edit"><span>'+esc(item.key)+'</span>'+
          field('Nome','<input name="label_'+index+'" required maxlength="100" value="'+esc(item.label)+'">')+
          field('Ordem','<input name="order_'+index+'" type="number" required min="1" max="'+steps.length+'" value="'+(index+1)+'">')+'</div>').join('')+
        '</fieldset>'+editorFoot()+'</form>';
      setEditor(html,async values=>{
        const labels = steps.map((item,index)=>({key:item.key,label:values['label_'+index],order:Number(values['order_'+index])}));
        if (new Set(labels.map(item=>item.order)).size!==steps.length) throw Error('Use uma posição diferente para cada etapa.');
        const saved = await call('/pipelines'+(pipeline ? '/'+pipeline.id : ''),pipeline ? 'PUT' : 'POST',{
          name:values.name,stages:labels.sort((a,b)=>a.order-b.order).map(({key,label})=>({key,label})),
        });
        selected = String(saved.id); stage = ''; editor.replaceChildren();
        await load(); note('Funil salvo.');
      });
    }

    function taskCard(row, column) {
      const details = row.deal_name || row.contact_name || row.company_name;
      const title = '<strong>'+esc(row.title)+'</strong>';
      const responsible = esc(row.responsible);
      let meta;
      if (column === 'completed') {
        meta = '<span class="cw-task-meta cw-task-summary">'+responsible+' <span aria-hidden="true">·</span> <span>'+
          esc(taskDateLabel(row.completed_at || row.due_on))+'</span></span>';
      } else {
        const owner = '<span class="cw-task-meta">'+taskIcon('person')+responsible+'</span>';
        if (column === 'not_done') {
          meta = owner+(row.not_done_reason ? '<em class="cw-task-reason">'+esc(row.not_done_reason)+'</em>' : '');
        } else {
          const late = column === 'overdue' ? Math.round((Date.parse(taskDay)-Date.parse(row.due_on))/86400000) : 0;
          const onDate = (column === 'today' && taskDay === taskToday() ? 'Hoje, ' : '')+taskDateLabel(row.due_on);
          const hour = row.reminder_time ? ' às '+row.reminder_time.slice(0,5) : '';
          const annotation = late ? ' <strong>('+late+' '+(late === 1 ? 'dia' : 'dias')+' em atraso)</strong>' : '';
          meta = owner+'<span class="cw-task-meta cw-task-deadline">'+taskIcon('calendar')+
            '<span>'+esc(row.due_on?onDate+hour:'Sem prazo')+annotation+'</span></span>';
        }
      }
      return '<button type="button" class="cw-task-card" data-cw-action="edit-task" data-cw-value="'+row.id+
        '" aria-label="'+esc('Editar tarefa '+row.title)+'">'+
        '<span class="cw-task-mark">'+taskIcon(taskColumns[column].icon)+'</span><span class="cw-task-card-copy">'+
        title+meta+(row.requester_name?'<span class="cw-task-link">Solicitante · '+esc(row.requester_name)+'</span>':'')+(details ? '<span class="cw-task-link">'+esc(details)+'</span>' : '')+'</span></button>';
    }
    function taskReturns() {
      const next = data.deals.filter(row=>row.follow_up_on && !['Perdido','Ganho','Clientes','Finalizado sem desfecho'].includes(row.stage))
        .sort((a,b)=>a.follow_up_on.localeCompare(b.follow_up_on)).slice(0,30);
      return '<section class="cw-task-returns"><h2>'+taskIcon('case')+'Retornos dos negócios</h2><div class="cw-task-return-list">'+
        (next.map(row=>'<article class="cw-task-return"><time datetime="'+esc(row.follow_up_on)+'">'+taskIcon('calendar')+
          esc(taskDateLabel(row.follow_up_on))+'</time><div><h3>'+esc(row.name)+'</h3>'+
          (row.next_action ? '<p>'+esc(row.next_action)+'</p>' : '')+'</div>'+
          '<button type="button" class="cw-button" data-cw-action="open-deal" data-cw-value="'+row.id+'">Abrir oportunidade'+
          taskIcon('link')+'</button></article>').join('') || empty('Nenhum retorno agendado.'))+'</div></section>';
    }
    function drawTasks() {
      const scroll = output.querySelector('[data-cw-task-board]')?.scrollLeft ?? 0;
      const columns = Object.entries(taskColumns).filter(([key])=>key!=='undated'||records.taskColumns?.undated?.total).map(([key,column]) => {
        const data = records.taskColumns?.[key] ?? {items:[],total:0,next:null};
        const label = key === 'today' && taskDay !== taskToday() ? 'Na data' : column.label;
        return '<section class="cw-task-column" data-cw-task-column="'+key+'" aria-label="'+label+
          '"><header class="cw-task-column-heading">'+taskIcon(column.icon)+'<h2>'+label+
          '</h2><b class="cw-task-count">'+data.total.toLocaleString('pt-BR')+'</b></header>'+
          '<div class="cw-task-column-content">'+(data.items.map(row=>taskCard(row,key)).join('') || empty(column.empty))+
          (data.next === null ? '' : button('Mostrar mais','task-more',key))+'</div></section>';
      }).join('');
      output.innerHTML = '<div class="cw-task-board" data-cw-task-board tabindex="0" role="region" aria-label="Quadro de tarefas">'+
        '<div class="cw-task-columns'+(records.taskColumns?.undated?.total?' cw-with-undated':'')+'">'+columns+'</div></div>'+taskReturns();
      output.querySelector('[data-cw-task-board]').scrollLeft = scroll;
      window.CrmMobile?.board(output.querySelector('.cw-task-columns'));
    }
    async function loadTaskBoard(column) {
      const date = taskDay;
      const revision = column ? taskRevision : ++taskRevision;
      const params = new URLSearchParams({date});
      if (column) {
        if (records.taskBoardDate !== date) return;
        const offset = records.taskColumns?.[column]?.next;
        if (offset == null) return;
        params.set('column',column);
        params.set('offset',offset);
      }
      if (!column) note('Carregando tarefas…');
      try {
        const result = await call('/tasks/board?'+params);
        if (!current() || revision !== taskRevision) return;
        if (column) {
          const segment = result.columns[column];
          records.taskColumns[column] = {...segment,items:[...records.taskColumns[column].items,...segment.items]};
        } else {
          taskDay = records.taskBoardDate = result.date;
          records.taskColumns = result.columns;
        }
        records.items = Object.values(records.taskColumns).flatMap(segment=>segment.items);
        loadFilters();
        draw();
        note('');
      } catch (error) {
        if (!current() || revision !== taskRevision) return;
        if (!column && records.taskBoardDate) {
          taskDay = records.taskBoardDate;
          loadFilters();
        }
        throw error;
      }
    }
    function taskStatusActions() {
      const row = editingTask;
      const container = editor.querySelector('[data-cw-task-status]');
      if (!container || !row) return;
      const status = row.status ?? (row.completed_at ? 'completed' : 'pending');
      container.innerHTML = '<div class="cw-actions">'+(status === 'pending'
        ? button('Marcar como realizada','set-task-status','completed')+button('Marcar como não realizada','ask-task-not-done')
        : button('Reabrir tarefa','set-task-status','pending'))+'</div>'+
        (status === 'not_done' && row.not_done_reason ? '<p class="cw-task-status-reason"><strong>Motivo</strong> '+esc(row.not_done_reason)+'</p>' : '')+
        (status === 'pending' ? '<div class="cw-task-denial" data-cw-task-denial hidden>'+
          field('Motivo (opcional)','<textarea rows="2" maxlength="500" data-cw-task-reason></textarea>')+
          '<div class="cw-actions">'+button('Voltar','cancel-task-not-done')+button('Confirmar','set-task-status','not_done',true)+'</div></div>' : '');
    }
    async function setTaskStatus(status) {
      const row = editingTask;
      if (!row?.id || changingTaskStatus) return;
      changingTaskStatus = true;
      try {
        const reason = editor.querySelector('[data-cw-task-reason]')?.value.trim();
        const result = await call('/tasks/'+row.id,'PATCH',{status,...(status === 'not_done' ? {reason} : {})});
        if (editingTask === row && current()) {
          Object.assign(row,result);
          taskStatusActions();
          editor.querySelector('[data-cw-task-status] button')?.focus();
        }
        await loadTaskBoard();
        note({completed:'Tarefa realizada.',not_done:'Tarefa marcada como não realizada.',pending:'Tarefa reaberta.'}[status]);
        void TaskReminders.refresh();
      } finally { changingTaskStatus = false; }
    }
    function editTask(row={}) {
      editingTask = row.id ? row : undefined;
      const markup = '<h2>'+(row.id ? 'Editar tarefa' : 'Nova tarefa')+'</h2><form class="cw-form">'+
        '<div class="cw-grid">'+field('Título','<input name="title" required maxlength="200" value="'+esc(row.title)+'">')+
        field('Tipo','<select name="kind">'+Object.entries(taskKinds).map(([key,value])=>option(key,value,row.kind)).join('')+'</select>')+
        field('Prazo','<input name="due_on" type="date" value="'+esc(row.id?(row.due_on || ''):taskDay)+'">')+
        TaskReminders.taskFields()+'</div>'+
        '<div class="cw-grid">'+picker('deals','deal_id',row.deal_id)+picker('contacts','contact_id',row.contact_id)+picker('companies','company_id',row.company_id)+'</div>'+
        field('Observações','<textarea name="notes" maxlength="2000">'+esc(row.notes)+'</textarea>')+editorFoot()+'</form>'+
        (row.id ? '<div class="cw-task-status" data-cw-task-status></div>' : '');
      setEditor(markup,async body=>{
        await call('/tasks'+(row.id ? '/'+row.id : ''),row.id ? 'PATCH' : 'POST',body);
        editor.replaceChildren(); editingTask = undefined; await loadTaskBoard(); note('Tarefa salva.');
        void TaskReminders.refresh();
      });
      TaskReminders.mountTaskFields(editor, {apiFetch, row});
      const source = document.createElement('div');
      source.className = 'vt-source';
      const who = document.createElement('span');
      who.textContent = 'Solicitante · ' + (row.requester_name || row.created_by || 'Usuário conectado');
      source.append(who);
      if (row.voice_request_id) {
        const listen = document.createElement('button');
        listen.type='button'; listen.className='cw-button'; listen.textContent='Ver pedido do WhatsApp';
        listen.onclick=()=>VoiceTaskReview.open(apiFetch,loadTaskBoard,row.voice_request_id);
        source.append(listen);
      }
      editor.querySelector('.cw-form').before(source);
      taskStatusActions();
    }
    async function openInitialTask() {
      if (view !== 'commercialTasks') { await load(); return; }
      loadFilters();
      await loadTaskBoard();
      if (!taskId || !current()) return;
      const task = records.items.find(item => item.id === taskId) || await call('/tasks/'+taskId);
      if (current()) editTask(task);
    }

    function inboxRow(row, imported = false) {
      const fallback = imported ? row.source_name || 'Kommo' : sources[row.source];
      const lead = leadCard(row, null, {fallback});
      const metadata = [row.contact_name !== row.title && row.contact_name, day(row.created_at || row.received_at)].filter(Boolean);
      const history = (row.history || []).filter(entry => entry.text).map(entry => {
        const timestamp = Date.parse(entry.occurredAt);
        return '<li>'+(Number.isFinite(timestamp) ? '<time datetime="'+new Date(timestamp).toISOString()+'">'+
          leadTime.format(timestamp)+'</time>' : '')+'<span>'+esc(entry.text)+'</span></li>';
      }).join('');
      const actions = imported ? button('Trazer para a triagem','import-lead',row.reference) :
        (row.converted_deal_id ? button('Abrir oportunidade','open-deal',row.converted_deal_id) : '')+
        (row.status==='new' ? button('Arquivar','archive-lead',row.id)+button('Converter','convert-lead',row.id,true) : '');
      return '<article class="cw-row cw-lead"><div class="cw-row-copy"><h3>'+esc(row.title)+'</h3>'+
        (metadata.length ? '<p>'+esc(metadata.join(' · '))+'</p>' : '')+lead.info+
        (row.notes ? '<p class="cw-notes">'+esc(row.notes)+'</p>' : '')+
        (history ? '<details class="cw-lead-history"><summary>Histórico do lead</summary><ol>'+history+'</ol></details>' : '')+
        '</div><div class="cw-actions">'+lead.action+actions+'</div></article>';
    }

    function drawInbox() {
      const items = records.items.map(row=>inboxRow(row)).join('');
      const imported = state==='new' && records.kommo.length ? '<section class="cw-panel"><header class="cw-panel-head"><h2>Entradas importadas da Kommo</h2></header>'+
        records.kommo.map(row=>inboxRow(row,true)).join('')+'</section>' : '';
      output.innerHTML = '<section class="cw-panel"><header class="cw-panel-head"><h2>Caixa de entrada</h2></header>'+
        (items || empty('Nenhuma entrada nesta situação.'))+
        (records.next ? '<div class="cw-actions">'+button('Mostrar mais','more')+'</div>' : '')+'</section>'+imported;
    }
    function createLead() {
      setEditor('<h2>Nova entrada</h2><form class="cw-form"><div class="cw-grid">'+
        field('Assunto','<input required maxlength="200" name="title">')+
        field('Origem','<select name="source">'+Object.entries(sources).filter(([key])=>key!=='kommo'&&key!=='whatsapp').map(([key,value])=>option(key,value,'manual')).join('')+'</select>')+
        field('Nome do contato','<input maxlength="200" name="contact_name">')+
        field('E-mail','<input type="email" maxlength="254" name="email">')+
        field('Telefone','<input type="tel" maxlength="60" name="phone">')+'</div>'+
        field('Observações','<textarea maxlength="3000" name="notes"></textarea>')+editorFoot('Registrar entrada')+'</form>',async body=>{
          await call('/inbox','POST',body); state='new'; editor.replaceChildren();
          await load(); note('Entrada registrada.');
        });
    }
    function convertLead(row) {
      const pipeline = records.pipelines[0];
      setEditor('<h2>Converter em oportunidade</h2><p>'+esc(row.title)+'</p><form class="cw-form"><div class="cw-grid">'+
        picker('contacts','contact_id',null,row.email || row.contact_name)+picker('companies','company_id',null)+
        field('Funil','<select name="pipeline_id" required data-cw-filter="convert-pipeline">'+pipelineOptions(pipeline?.id)+'</select>')+
        field('Etapa','<select name="stage" required>'+pipelineLabels(pipeline)+'</select>')+
        field('Valor (R$)','<input type="number" name="amount" min="0" max="999999999.99" step="0.01" value="0">')+'</div>'+
        '<div class="cw-actions">'+button('Cadastrar contato','lead-contact',row.id)+button('Cadastrar empresa','lead-company',row.id)+'</div>'+
        editorFoot('Gerar oportunidade')+'</form>',async body=>{
          const saved = await call('/inbox/'+row.id+'/convert','POST',body);
          editor.replaceChildren(); await load(); note('Oportunidade #'+saved.id+' vinculada à entrada.');
          if (refresh) await refresh();
        });
    }

    function drawConversations() {
      let content;
      if (tab==='history') {
        const restricted = records.messageStatus?.some(value=>value!=='complete');
        content = '<p class="cw-help">'+(restricted ? 'O acesso ao conteúdo das mensagens da Kommo está restrito. A lista mostra até 50 conversas recentes da importação.' : 'Confira as 50 conversas mais recentes da importação da Kommo.')+'</p>'+
          ((records.talks || []).map(row=>'<article class="cw-row"><div class="cw-row-copy"><h3>'+esc(row.contact || 'Conversa #'+row.source_id)+'</h3><p>'+
            esc([row.origin || 'Kommo',day(row.created_at),row.is_read ? 'Lida' : 'Não lida'].join(' · '))+'</p></div>'+
            '<span class="cw-badge">'+(row.in_work ? 'Em andamento' : 'Encerrada')+'</span></article>'+
            '<details class="cw-item" data-cw-conversation="'+esc(row.source_id)+'"><summary>Ver mensagens</summary><div></div></details>').join('')||empty('Nenhuma conversa importada.'));
      } else if (tab==='templates') {
        content = (records.templates || []).map(row=>'<details class="cw-item"><summary>'+esc(row.name)+'</summary>'+
          (row.content ? '<p class="cw-notes">'+esc(row.content)+'</p>'+button('Copiar modelo','copy-template',row.source_id) : empty('Nenhum texto disponível neste modelo.'))+'</details>').join('') || empty('Nenhum modelo importado.');
      } else {
        content = '<p class="cw-help">Bots encontrados na importação da Kommo. Configure ações próprias do CRM em Regras e automações.</p>'+
          ((records.bots || []).map(row=>'<div class="cw-row"><div class="cw-row-copy"><h3>'+esc(row.name)+'</h3></div><span class="cw-badge">Kommo</span></div>').join('') || empty('Nenhum bot importado.'));
      }
      output.innerHTML = '<section class="cw-panel"><header class="cw-panel-head"><h2>'+({history:'Histórico de conversas',templates:'Modelos de mensagem',bots:'Bots importados'})[tab]+'</h2></header>'+content+'</section>';
    }
    function draw() {
      if (!current()) return;
      if (view==='commercialPipelines') drawPipelines();
      else if (view==='commercialTasks') drawTasks();
      else if (view==='commercialInbox') drawInbox();
      else drawConversations();
    }
    async function load(append=false) {
      if (loading) return;
      loading = true;
      note('Carregando…');
      try {
        if (view==='commercialPipelines') Object.assign(records,await call('/pipelines'));
        else if (view==='commercialInbox') {
          const [result,pipelinesData] = await Promise.all([
            call('/inbox?status='+state+(append && records.next ? '&before='+records.next : '')),
            !records.pipelines.length ? call('/pipelines') : null,
          ]);
          records.items = append ? [...records.items,...result.items] : result.items;
          records.next = result.next;
          records.kommo = append ? records.kommo : result.kommo || [];
          if (pipelinesData) records.pipelines = pipelinesData.pipelines;
        } else Object.assign(records,await call('/conversations'));
        if (current()) { loadFilters(); draw(); note(''); }
      } finally { loading=false; }
    }
    output.addEventListener('contextmenu', event=>{
      const card=event.target.closest('.cw-task-card[data-cw-value]');
      if (!card || !output.contains(card)) return;
      event.preventDefault();
      output.querySelector('.cw-task-context')?.remove();
      const menu=document.createElement('div');
      menu.className='cw-task-context';
      menu.setAttribute('role','menu');
      const remove=document.createElement('button');
      remove.type='button'; remove.setAttribute('role','menuitem'); remove.textContent='Excluir tarefa';
      menu.append(remove); document.body.append(menu);
      menu.style.left=Math.max(0,Math.min(event.clientX,innerWidth-menu.offsetWidth-8))+'px';
      menu.style.top=Math.max(0,Math.min(event.clientY,innerHeight-menu.offsetHeight-8))+'px';
      remove.focus();
      const close=()=>menu.remove();
      setTimeout(()=>document.addEventListener('pointerdown', e=>{if(!menu.contains(e.target)) close();},{once:true}),0);
      menu.onkeydown=e=>{if(e.key==='Escape') close();};
      remove.onclick=async()=>{
        close();
        if(!confirm('Excluir esta tarefa?')) return;
        try { await call('/tasks/'+card.dataset.cwValue,'DELETE',{}); await loadTaskBoard(); note('Tarefa excluída.'); }
        catch(error) {note(error.message);}
      };
    });
    output.addEventListener('toggle',async event=>{
      const details = event.target;
      const reference = details.dataset?.cwConversation;
      if (!reference || !details.open) return;
      const list = details.lastElementChild;
      list.textContent = 'Carregando mensagens…';
      try {
        if (!conversationMessages.has(reference)) conversationMessages.set(reference,await call('/conversations/'+encodeURIComponent(reference)+'/messages'));
        const response = conversationMessages.get(reference);
        if (!current() || !details.isConnected) return;
        const direction = {incoming:'Recebida',outgoing:'Enviada',inbound:'Recebida',outbound:'Enviada'};
        list.innerHTML = response.items.map(item=>'<article class="cw-profile-note"><p class="cw-notes">'+
          esc(item.content || 'Mensagem sem texto')+'</p><small>'+esc([direction[item.direction] || '',day(item.created_at)].filter(Boolean).join(' · '))+
          '</small></article>').join('') || empty(response.status==='blocked'
          ? 'A credencial da Kommo não permite consultar as mensagens desta conversa.'
          : 'Nenhuma mensagem disponível nesta importação.');
      } catch(error) {list.textContent=error.message;}
    },true);
    root.oninput = event => { if (event.target.hasAttribute('data-cw-query')) { query=event.target.value;limit=24;draw(); } };
    function changeControl(event) {
      if (!current()) return;
      const control = event.target;
      if (control.hasAttribute('data-cw-task-date')) {
        if (!control.value || !control.validity.valid) { control.value = taskDay; return; }
        taskDay = control.value;
        loadFilters();
        run(loadTaskBoard);
        return;
      }
      const {cwFilter,cwStage,cwAssign} = control.dataset;
      if (cwFilter==='pipeline') { selected=control.value;stage='';limit=24;editor.replaceChildren();loadFilters();draw(); }
      if (cwFilter==='stage') { stage=control.value;limit=24;draw(); }
      if (cwFilter==='convert-pipeline') {
        editor.querySelector('[name=stage]').innerHTML = pipelineLabels(records.pipelines.find(item=>String(item.id)===control.value));
      }
      if (cwStage || cwAssign) run(async()=>{
        if (cwStage) {
          await request(apiFetch,'/api/deals/'+cwStage,'PATCH',{stage:control.value});
          const row = data.deals.find(item=>String(item.id)===cwStage);
          if (row) row.stage = control.value;
          draw(); note('Etapa atualizada.');
        } else {
          const assignment = await call('/deals/'+cwAssign+'/pipeline','PUT',{pipeline_id:control.value});
          records.assignments = [...records.assignments.filter(item=>item.deal_id!==assignment.deal_id),assignment];
          draw(); note('Funil da oportunidade atualizado.');
        }
      },control);
    }
    function clickControl(event) {
      if (!current()) return;
      const control = event.target.closest('[data-cw-action]');
      if (!control) return;
      const {cwAction:action,cwValue:value} = control.dataset;
      const row = records.items.find(item=>String(item.id)===value);
      const handle = async()=>{
        if (action==='cancel') { editor.replaceChildren(); editingTask = undefined; }
        if (action==='open-deal') form('deals',Number(value));
        if (action==='open-contact') form('contacts',Number(value));
        if (action==='new-pipeline' || action==='copy-pipeline') editPipeline(null,value);
        if (action==='edit-pipeline') editPipeline(records.pipelines.find(item=>String(item.id)===value));
        if (action==='voice-review') VoiceTaskReview.open(apiFetch,loadTaskBoard);
        if (action==='new-task') editTask();
        if (action==='edit-task' && row) editTask(row);
        if (action==='task-more') await loadTaskBoard(value);
        if (action==='set-task-status') await setTaskStatus(value);
        if (action==='ask-task-not-done' || action==='cancel-task-not-done') {
          const reason = editor.querySelector('[data-cw-task-denial]');
          if (reason) {
            reason.hidden = action === 'cancel-task-not-done';
            (reason.hidden ? editor.querySelector('[data-cw-action=ask-task-not-done]') : reason.querySelector('textarea'))?.focus();
          }
        }
        if (action==='metric-stage') {stage=stage===value ? '' : value;limit=24;loadFilters();draw();}
        if (action==='more') {if (view==='commercialPipelines') {limit+=24;draw();} else await load(true);}
        if (action==='list-state' && state!==value && !loading) {state=value;editor.replaceChildren();await load();}
        if (action==='new-lead') createLead();
        if (action==='convert-lead' && row) convertLead(row);
        if (action==='lead-contact' && row) form('contacts',undefined,[],{name:row.contact_name,email:row.email,phone:row.phone});
        if (action==='lead-company') form('companies');
        if (action==='archive-lead') {await call('/inbox/'+value+'/archive','POST',{});await load();note('Entrada arquivada.');}
        if (action==='sync-kommo') {
          const result = await call('/inbox/kommo-sync','POST',{});
          state='new'; await load();
          note(result.added ? result.added+' nova(s) entrada(s) da Kommo.' : 'Nenhuma entrada nova nos canais da Kommo.');
        }
        if (action==='import-lead') {await call('/inbox','POST',{source:'kommo',source_ref:value});await load();note('Entrada adicionada à triagem.');}
        if (action==='automations') changePage('automations');
        if (action==='conversation-tab') {tab=value;loadFilters();draw();}
        if (action==='copy-template') {
          await navigator.clipboard.writeText(records.templates.find(item=>item.source_id===value)?.content || '');
          note('Modelo copiado.');
        }
      };
      run(handle,control);
    }
    root.onchange = changeControl;
    root.onclick = clickControl;
    if (taskToolbar) {
      taskToolbar.onchange = changeControl;
      taskToolbar.onclick = clickControl;
    }
    run(openInitialTask);
  }

  function attachProfile(group,{table,record,apiFetch,onActivity}) {
    if (!group || !record?.id || !['contacts','companies'].includes(table)) return;
    const endpoint = base+'/'+table+'/'+record.id;
    const panel = document.createElement('details');
    panel.className = 'rel-group cw-profile';
    panel.innerHTML = '<summary class="rel-heading">Anotações e dados comerciais</summary><div class="cw-profile-body"></div>';
    const body = panel.lastElementChild;
    group.append(panel);
    const call = (suffix,method,content)=>request(apiFetch,endpoint+suffix,method,content);
    let loaded = false;
    function profileField(field={}) {
      return '<div class="cw-profile-field">'+
        fieldInput('Nome do campo','label',60,field.label)+fieldInput('Valor','value',500,field.value)+
        button('Remover','profile-remove')+'</div>';
    }
    function fieldInput(label,key,max,value) {
      return field(label,'<input data-cw-field="'+key+'" maxlength="'+max+'" value="'+esc(value)+'">');
    }
    function noteRow(item) {
      return '<article class="cw-profile-note"><p class="cw-notes">'+esc(item.note)+'</p><small>'+
        esc([day(item.created_at),item.created_by].filter(Boolean).join(' · '))+'</small></article>';
    }
    async function load() {
      body.textContent='Carregando…';
      const data = await call('');
      if (!panel.isConnected) return;
      body.innerHTML = '<div class="cw-form">'+field('Etiquetas manuais (uma por linha)','<textarea data-cw-tags rows="2" maxlength="920">'+esc(data.tags.join('\n'))+'</textarea>')+
        '<div data-cw-fields>'+data.fields.map(profileField).join('')+'</div><div class="cw-actions">'+button('Adicionar campo','profile-field')+
        button('Salvar etiquetas e campos','profile-save','',true)+'</div>'+
        '<h3>Notas da equipe</h3>'+field('Nova nota','<textarea data-cw-note maxlength="2000" rows="2"></textarea>')+button('Registrar nota','profile-note')+
        '<div data-cw-profile-notes>'+(data.notes.map(noteRow).join('')||empty('Nenhuma nota cadastrada.'))+'</div>'+
        (data.tasks.length ? '<h3>Tarefas vinculadas</h3><ul>'+data.tasks.map(item=>'<li>'+esc([
          item.title,day(item.due_on),item.responsible,
          item.status==='not_done' ? 'Não realizada' : item.completed_at ? 'Concluída' : 'Pendente',
          item.not_done_reason].filter(Boolean).join(' · '))+'</li>').join('')+'</ul>' : '')+
        '<p role="status" class="cw-message"></p></div>';
      loaded = true;
    }
    panel.addEventListener('toggle',()=>{
      if (!panel.open || loaded) return;
      load().catch(error=>{body.textContent=error.message;});
    });
    body.addEventListener('keydown',event=>{if (event.key==='Enter' && event.target.matches('input')) event.preventDefault();});
    body.onclick = async event => {
      const control = event.target.closest('[data-cw-action]');
      if (!control) return;
      const status = body.querySelector('[role=status]');
      const fields = body.querySelector('[data-cw-fields]');
      const action = control.dataset.cwAction;
      control.disabled = true;
      try {
        if (action==='profile-field') {
          if (fields.children.length >= 16) throw Error('Limite de 16 campos.');
          fields.insertAdjacentHTML('beforeend',profileField());
          fields.lastElementChild.querySelector('input').focus();
        }
        if (action==='profile-remove') control.closest('.cw-profile-field').remove();
        if (action==='profile-save') {
          const data = [...fields.querySelectorAll('.cw-profile-field')].map(row=>({
            label:row.querySelector('[data-cw-field=label]').value.trim(),value:row.querySelector('[data-cw-field=value]').value.trim(),
          })).filter(row=>row.label || row.value);
          await call('','PUT',{tags:body.querySelector('[data-cw-tags]').value.split('\n').map(value=>value.trim()).filter(Boolean),fields:data});
          status.textContent='Dados comerciais salvos.';
        }
        if (action==='profile-note') {
          const input = body.querySelector('[data-cw-note]');
          const saved = await call('/notes','POST',{note:input.value});
          const notes = body.querySelector('[data-cw-profile-notes]');
          notes.querySelector('.cw-empty')?.remove();
          notes.insertAdjacentHTML('afterbegin',noteRow(saved));
          input.value='';
          status.textContent='Nota registrada.';
          onActivity?.();
        }
      } catch (error) {
        status.textContent=error.message;
      } finally {control.disabled=false;}
    };
  }
  return {mount,attachProfile};
})();
