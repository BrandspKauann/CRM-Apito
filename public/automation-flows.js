/* Visual workflow editor for CRM automations. */
window.AutomationFlows = (() => {
  const endpoint = '/api/automation-flows';
  const timeZone = 'America/Sao_Paulo';
  const blockTypes = {
    trigger: {title:'Quando acontecer', icon:'▷', description:'Escolha o gatilho do fluxo.'},
    wait: {title:'Esperar', icon:'◷', description:'Adie a próxima etapa.'},
    condition: {title:'Verificar condição', icon:'⎇', description:'Direcione as etapas pela resposta.'},
    task: {title:'Criar tarefa', icon:'☑', description:'Registre uma tarefa no CRM.'},
    update: {title:'Atualizar negócio', icon:'✎', description:'Altere uma etapa ou a próxima ação.'},
    whatsapp: {title:'Enviar WhatsApp', icon:'◉', description:'Envie uma mensagem pelo número conectado.'},
    email: {title:'Enviar e-mail', icon:'✉', description:'Envie um e-mail pelo SMTP da empresa.'},
    end: {title:'Encerrar fluxo', icon:'■', description:'Finalize esta execução.'},
  };
  const blockOrder = ['trigger','wait','condition','task','update','whatsapp','email','end'];
  const messageLimit = 4000;
  const smtpHosts = [['smtp.gmail.com','Google Workspace / Gmail'],['smtp.hostinger.com','Hostinger Email']];
  const smtpPorts = [['465','465 — TLS'],['587','587 — STARTTLS']];
  const slotNames = {next:'Próxima etapa',yes:'Sim',no:'Não'};
  const stateLabels = {draft:'Rascunho',scheduled:'Programada',active:'Ativa',paused:'Pausada'};
  const runLabels = {queued:'Na fila',waiting:'Aguardando',retry:'Nova tentativa',
    done:'Concluída',skipped:'Ignorada',failed:'Falhou',cancelled:'Cancelada'};
  const triggerOptions = [['created','Negócio criado'],['stage','Negócio entrou em uma etapa'],['segment','Negócio de um segmento']];
  const waitOptions = [['minutes','Minutos'],['hours','Horas'],['days','Dias corridos']];
  const waitLimits = {minutes:525600,hours:8760,days:365};
  const stageAliases = {'Prospecção':'Entrada','Em contato':'Em negociação','Proposta':'Orçamento enviado','Perdido':'Perda'};
  const dateFormatter = new Intl.DateTimeFormat('pt-BR',{timeZone,dateStyle:'short',timeStyle:'short'});
  const dateParts = new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const rootNode = 'trigger';
  const box = {width:178,height:92,column:224,row:128,pad:25};
  function localTimeText(date) {
    const parts = Object.fromEntries(dateParts.formatToParts(date).map(part => [part.type,part.value]));
    return parts.year+'-'+parts.month+'-'+parts.day+'T'+parts.hour+':'+parts.minute;
  }

  function toZonedISO(input) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input)) return null;
    const target = Date.parse(input+'Z');
    if (!Number.isFinite(target)) return null;
    let actual = target;
    for (let pass=0;pass<3;pass++) {
      const wallTime = localTimeText(new Date(actual));
      if (wallTime === input) return new Date(actual).toISOString();
      actual += target-Date.parse(wallTime+'Z');
    }
    return null;
  }

  function formatDate(value) {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? dateFormatter.format(new Date(timestamp)) : '';
  }

  function el(tag, className='', value) {
    const output = document.createElement(tag);
    if (className) output.className = className;
    if (value !== undefined) output.textContent = value;
    return output;
  }

  function button(label, callback, classes='af-button') {
    const output = el('button',classes,label);
    output.type = 'button';
    output.addEventListener('click',callback);
    return output;
  }

  function label(text, control, help) {
    const output = el('label','af-label');
    output.append(el('span','af-label-name',text),control);
    if (help) output.append(el('span','af-help',help));
    return output;
  }

  function select(values, selected, onChange) {
    const output = el('select','af-field');
    for (const [key,title] of values) {
      const item = el('option','',title);
      item.value = key;
      output.append(item);
    }
    output.value = selected ?? '';
    output.addEventListener('change',() => onChange(output.value));
    return output;
  }

  function input(value, onInput, {type='text', placeholder='', maxLength, min, max}={}) {
    const output = el('input','af-field');
    output.type = type;
    output.value = value ?? '';
    output.placeholder = placeholder;
    if (maxLength) output.maxLength = maxLength;
    if (min !== undefined) output.min = min;
    if (max !== undefined) output.max = max;
    output.addEventListener('input',() => onInput(output.value));
    return output;
  }

  function messageField(value, onInput) {
    const field = el('textarea','af-field af-message-field');
    field.value = value ?? '';
    field.rows = 4;
    field.maxLength = messageLimit;
    field.placeholder = 'Olá, {{contato}}!';
    field.addEventListener('input',() => onInput(field.value));
    return field;
  }

  function decoration(type) {
    const icon = el('span','af-icon af-icon-'+type,blockTypes[type].icon);
    icon.setAttribute('aria-hidden','true');
    return icon;
  }

  function normalizeStages(stages) {
    return (Array.isArray(stages) ? stages : []).flatMap(stage => {
      if (typeof stage === 'string') return [[stage,stageAliases[stage] || stage]];
      const key = stage?.key ?? stage?.value;
      return typeof key === 'string' ? [[key,stage.label || stage.name || stageAliases[key] || key]] : [];
    });
  }

  function makeDraft() {
    return {id:null,name:'',status:'draft',trigger:{event:'created'},steps:[],entryId:null};
  }

  function restoreFlow(row) {
    const flow = structuredClone(row);
    flow.steps = flow.steps ?? [];
    flow.entryId = flow.steps[0]?.id ?? null;
    flow.steps.forEach((step,index) => {
      if (step.type !== 'end' && step.type !== 'condition' && step.next === undefined) {
        step.next = flow.steps[index+1]?.id ?? null;
      }
    });
    return flow;
  }

  function edges(step) {
    if (step.type === 'condition') return [['yes',step.yes],['no',step.no]];
    return step.type === 'end' ? [] : [['next',step.next]];
  }

  function configFor(type) {
    if (type === 'wait') return {amount:2,unit:'days'};
    if (type === 'task') return {title:'',dueDays:0};
    return {};
  }

  // A branch with no explicit continuation is rendered as a target the user can extend.
  function layout(flow, vertical) {
    const index = new Map(flow.steps.map(step => [step.id,step]));
    index.set(rootNode,{id:rootNode,type:'trigger',next:flow.entryId});
    const records = new Map();
    const connectors = [];
    let lane = 0;
    function place(id, depth, ancestry) {
      if (records.has(id)) return records.get(id);
      if (ancestry.has(id) || !index.has(id)) return null;
      const step = index.get(id);
      const nextAncestors = new Set(ancestry);
      nextAncestors.add(id);
      const children = edges(step).map(([slot,destination]) => {
        const child = destination && place(destination,depth+1,nextAncestors);
        if (child) return {slot,child};
        if (step.type !== 'condition') return null;
        const ghost = {id:id+'-add-'+slot,parent:id,slot,depth:depth+1,lane:lane++,ghost:true};
        records.set(ghost.id,ghost);
        return {slot,child:ghost};
      }).filter(Boolean);
      const coordinate = children.length
        ? children.reduce((sum,child) => sum+child.child.lane,0)/children.length
        : lane++;
      const placed = {...step,lane:coordinate,depth};
      records.set(id,placed);
      for (const {slot,child} of children) connectors.push({from:placed,to:child,slot});
      return placed;
    }
    place(rootNode,0,new Set());
    const nodes = [...records.values()];
    const maxDepth = nodes.reduce((depth,step) => Math.max(depth,step.depth),0);
    const width = box.pad*2 + (vertical ? (lane-1)*box.column+box.width : maxDepth*box.column+box.width);
    const height = box.pad*2 + (vertical ? maxDepth*box.row+box.height : (lane-1)*box.row+box.height);
    for (const node of nodes) {
      node.x = box.pad + (vertical ? node.lane : node.depth)*box.column;
      node.y = box.pad + (vertical ? node.depth : node.lane)*box.row;
    }
    return {nodes,connectors,width,height};
  }

  function transitionColor(slot) {
    return slot === 'yes' ? 'af-link-yes' : slot === 'no' ? 'af-link-no' : '';
  }

  function connector(record, vertical) {
    const link = el('div','af-connector '+transitionColor(record.slot));
    link.setAttribute('aria-hidden','true');
    const {from,to}=record;
    const start = vertical ? [from.x+box.width/2,from.y+box.height] : [from.x+box.width,from.y+box.height/2];
    const finish = vertical ? [to.x+box.width/2,to.y] : [to.x,to.y+box.height/2];
    const halfAxis = vertical ? 1 : 0;
    const middle = (start[halfAxis]+finish[halfAxis])/2;
    const first = vertical ? [start[0],middle] : [middle,start[1]];
    const second = vertical ? [finish[0],middle] : [middle,finish[1]];
    function straight(a,b) {
      const line = el('span','af-line');
      line.style.left = Math.min(a[0],b[0])+'px';
      line.style.top = Math.min(a[1],b[1])+'px';
      line.style.width = Math.max(1,Math.abs(a[0]-b[0]))+'px';
      line.style.height = Math.max(1,Math.abs(a[1]-b[1]))+'px';
      link.append(line);
    }
    straight(start,first);
    straight(first,second);
    straight(second,finish);
    for (const [point,dotClass] of [[start,'af-start-dot'],[finish,'af-end-dot']]) {
      const dot = el('span',dotClass);
      dot.style.left = point[0]+'px';
      dot.style.top = point[1]+'px';
      link.append(dot);
    }
    if (record.slot !== 'next') {
      const caption = el('span','af-link-label',slotNames[record.slot]);
      caption.style.left = (vertical ? finish[0]+9 : finish[0]-39)+'px';
      caption.style.top = (vertical ? finish[1]-24 : finish[1]-27)+'px';
      link.append(caption);
    }
    return link;
  }

  function mount(root,{apiFetch,stages:initialStages=[],deals:initialDeals=[]}) {
    const panel = el('div','automation-flows');
    root.replaceChildren(panel);
    let meta = {flows:[],segments:[],stages:initialStages};
    let flow = null, selection = rootNode, selectedSlot = 'next';
    let dirty = false, busy = false, loading = true, loadFailed = false;
    let paletteQuery = '', severity = 'info', notice = '';
    let zoom = 1, vertical = false, canvasScroll = [0,0];
    let canvas, scene, inspector, paletteCards, banner, editorTitle, nameResponse, actionToolbar;
    const alive = () => panel.isConnected && root.contains(panel);
    const editable = () => editableState(flow?.status);
    const stepAt = id => flow?.steps.find(step => step.id === id);
    const stageOptions = () => normalizeStages(meta.stages.length ? meta.stages : initialStages);
    const stageName = code => stageOptions().find(([key]) => key === code)?.[1] || stageAliases[code] || code || '';
    const segmentName = id => meta.segments.find(item => String(item.id) === String(id))?.name || '';
    const status = value => stateLabels[value] || 'Rascunho';
    const segmentOptions = () => meta.segments.map(item => [String(item.id),item.name]);
    const rows = value => Array.isArray(value) ? value : [];

    async function api(path='',method='GET',payload) {
      const response = await apiFetch(endpoint+path,payload === undefined
        ? {method}
        : {method,headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const result = response.status === 204 ? {} : await response.json().catch(() => ({}));
      if (!response.ok) {
        const conflict = typeof result.conflict === 'string' ? result.conflict : result.conflict?.name;
        const reason = result.error || 'Não foi possível concluir a operação.';
        throw Error(conflict && !reason.includes(conflict) ? reason+' Automação ativa: '+conflict+'.' : reason);
      }
      return result;
    }

    function showNotice(text='',kind='info') {
      notice = text;
      severity = kind;
      if (!banner) return;
      banner.textContent = notice;
      banner.hidden = !notice;
      banner.classList.toggle('af-error',severity === 'error');
    }

    function controlsBusy() {
      for (const item of panel.querySelectorAll('[data-af-mutation]')) item.disabled = busy || item.dataset.afLocked === 'true';
      panel.setAttribute('aria-busy',String(loading || busy));
    }

    function mutationControl(control, locked=false) {
      control.dataset.afMutation = '';
      control.dataset.afLocked = String(locked);
      control.disabled = busy || locked;
      return control;
    }

    async function reload() {
      loading = true;
      loadFailed = false;
      render();
      try {
        const result = await api();
        if (!alive()) return;
        meta = {...result,flows:rows(result.flows),stages:rows(result.stages),segments:rows(result.segments)};
      } catch (error) {
        if (!alive()) return;
        loadFailed = true;
        showNotice(error.message,'error');
      } finally {
        loading = false;
        if (alive()) render();
      }
    }

    function eventLabel(trigger) {
      if (trigger?.event === 'stage') return trigger.stage ? 'Entrou em '+stageName(trigger.stage) : 'Escolha uma etapa';
      if (trigger?.event === 'segment') return segmentName(trigger.segmentId) || 'Escolha um segmento';
      return 'Negócio criado';
    }

    function summary(step) {
      if (step.type === 'trigger') return eventLabel(flow.trigger);
      const settings = step.config ?? {};
      switch (step.type) {
        case 'wait': {
          const unit = waitOptions.find(([key]) => key === settings.unit)?.[1]?.toLowerCase() || '';
          const singular = {minutes:'minuto',hours:'hora',days:'dia corrido'};
          return settings.amount ? settings.amount+' '+(settings.amount === 1 ? singular[settings.unit] : unit) : 'Configure o tempo de espera';
        }
        case 'condition': {
          if (settings.segmentId) return segmentName(settings.segmentId) || 'Segmento selecionado';
          return settings.stage ? 'Está em '+stageName(settings.stage)+'?' : 'Configure a condição';
        }
        case 'task': return settings.title || 'Defina a tarefa';
        case 'update': return settings.nextAction || (settings.stage ? 'Mover para '+stageName(settings.stage) : 'Defina a alteração');
        case 'whatsapp': return settings.message?.trim().replace(/\s+/g,' ') || 'Escreva a mensagem';
        case 'email': return settings.subject || 'Escreva o assunto e a mensagem';
        default: return '';
      }
    }

    function badge(value) {
      return el('span','af-badge af-status-'+value,status(value));
    }

    function runHistory() {
      const runs = rows(meta.runs);
      if (!runs.length) return;
      const details = el('details','af-run-history');
      details.append(el('summary','af-label-name','Histórico de execuções'));
      const entries = el('ul','af-run-list');
      for (const run of runs) {
        const entry = el('li','af-run-entry');
        const deal = initialDeals.find(item => String(item.id) === String(run.dealId));
        const line = [runLabels[run.status],deal?.name || (run.dealId ? 'Negócio #'+run.dealId : ''),formatDate(run.updatedAt)];
        entry.append(el('strong','af-label-name',run.flowName || 'Automação'),el('p','af-help',line.filter(Boolean).join(' · ')));
        if (run.error) entry.append(el('p','af-inline-error',run.error));
        entries.append(entry);
      }
      details.append(entries);
      panel.append(details);
    }

    function listView() {
      const header = el('div','af-list-top');
      const actions = el('div','af-row-actions');
      if ((meta.flows.length || rows(meta.runs).length) && !loadFailed) {
        actions.append(mutationControl(button('Atualizar',() => {showNotice();void reload();}),loading));
      }
      actions.append(mutationControl(button('SMTP da empresa',() => void smtpDialog()),loading || loadFailed));
      actions.append(mutationControl(button('＋ Criar automação',() => open(),'af-button af-primary'),loading || loadFailed));
      header.append(el('h2','af-list-title','Fluxos de automação'),actions);
      panel.append(header);
      if (loading) {
        const msg = el('p','af-progress','Carregando automações…');
        msg.setAttribute('role','status');
        panel.append(msg);
        return;
      }
      if (loadFailed) {
        panel.append(button('Tentar novamente',() => {showNotice();void reload();}));
        return;
      }
      if (!meta.flows.length) {
        const empty = el('section','af-empty');
        empty.append(decoration('trigger'),el('h2','','Nenhuma automação criada'),
          el('p','','Crie um fluxo para definir quem entra, quando e o que acontece depois.'));
        panel.append(empty);
        runHistory();
        return;
      }
      const group = el('section','af-list');
      group.setAttribute('aria-label','Automações salvas');
      for (const item of meta.flows) {
        const row = el('article','af-flow-row');
        const main = el('div','af-flow-summary');
        const title = el('div','af-row-title');
        title.append(el('h3','',item.name),badge(item.status));
        main.append(decoration('trigger'),el('div','af-row-body'));
        main.lastChild.append(title,el('p','af-help',eventLabel(item.trigger)));
        const date = formatDate(item.startAt);
        if (date && item.status === 'scheduled') main.lastChild.append(el('small','af-help','Programada para '+date));
        if (item.lastError) main.lastChild.append(el('p','af-inline-error',item.lastError));
        const actions = el('div','af-row-actions');
        actions.append(mutationControl(button(editableState(item.status) ? 'Editar' : 'Abrir',() => open(item))));
        addStateActions(actions,item,true);
        row.append(main,actions);
        group.append(row);
      }
      panel.append(group);
      runHistory();
    }

    function editableState(value) { return value === 'draft' || value === 'paused'; }

    function addStateActions(parent,item,list=false) {
      const use = (text,action,css) => parent.append(mutationControl(button(text,() => void stateAction(item,action),css)));
      if (item.status === 'active' || item.status === 'scheduled') use('Pausar','pause');
      if (item.status === 'paused') use('Retomar','resume');
      if (item.id != null && (list || item.status === 'draft' || item.status === 'paused')) {
        parent.append(mutationControl(button('Excluir',() => void stateAction(item,'delete'),'af-button af-danger')));
      }
    }

    function open(item) {
      if (busy) return;
      flow = item ? restoreFlow(item) : makeDraft();
      selection = rootNode;
      selectedSlot = 'next';
      canvasScroll = [0,0];
      paletteQuery = '';
      zoom = 1;
      vertical = false;
      dirty = false;
      notice = item?.lastError || '';
      severity = item?.lastError ? 'error' : 'info';
      render();
    }

    function leave() {
      if (busy || dirty && !window.confirm('Sair sem salvar as alterações deste fluxo?')) return;
      flow = null;
      showNotice();
      render();
    }

    function rowActions() {
      actionToolbar.replaceChildren();
      actionToolbar.append(mutationControl(button('Simular',() => simulateDialog())));
      const scheduled = flow.status === 'scheduled';
      if (editable()) {
        actionToolbar.append(mutationControl(button(flow.status === 'paused' ? 'Salvar alterações' : 'Salvar rascunho',() => void saveDraft())));
      }
      if (editable() || scheduled) {
        actionToolbar.append(mutationControl(button(scheduled ? 'Reprogramar' : 'Programar',() => scheduleDialog())));
        actionToolbar.append(mutationControl(button('Executar agora',() => runDialog(),'af-button af-primary')));
        if (!scheduled) actionToolbar.append(mutationControl(button('Publicar',() => void stateAction(flow,'activate'))));
      }
      addStateActions(actionToolbar,flow);
      if (flow.id != null && (flow.status === 'active' || flow.status === 'scheduled')) {
        actionToolbar.append(mutationControl(button('Excluir',() => void stateAction(flow,'delete'),'af-button af-danger')));
      }
    }

    function editorView() {
      const header = el('div','af-editor-header');
      const top = el('div','af-editor-heading');
      const back = mutationControl(button('‹',leave,'af-button af-back'));
      back.setAttribute('aria-label','Voltar às automações');
      const heading = el('div','af-editor-names');
      heading.append(el('span','af-breadcrumb','Automações'));
      editorTitle = el('h2','af-flow-name',flow.name || 'Nova automação');
      heading.append(editorTitle);
      top.append(back,heading,badge(flow.status));
      actionToolbar = el('div','af-top-actions');
      rowActions();
      header.append(top,actionToolbar);
      panel.append(header);
      if (!editable()) panel.append(el('p','af-locked','Pause o fluxo para editar suas etapas.'));

      const grid = el('div','af-editor-grid');
      const palette = el('aside','af-side af-palette');
      palette.append(el('h3','af-panel-title','Adicionar etapa'));
      if (editable()) {
        const search = input(paletteQuery,value => {paletteQuery=value;paintPalette();},{type:'search',placeholder:'Buscar bloco'});
        search.setAttribute('aria-label','Buscar bloco');
        palette.append(search);
      }
      paletteCards = el('div','af-palette-list');
      palette.append(paletteCards);
      paintPalette();
      const workspace = el('section','af-workspace');
      workspace.setAttribute('aria-label','Editor visual do fluxo');
      const tools = el('div','af-canvas-toolbar');
      const organize = button('Organizar',() => {
        vertical = !vertical;
        drawScene(false);
        fit();
      });
      organize.title = 'Alternar disposição horizontal e vertical';
      const zoomBar = el('div','af-zoom');
      const minus = button('−',() => setZoom(zoom-.1),'af-button af-icon-button');
      minus.setAttribute('aria-label','Reduzir zoom');
      const zoomText = el('output','af-zoom-level',Math.round(zoom*100)+'%');
      zoomText.setAttribute('aria-label','Zoom atual');
      const plus = button('+',() => setZoom(zoom+.1),'af-button af-icon-button');
      plus.setAttribute('aria-label','Aumentar zoom');
      zoomBar.append(minus,zoomText,plus);
      const toolsEnd = el('div','af-toolbar-right');
      toolsEnd.append(zoomBar,button('Ajustar à tela',fit));
      tools.append(organize,toolsEnd);
      canvas = el('div','af-canvas');
      canvas.tabIndex = 0;
      canvas.setAttribute('aria-label','Fluxo. Use as setas para percorrer a área do editor.');
      scene = el('div','af-scene');
      canvas.append(scene);
      workspace.append(tools,canvas);
      inspector = el('aside','af-side af-inspector');
      inspector.setAttribute('aria-label','Configurar etapa');
      grid.append(palette,workspace,inspector);
      panel.append(grid);
      drawScene(false);
      drawInspector();
      canvas.scrollTo(...canvasScroll);
    }

    function paintPalette() {
      paletteCards.replaceChildren();
      const term = paletteQuery.trim().toLocaleLowerCase('pt-BR');
      for (const key of blockOrder) {
        const entry = blockTypes[key];
        if (term && !(entry.title+' '+entry.description).toLocaleLowerCase('pt-BR').includes(term)) continue;
        const control = mutationControl(button('',() => addBlock(key),'af-palette-card'),!editable());
        const words = el('span','af-block-words');
        words.append(el('strong','',entry.title),el('small','',entry.description));
        control.append(decoration(key),words);
        if (editable() && key !== 'trigger') {
          control.draggable = true;
          control.addEventListener('dragstart',event => {
            event.dataTransfer.setData('application/x-apito-flow-block',key);
            event.dataTransfer.effectAllowed = 'copy';
          });
          const grip = el('span','af-grip','⠿');
          grip.setAttribute('aria-hidden','true');
          control.append(grip);
        }
        paletteCards.append(control);
      }
      if (!paletteCards.childNodes.length) paletteCards.append(el('p','af-help','Nenhum bloco encontrado.'));
    }

    function selected(id,slot) {
      selection = id;
      const item = stepAt(id);
      selectedSlot = slot || (item?.type === 'condition' ? (item.yes && !item.no ? 'no' : 'yes') : 'next');
      markSelected();
      drawInspector();
    }

    function markSelected() {
      for (const control of scene.querySelectorAll('[data-af-node]')) {
        control.setAttribute('aria-pressed',String(control.dataset.afNode === selection));
      }
      for (const control of scene.querySelectorAll('[data-af-parent]')) {
        const pressed = control.dataset.afParent === selection && control.dataset.afSlot === selectedSlot;
        control.setAttribute('aria-pressed',String(pressed));
      }
    }

    function addDrop(control,parent,slot) {
      if (!editable()) return;
      control.addEventListener('dragover',event => {
        if (!event.dataTransfer.types.includes('application/x-apito-flow-block')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        control.classList.add('af-drop-target');
      });
      control.addEventListener('dragleave',() => control.classList.remove('af-drop-target'));
      control.addEventListener('drop',event => {
        event.preventDefault();
        control.classList.remove('af-drop-target');
        const key=event.dataTransfer.getData('application/x-apito-flow-block');
        if (!blockTypes[key] || key === 'trigger') return;
        selected(parent,slot);
        addBlock(key);
      });
    }

    function drawScene(keepScroll=true) {
      const scroll = keepScroll ? [canvas.scrollLeft,canvas.scrollTop] : canvasScroll;
      const model = layout(flow,vertical);
      scene.replaceChildren();
      scene.style.width = Math.ceil(model.width*zoom)+'px';
      scene.style.height = Math.ceil(model.height*zoom)+'px';
      canvas.style.setProperty('--scene-zoom',String(zoom));
      const art = el('div','af-art');
      art.style.width = model.width+'px';
      art.style.height = model.height+'px';
      for (const link of model.connectors) art.append(connector(link,vertical));
      for (const node of model.nodes) {
        const control = node.ghost
          ? button('＋ Adicionar etapa',() => selected(node.parent,node.slot),'af-ghost af-ghost-'+node.slot)
          : button('',() => selected(node.id),'af-node');
        control.style.left = node.x+'px';
        control.style.top = node.y+'px';
        if (node.ghost) {
          control.dataset.afParent=node.parent;
          control.dataset.afSlot=node.slot;
          control.setAttribute('aria-label','Adicionar etapa no ramo '+slotNames[node.slot]);
          addDrop(control,node.parent,node.slot);
        } else {
          control.dataset.afNode=node.id;
          const info=el('span','af-node-label');
          info.append(el('strong','',blockTypes[node.type].title));
          const description = summary(node);
          if (description) info.append(el('span','af-node-description',description));
          control.append(decoration(node.type),info);
          addDrop(control,node.id);
        }
        art.append(control);
      }
      scene.append(art);
      markSelected();
      canvas.scrollTo(...scroll);
    }

    function setZoom(next) {
      const ratio = Math.min(1.65,Math.max(.30, Math.round(next*100)/100))/zoom;
      const before = [canvas.scrollLeft,canvas.scrollTop];
      zoom *= ratio;
      panel.querySelector('.af-zoom-level').textContent = Math.round(zoom*100)+'%';
      drawScene();
      canvas.scrollTo(before[0]*ratio,before[1]*ratio);
    }

    function fit() {
      const model = layout(flow,vertical);
      const factor = Math.min(1,(canvas.clientWidth-20)/model.width,(canvas.clientHeight-20)/model.height);
      setZoom(factor);
      canvas.scrollTo(0,0);
    }

    function updateBlockSummary() {
      const control = Array.from(scene.querySelectorAll('[data-af-node]')).find(node => node.dataset.afNode === selection);
      if (!control) return;
      const node = stepAt(selection) || {id:rootNode,type:'trigger'};
      const description = summary(node);
      const existing = control.querySelector('.af-node-description');
      if (existing) {
        existing.textContent = description;
        existing.hidden = !description;
      } else if (description) control.querySelector('.af-node-label').append(el('span','af-node-description',description));
    }

    function change() {
      dirty = true;
      if (notice && severity === 'error') showNotice();
      updateBlockSummary();
    }

    function assign(parent,slot,destination) {
      if (parent === rootNode) flow.entryId = destination;
      else {
        const node = stepAt(parent);
        if (node) node[slot] = destination;
      }
    }

    function inbound(id) {
      const incoming = flow.entryId === id ? [[rootNode,'next']] : [];
      for (const step of flow.steps) {
        for (const [slot,next] of edges(step)) if (next === id) incoming.push([step.id,slot]);
      }
      return incoming;
    }

    function sweep() {
      const reachable = new Set();
      function visit(id) {
        const step = stepAt(id);
        if (!step || reachable.has(id)) return;
        reachable.add(id);
        for (const [,next] of edges(step)) visit(next);
      }
      visit(flow.entryId);
      flow.steps = flow.steps.filter(step => reachable.has(step.id));
    }

    function addBlock(type) {
      if (busy || !editable()) return;
      if (type === 'trigger') {selected(rootNode);return;}
      if (flow.steps.length >= 40) {showNotice('O fluxo atingiu o limite de 40 etapas.','error');return;}
      const step = stepAt(selection);
      const slot = step?.type === 'condition' ? selectedSlot : 'next';
      let parent = step?.id || rootNode;
      let destination = parent === rootNode ? flow.entryId : step?.[slot];
      let targets = [[parent,slot]];
      if (step?.type === 'end') {
        targets = inbound(step.id);
        parent = targets[0]?.[0] ?? rootNode;
        destination = step.id;
      }
      const id = globalThis.crypto.randomUUID();
      const newStep = {id,type,config:configFor(type)};
      if (type === 'condition') {
        newStep.yes = destination || null;
        newStep.no = null;
      } else if (type !== 'end') newStep.next = destination || null;
      else if (destination && step?.type !== 'end') {
        showNotice('Para encerrar este ramo, selecione sua última etapa ou um ramo vazio.','error');
        return;
      }
      for (const [parentId,parentSlot] of targets) assign(parentId,parentSlot,id);
      flow.steps.push(newStep);
      sweep();
      change();
      selected(id);
      drawScene();
      const added = Array.from(scene.querySelectorAll('[data-af-node]')).find(node => node.dataset.afNode === id);
      const boxPosition = added?.getBoundingClientRect();
      const bounds = canvas.getBoundingClientRect();
      if (boxPosition && boxPosition.right > bounds.right) canvas.scrollLeft += boxPosition.right-bounds.right+15;
      if (boxPosition && boxPosition.bottom > bounds.bottom) canvas.scrollTop += boxPosition.bottom-bounds.bottom+15;
    }

    function removeBlock(step) {
      if (busy || !editable()) return;
      const children = edges(step).map(([,id]) => id).filter(Boolean);
      if (children.length > 1 && !window.confirm('Remover a condição e as etapas dos dois ramos?')) return;
      const parents = inbound(step.id);
      for (const [parent,slot] of parents) assign(parent,slot,children.length === 1 ? children[0] : null);
      flow.steps=flow.steps.filter(item => item.id !== step.id);
      sweep();
      change();
      selected(parents[0]?.[0] || rootNode,parents[0]?.[1]);
      drawScene();
    }

    function setConfig(step,key,value) {
      if (!editable() || busy) return;
      if (value === undefined || value === '' || value === null) delete step.config[key];
      else step.config[key]=value;
      change();
    }

    function protect(control,disabled=false) {
      return mutationControl(control,disabled || !editable());
    }

    function channelSettings(type) {
      const whatsapp = type === 'whatsapp';
      const channel = el('section','af-channel-settings');
      const state = el('p','af-channel-state');
      state.setAttribute('role','status');
      function paint() {
        const ready = whatsapp ? meta.channels?.whatsapp?.connected : meta.channels?.email?.configured;
        const name = whatsapp ? 'WhatsApp' : 'SMTP';
        state.textContent = ready === true ? name+(whatsapp ? ' conectado' : ' configurado') :
          ready === false ? name+(whatsapp ? ' desconectado' : ' pendente') : 'Status indisponível';
        state.classList.toggle('af-channel-ready',ready === true);
      }
      paint();
      const controls = el('div','af-channel-actions');
      if (whatsapp) {
        const open = el('a','af-button','Abrir WhatsApp');
        open.href = '/#whatsapp';
        open.target = '_blank';
        open.rel = 'noopener noreferrer';
        const refresh = button('Atualizar status',async () => {
          refresh.disabled = true;
          try {
            meta.channels = (await api()).channels;
            paint();
          } catch (error) {
            state.textContent = error.message;
            state.classList.remove('af-channel-ready');
          } finally {
            refresh.disabled = false;
          }
        });
        controls.append(open,refresh);
      } else {
        const smtp = button(meta.channels?.email?.canConfigure === false ? 'Ver SMTP' : 'Configurar SMTP',
          () => void smtpDialog(paint));
        controls.append(smtp);
      }
      channel.append(state,controls);
      return channel;
    }

    function drawInspector() {
      inspector.replaceChildren();
      const item = stepAt(selection);
      const type = item?.type || 'trigger';
      const lead = el('div','af-inspector-title');
      lead.append(decoration(type),el('h3','af-panel-title',blockTypes[type].title));
      inspector.append(lead,el('p','af-help af-description',blockTypes[type].description));
      const form = el('div','af-inspector-fields');
      if (type === 'trigger') {
        nameResponse = input(flow.name,value => {
          flow.name = value;
          editorTitle.textContent = value || 'Nova automação';
          change();
        },{placeholder:'Acompanhar proposta',maxLength:120});
        form.append(label('Nome da automação',protect(nameResponse)));
        form.append(label('Gatilho',protect(select(triggerOptions,flow.trigger.event,value => {
          flow.trigger={event:value};
          change();
          drawInspector();
        }))));
        if (flow.trigger.event === 'stage') {
          form.append(label('Etapa do negócio',protect(select([['','Selecione uma etapa'],...stageOptions()],flow.trigger.stage,value => {
            if (value) flow.trigger.stage=value;
            else delete flow.trigger.stage;
            change();
          }))));
        } else if (flow.trigger.event === 'segment') {
          form.append(label('Segmento salvo',protect(select([['','Selecione um segmento'],...segmentOptions()],flow.trigger.segmentId,value => {
            if (value) flow.trigger.segmentId=value;
            else delete flow.trigger.segmentId;
            change();
          }),!meta.segments.length),!meta.segments.length ? 'Crie uma lista em Segmentação de contatos para usar este gatilho.' : ''));
        }
      }
      if (item) {
        item.config ||= {};
        const put = (key,value) => setConfig(item,key,value);
        const cfg = item.config;
        if (type === 'wait') {
          const group = el('div','af-fields-pair');
          const amount = protect(input(cfg.amount,value => put('amount',value ? Number(value) : undefined),
            {type:'number',min:1,max:waitLimits[cfg.unit] ?? waitLimits.days}));
          group.append(label('Tempo de espera',amount),label('Unidade',protect(select(waitOptions,cfg.unit,value => {
            amount.max = waitLimits[value];
            put('unit',value);
          }))));
          form.append(group);
          form.append(el('p','af-hint','Depois da espera, o fluxo continua a partir da etapa seguinte.'));
        }
        if (type === 'condition') {
          const matching = cfg.segmentId ? 'segment' : 'stage';
          const rule = item.conditionMode || matching;
          const chooseType = protect(select([['stage','Etapa atual do negócio'],['segment','Pertence a um segmento']],rule,value => {
            item.conditionMode=value;
            delete item.config.stage;
            delete item.config.segmentId;
            change();
            drawInspector();
          }));
          form.append(label('Regra',chooseType));
          if (rule === 'segment') {
            form.append(label('Segmento salvo',protect(select([['','Selecione um segmento'],...segmentOptions()],cfg.segmentId,value => put('segmentId',value || undefined)),!meta.segments.length)));
          } else {
            form.append(label('Etapa esperada',protect(select([['','Selecione uma etapa'],...stageOptions()],cfg.stage,value => put('stage',value)))));
          }
          const branches = el('fieldset','af-branch-fieldset');
          branches.append(el('legend','af-label-name','Inserir próxima etapa no ramo'));
          for (const slot of ['yes','no']) {
            const control = mutationControl(button(slotNames[slot],() => selected(item.id,slot),'af-button af-branch-button af-branch-'+slot),!editable());
            control.setAttribute('aria-pressed',String(selectedSlot === slot));
            branches.append(control);
          }
          form.append(branches);
        }
        if (type === 'task') {
          form.append(label('Título da tarefa',protect(input(cfg.title,value=>put('title',value),{maxLength:200,placeholder:'Retornar ao cliente'}))),
            label('Responsável',protect(input(cfg.responsible,value=>put('responsible',value),{maxLength:140,placeholder:'Equipe comercial'}))),
            label('Prazo em dias',protect(input(cfg.dueDays ?? 0,value=>put('dueDays',value ? Number(value) : undefined),{type:'number',min:0,max:365})),
              'Use 0 para uma tarefa com prazo para o mesmo dia.'));
        }
        if (type === 'update') {
          form.append(label('Nova etapa',protect(select([['','Manter a etapa atual'],...stageOptions()],cfg.stage,value=>put('stage',value)))),
            label('Próxima ação',protect(input(cfg.nextAction,value=>put('nextAction',value),{maxLength:200,placeholder:'Agendar retorno'}))));
        }
        if (type === 'whatsapp' || type === 'email') {
          form.append(channelSettings(type));
          if (type === 'email') {
            form.append(label('Assunto',protect(input(cfg.subject,value => put('subject',value),{maxLength:200}))));
          }
          form.append(label('Mensagem',protect(messageField(cfg.message,value => put('message',value)))),
            el('p','af-help','Personalize com {{contato}}, {{negocio}} e {{empresa}}.'),
            el('p','af-hint',type === 'whatsapp'
              ? 'Usa o telefone do contato vinculado ao negócio. Sem conexão, o envio aguarda o WhatsApp.'
              : 'Usa o e-mail do contato vinculado ao negócio. O remetente é a conta configurada no SMTP.'));
        }
        if (type === 'end') form.append(el('p','af-hint','Os outros ramos e as próximas execuções continuam disponíveis.'));
        if (editable()) form.append(mutationControl(button('Remover etapa',() => removeBlock(item),'af-button af-danger af-remove-node')));
      }
      inspector.append(form);
    }

    function payload() {
      const reachable = new Map(), incoming = new Map();
      function walk(id) {
        if (!id || reachable.has(id)) return;
        const step = stepAt(id);
        if (!step) return;
        const record={id:step.id,type:step.type,config:{...step.config}};
        reachable.set(id,record);
        for (const [slot,next] of edges(step)) {
          record[slot] = next || null;
          if (!next) continue;
          incoming.set(next,(incoming.get(next) ?? 0)+1);
          walk(next);
        }
      }
      walk(flow.entryId);
      const steps = [];
      const ready = flow.entryId ? [flow.entryId] : [];
      for (const id of ready) {
        const step = reachable.get(id);
        if (!step) continue;
        steps.push(step);
        for (const [,next] of edges(step)) {
          if (!next) continue;
          const remaining = incoming.get(next)-1;
          incoming.set(next,remaining);
          if (!remaining) ready.push(next);
        }
      }
      return {name:flow.name.trim(),trigger:{...flow.trigger},steps};
    }

    function preserveView() {
      if (flow && canvas?.isConnected) canvasScroll = [canvas.scrollLeft,canvas.scrollTop];
    }

    function updateList(item) {
      const index = meta.flows.findIndex(row => String(row.id) === String(item.id));
      if (index < 0) meta.flows.unshift(item);
      else meta.flows[index] = item;
    }

    async function ensureSaved() {
      if (!flow.name.trim()) {nameResponse?.focus();throw Error('Informe o nome da automação.');}
      if (flow.id != null && !dirty) return flow;
      const body = payload();
      const current = flow.id == null ? await api('','POST',body) : await api('/'+flow.id,'PUT',body);
      if (alive()) {
        flow=restoreFlow(current);
        updateList(current);
        if (selection !== rootNode && !stepAt(selection)) selection=rootNode;
        dirty=false;
      }
      return current;
    }

    async function saveDraft() {
      if (busy || !editable()) return;
      preserveView();
      busy=true;
      controlsBusy();
      try {
        await ensureSaved();
        if (!alive()) return;
        showNotice(flow.status === 'paused' ? 'Alterações salvas.' : 'Rascunho salvo.');
        render();
      } catch (error) {
        if (alive()) showNotice(error.message,'error');
      } finally {
        busy=false;
        if (alive()) controlsBusy();
      }
    }

    async function stateAction(item,action,startAt) {
      if (busy) return;
      if (action === 'delete' && !window.confirm('Excluir a automação “'+item.name+'”? Esta ação remove o fluxo das automações salvas.')) return;
      preserveView();
      busy=true;
      controlsBusy();
      const messages = {
        schedule:'Automação programada.',activate:'Automação ativa e pronta para os próximos gatilhos.',
        run:'Automação ativa. A execução foi encaminhada.',pause:'Automação pausada.',
        resume:'Automação retomada.',delete:'Automação excluída.',
      };
      try {
        if (action === 'delete') {
          await api('/'+item.id,'DELETE');
          if (!alive()) return;
          meta.flows=meta.flows.filter(row => String(row.id) !== String(item.id));
          if (flow && String(flow.id) === String(item.id)) flow=null;
        } else {
          const currentEditor = item === flow;
          const saveWithAction = currentEditor && editable() && ['schedule','activate','run','resume'].includes(action) && (item.id == null || dirty);
          const changes = {action,...(startAt ? {startAt} : {})};
          let response;
          if (saveWithAction) {
            if (!flow.name.trim()) throw Error('Informe o nome da automação.');
            if (action === 'resume') {
              const saved = await ensureSaved();
              if (!alive()) return;
              response = await api('/'+saved.id+'/action','POST',changes);
            } else {
              response = await api(item.id == null ? '' : '/'+item.id,item.id == null ? 'POST' : 'PUT',{...payload(),...changes});
            }
          } else response = await api('/'+item.id+'/action','POST',changes);
          if (!alive()) return;
          updateList(response);
          if (currentEditor) {
            flow=restoreFlow(response);
            dirty=false;
          }
        }
        showNotice(messages[action]);
        render();
      } catch (error) {
        if (alive()) showNotice(error.message,'error');
      } finally {
        busy=false;
        if (alive()) controlsBusy();
      }
    }

    function modal(title,describe) {
      const dialog = el('dialog','af-dialog');
      const header = el('h2','af-dialog-title',title);
      header.id = 'af-dialog-heading';
      dialog.setAttribute('aria-labelledby',header.id);
      const paragraph = el('p','af-help',describe);
      const content = el('div','af-dialog-content');
      const feedback = el('p','af-inline-error');
      feedback.setAttribute('role','alert');
      const actions = el('div','af-dialog-actions');
      actions.append(button('Cancelar',() => dialog.close()));
      dialog.append(header,paragraph,content,feedback,actions);
      dialog.addEventListener('close',() => dialog.remove(),{once:true});
      const show = () => {
        panel.append(dialog);
        dialog.showModal();
      };
      return {dialog,content,actions,feedback,show};
    }

    async function smtpDialog(onSaved=() => {}) {
      const box = modal('SMTP da empresa','Conecte a conta de e-mail que será usada como remetente das automações.');
      const progress = el('p','af-help','Consultando a configuração…');
      progress.setAttribute('role','status');
      box.content.append(progress);
      box.show();
      try {
        const settings = await api('/smtp');
        if (!box.dialog.open) return;
        progress.textContent = settings.configured
          ? 'SMTP configurado'+(settings.username ? ' para '+settings.username : '')+'.'
          : 'Aguardando configuração do SMTP.';
        if (!settings.canConfigure) {
          box.content.append(el('p','af-help','A conta administradora pode alterar o SMTP.'));
          return;
        }
        const form = el('form','af-smtp-fields');
        form.id = 'af-smtp-form';
        const host = select(smtpHosts,settings.host || 'smtp.gmail.com',() => updatePasswordHint());
        const port = select(smtpPorts,String(settings.port ?? 465),() => {});
        const username = input(settings.username,() => updatePasswordHint(),{
          type:'email',maxLength:254,placeholder:'contato@apitodemestre.com.br'
        });
        const password = input('',() => {},{type:'password',maxLength:1024});
        username.required = true;
        username.autocomplete = 'username';
        password.autocomplete = 'new-password';
        password.name = 'smtp-password';
        const hint = el('p','af-help');
        function updatePasswordHint() {
          const canReuse = settings.configured && host.value === settings.host &&
            username.value.trim().toLowerCase() === settings.username;
          password.required = !canReuse;
          const guide = host.value === 'smtp.gmail.com'
            ? 'Use uma senha de app do Google se a conta permitir.'
            : 'Use a senha da caixa de e-mail da Hostinger.';
          hint.textContent = canReuse ? 'Deixe em branco para manter a senha atual.' : guide;
        }
        updatePasswordHint();
        form.append(label('Servidor SMTP',host),label('Porta',port),label('E-mail do remetente',username),
          label('Senha SMTP',password),hint);
        const save = el('button','af-button af-primary','Verificar e salvar');
        save.type = 'submit';
        save.setAttribute('form',form.id);
        box.content.append(form);
        box.actions.append(save);
        box.dialog.addEventListener('close',() => {password.value = '';},{once:true});
        form.addEventListener('submit',async event => {
          event.preventDefault();
          save.disabled = true;
          box.feedback.textContent = '';
          try {
            const result = await api('/smtp','PUT',{
              host:host.value,port:Number(port.value),username:username.value.trim(),password:password.value
            });
            meta.channels ??= {};
            meta.channels.email = {...meta.channels.email,configured:result.configured,canConfigure:true};
            if (box.dialog.open) {
              onSaved();
              box.dialog.close();
              showNotice('SMTP verificado e salvo.');
            }
          } catch (error) {
            if (box.dialog.open) box.feedback.textContent = error.message;
          } finally {
            save.disabled = false;
          }
        });
      } catch (error) {
        if (!box.dialog.open) return;
        progress.remove();
        box.feedback.textContent = error.message;
      }
    }

    function scheduleDialog() {
      const box = modal('Programar automação','No horário escolhido, o fluxo roda para os negócios que atenderem ao gatilho. Depois, continua ativo para os próximos gatilhos até ser pausado ou excluído.');
      const field = input(localTimeText(new Date(Date.now()+3600000)),() => {},{type:'datetime-local'});
      box.content.append(label('Data e hora de São Paulo',field));
      box.actions.append(button('Confirmar programação',() => {
        const startAt = toZonedISO(field.value);
        if (!startAt || Date.parse(startAt) <= Date.now()) {
          box.feedback.textContent='Escolha uma data e hora futuras.';
          field.focus();
          return;
        }
        box.dialog.close();
        void stateAction(flow,'schedule',startAt);
      },'af-button af-primary'));
      box.show();
    }

    function runDialog() {
      const box = modal('Executar agora','O fluxo será ativado e vai executar para os negócios que atendem ao gatilho agora. Ele continua ativo para os próximos gatilhos.');
      box.actions.append(button('Ativar e executar',() => {box.dialog.close();void stateAction(flow,'run');},'af-button af-primary'));
      box.show();
    }

    function writeSimulation(result, host) {
      host.replaceChildren();
      const execution = rows(result.steps);
      if (result.dealId != null) host.append(el('p','',result.matched
        ? 'O negócio atende ao gatilho.' : 'O negócio não atende ao gatilho.'));
      if (execution.length) {
        const trace = el('ol','af-trace');
        for (const node of execution) {
          const title = blockTypes[node.type]?.title || '';
          const detail = slotNames[node.outcome] || '';
          if (title || detail) trace.append(el('li','',[title,detail].filter(Boolean).join(' · ')));
        }
        host.append(trace);
      }
      if (!host.childNodes.length) host.append(el('p','','A definição do fluxo passou na simulação.'));
    }

    function simulateDialog() {
      const box = modal('Simular fluxo','Valide o caminho que um negócio seguiria. O envio acontece apenas durante a execução.');
      const validDeals = rows(initialDeals).filter(item => /^[1-9]\d*$/.test(String(item.id)) && Number(item.id) <= 2147483647);
      const deals = validDeals.length ? select([['','Apenas validar etapas'],...validDeals.map(row => [String(row.id),row.name || row.title || 'Negócio '+row.id])],'',() => {}) : null;
      const output = el('section','af-simulation-results');
      output.setAttribute('aria-live','polite');
      if (deals) box.content.append(label('Negócio para simular',deals));
      box.content.append(output);
      const run = button('Simular',async () => {
        run.disabled=true;
        box.feedback.textContent='';
        output.textContent='Simulando…';
        try {
          const result = await api('/simulate','POST',{...payload(),...(deals?.value ? {dealId:Number(deals.value)} : {})});
          if (box.dialog.isConnected) writeSimulation(result,output);
        } catch (error) {
          if (!box.dialog.isConnected) return;
          output.replaceChildren();
          box.feedback.textContent=error.message;
        } finally {
          run.disabled=false;
        }
      },'af-button af-primary');
      box.actions.append(run);
      box.show();
    }

    function render() {
      if (!alive()) return;
      panel.replaceChildren();
      banner = el('p','af-feedback');
      banner.setAttribute('role','status');
      panel.append(banner);
      showNotice(notice,severity);
      if (flow) editorView();
      else listView();
      controlsBusy();
    }

    void reload();
  }

  return {mount};
})();
