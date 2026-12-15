window.ApitoOperations = (() => {
  const endpoint = '/api/operations';
  const number = new Intl.NumberFormat('pt-BR', {maximumFractionDigits:3});
  const currency = new Intl.NumberFormat('pt-BR', {style:'currency',currency:'BRL'});
  const day = new Intl.DateTimeFormat('pt-BR', {dateStyle:'medium'});
  const dateTime = new Intl.DateTimeFormat('pt-BR', {dateStyle:'short',timeStyle:'short'});
  const shortDay = new Intl.DateTimeFormat('pt-BR', {day:'2-digit'});
  const month = new Intl.DateTimeFormat('pt-BR', {month:'short'});
  const shownMoney = value => value == null || value === '' ? '—' : currency.format(value);
  const proposalValue = event => event.effective_price ?? event.proposal_price ?? Math.max(Number(event.suggested_price),Number(event.listed_price));
  const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('pt-BR').trim();
  const same = (a,b) => a != null && b != null && String(a) === String(b);
  const optionsFor = rows => rows.map(row => [row.id,row.name]);
  const nameOf = (rows,id) => rows.find(row => same(row.id,id))?.name;
  const statuses = {draft:'Rascunho',quoted:'Em negociação',confirmed:'Confirmado',completed:'Concluído',cancelled:'Cancelado'};
  const movements = {entry:'Entrada',exit:'Saída',reserve:'Reserva',release:'Liberar reserva',consume:'Baixa da reserva'};
  const movementEffects = {entry:[1,0],exit:[-1,0],reserve:[0,1],release:[0,-1],consume:[-1,-1]};
  const expenseKinds = {expense:'Despesa',revenue:'Receita'};
  const expenseStatuses = {planned:'Previsto',realized:'Realizado'};
  const navigation = {
    events:'Produção', budgets:'Orçamentos', venues:'Locais de eventos',
    inventory:'Estoque', partners:'Parceiros e fornecedores', catalog:'Produtos e serviços'
  };
  const resourceLabels = {
    inventory:{one:'item',many:'Itens em estoque',add:'Novo item',import:true,search:'Nome, código ou categoria'},
    catalog:{one:'produto ou serviço',many:'Produtos e serviços',add:'Novo produto ou serviço',import:true,search:'Nome ou categoria'}
  };
  const states = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'].map(code=>[code,code]);
  const fieldSpec = (name,label,type='text',options={}) => ({name,label,type,...options});
  const nameField = fieldSpec('name','Nome','text',{required:true,maxLength:160});
  const notesField = fieldSpec('notes','Observações','textarea',{wide:true,maxLength:2000});
  const categoryField = fieldSpec('category','Categoria','text',{maxLength:100});

  function el(tag,text,className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function button(text, onClick, primary = false) {
    const node = el('button',text,primary?'ops-button ops-primary':'ops-button');
    node.type = 'button';
    node.addEventListener('click',onClick);
    return node;
  }
  const operationIconPaths = {
    search:'<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',
    location:'<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',
    plus:'<path d="M12 5v14M5 12h14"/>',
    building:'<path d="M3 21h18M5 21V10h4m6 2h4v9M9 21V4h6v17M11 8h2m-2 4h2m-2 4h2"/>',
    chevron:'<path d="m9 6 6 6-6 6"/>',
    phone:'<path d="M5 3h4l2 5-3 2a13 13 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2Z"/>',
    mail:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
    tag:'<path d="M20 4h-7l-9 9a2 2 0 0 0 0 2.8L8.2 20a2 2 0 0 0 2.8 0l9-9V4Z"/><circle cx="16" cy="8" r="1"/>',
    layers:'<path d="m12 3 9 5-9 5-9-5 9-5Zm9 9-9 5-9-5m18 4-9 5-9-5"/>',
    source:'<circle cx="5" cy="12" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="18" cy="19" r="2"/><path d="m7 11 9-5M7 13l9 5"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
    box:'<path d="m12 3 9 5v8l-9 5-9-5V8l9-5Zm0 9 9-4m-9 4L3 8m9 4v9"/>',
    coins:'<ellipse cx="9" cy="11" rx="6" ry="3"/><path d="M3 11v6c0 1.7 2.7 3 6 3s6-1.3 6-3v-6M3 14c0 1.7 2.7 3 6 3s6-1.3 6-3m-5-8c0-1.7 2.7-3 6-3s6 1.3 6 3-2.7 3-6 3m6-3v6c0 1.5-2 2.7-5 3m5-6c0 1.5-2 2.7-5 3"/>',
    edit:'<path d="m13 6 5 5M4 20l4-.8L20 7a2.8 2.8 0 0 0-4-4L4.8 15.8 4 20Z"/>',
    link:'<path d="m10 13 4-4m-6 8-1 1a3.5 3.5 0 0 1-5-5l5-5a3.5 3.5 0 0 1 5 0m0 8a3.5 3.5 0 0 0 5 0l5-5a3.5 3.5 0 0 0-5-5l-1 1"/>'
  };
  function operationIcon(name,className='ops-venue-icon') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('class',className);
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    svg.setAttribute('fill','none');
    svg.setAttribute('stroke','currentColor');
    svg.setAttribute('stroke-width','1.7');
    svg.setAttribute('stroke-linecap','round');
    svg.setAttribute('stroke-linejoin','round');
    svg.innerHTML = operationIconPaths[name];
    return svg;
  }
  function partnerIcon(name) { return operationIcon(name,'ops-partner-icon'); }
  function partnerButton(label,icon,action,primary=false) {
    const control=button(label,action,primary);
    control.prepend(partnerIcon(icon));
    return control;
  }

  function pill(text,tone = '') {
    const node = el('span',text,'ops-pill');
    if (tone) node.dataset.tone = tone;
    return node;
  }
  function card(title) {
    const section = el('section',null,'ops-card');
    if (title) section.append(el('h2',title));
    return section;
  }
  function metrics(values) {
    const group = el('dl',null,'ops-metrics');
    values.forEach(([label,value,tone]) => {
      const entry = el('div',null,'ops-metric');
      if (tone) entry.dataset.tone=tone;
      entry.append(el('dt',label),el('dd',value));
      group.append(entry);
    });
    return group;
  }
  function detailList(fields) {
    const list = el('dl',null,'ops-detail-list');
    fields.filter(([,value])=>value).forEach(([label,value]) => {
      const entry = el('div');
      entry.append(el('dt',label),el('dd',value));
      list.append(entry);
    });
    return list;
  }
  function localDateValue(value) {
    if (!value) return '';
    const date = new Date(value);
    const local = new Date(date.getTime() - date.getTimezoneOffset()*60000);
    return local.toISOString().slice(0,16);
  }
  function calendarDate(value) {
    return value ? day.format(new Date(value.slice(0,10)+'T12:00:00')) : '';
  }

  function render(host,{apiFetch,view,navigate,openCompany,data={},directory,dealId,eventId,inventoryId,focusFinance=true}={}) {
    const requested = String(view || '').split(':')[1];
    const directList = ['venues','inventory','partners'].includes(requested);
    const root = el('section',null,'ops');
    root.setAttribute('aria-label','Operação de eventos');
    const tabs = el('div',null,'ops-tabs');
    tabs.setAttribute('role','group');
    tabs.setAttribute('aria-label','Áreas de operação');
    const notice = el('p',null,'ops-notice');
    notice.setAttribute('role','status');
    const content = el('div',null,'ops-content');
    if (!directList) root.append(tabs);
    root.append(notice,content);
    host.replaceChildren(root);

    const companies=data.companies || Array.from(directory?.companies?.values() ?? []);
    const contacts=data.contacts || Array.from(directory?.contacts?.values() ?? []);
    const deals=data.deals || [];
    const companyById=directory?.companies || new Map(companies.map(row=>[Number(row.id),row]));
    const contactById=directory?.contacts || new Map(contacts.map(row=>[Number(row.id),row]));
    const dealById=new Map(deals.map(row=>[Number(row.id),row]));
    let active = Object.hasOwn(navigation,requested) ? requested : 'events';
    let records, selected, selectedVenue, selectedPartner, partnerDetails, editing, saving=false, filter='', search='', stockHistory, proposal=false;
    let partnerOrder='asc';
    const tabButtons = new Map(Object.entries(navigation).map(([key,label]) => [key,button(label,()=>switchView(key))]));
    tabs.append(...tabButtons.values());
    indicateView();

    async function api(path='',method,data) {
      const response = await apiFetch(endpoint+path,method ? {
        method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data ?? {})
      } : undefined);
      const value = await response.json().catch(()=>({}));
      if (!response.ok) throw Error(typeof value.error === 'string' ? value.error : 'Não foi possível concluir a operação.');
      return value;
    }
    function setNotice(message='',tone='') {
      notice.textContent=message;
      notice.dataset.tone=tone;
    }
    function indicateView() {
      tabButtons.forEach((node,key)=>node.setAttribute('aria-pressed',String(key===active)));
    }
    function switchView(key,eventId) {
      if (saving || (key===active && !editing && !selected && !stockHistory)) return;
      active=key;
      selected=eventId;
      editing=null; filter=''; search=''; stockHistory=null; partnerDetails=null; proposal=false;
      indicateView();
      setNotice();
      if (records) draw();
    }
    async function load() {
      const values = await api();
      if (!['events','venues','partners','inventory','catalog','staffing'].every(key=>Array.isArray(values[key]))) {
        throw Error('Os cadastros de operação estão indisponíveis.');
      }
      records=values;
      partnerDetails=null;
    }
    async function start() {
      setNotice('Carregando operação…');
      try {
        await load();
        if (eventId != null) selected=records.events.find(event=>same(event.id,eventId))?.id;
        if (inventoryId != null && active==='inventory' && records.inventory.some(row=>same(row.id,inventoryId))) {
          editing={type:'resource',id:inventoryId};
        }
        if (dealId != null && !selected && !editing && ['events','budgets'].includes(active)) {
          selected=records.events.find(event=>same(event.deal_id,dealId))?.id;
          if (!selected) editing={type:'event',mode:{deal_id:dealId,name:dealById.get(Number(dealId))?.name}};
        }
        setNotice();
        draw();
        if (focusFinance && eventId != null && selected && root.isConnected) {
          const financeHeading=content.querySelector('.ops-event-finance h2');
          financeHeading?.focus({preventScroll:true});
          financeHeading?.scrollIntoView({block:'start'});
        }
      } catch (err) {
        setNotice(err.message,'error');
        content.replaceChildren(button('Tentar novamente',start));
      }
    }
    async function mutate(path,method,payload,success,afterWrite) {
      if (saving) return;
      saving=true;
      content.inert=true;
      content.setAttribute('aria-busy','true');
      setNotice('Salvando…');
      try {
        const value=await api(path,method,payload);
        afterWrite?.(value);
        try {
          await load();
          draw();
          setNotice(typeof success === 'function' ? success(value) : success,'success');
        } catch {
          setNotice('A alteração foi salva. Atualize a operação para consultar o resultado.','success');
          content.replaceChildren(button('Atualizar operação',start));
        }
        return true;
      } catch (err) {
        setNotice(err.message,'error');
        return false;
      } finally {
        saving=false;
        content.inert=false;
        content.removeAttribute('aria-busy');
      }
    }

    function lookupControl(spec,initial,rows) {
      const wrap=el('div',null,'ops-lookup');
      const input=el('input');
      input.type='search';
      input.autocomplete='off';
      input.placeholder=spec.placeholder || 'Pesquisar por nome';
      const matches=el('div',null,'ops-lookup-matches');
      matches.setAttribute('aria-label','Resultados da busca');
      matches.hidden=true;
      let chosen=initial ?? null;
      const chosenRow=rows.find(row=>same(row.id,chosen));
      input.value=chosenRow?.name || (chosen ? 'Registro '+chosen : '');
      input.addEventListener('input',()=>{
        chosen=null;
        const term=normalize(input.value);
        matches.replaceChildren();
        matches.hidden=term.length<2;
        input.setCustomValidity(term?'Selecione um resultado da busca.':'');
        if (matches.hidden) return;
        const options=rows.filter(row=>normalize(row.name).includes(term)).slice(0,8);
        if (!options.length) matches.append(el('p','Nenhum resultado.'));
        for (const row of options) {
          const detail=row.city || row.email || (row.id ? 'Nº '+row.id : '');
          const result=button(row.name + (detail?' · '+detail:''),()=>{
            chosen=row.id;
            input.value=row.name;
            input.setCustomValidity('');
            matches.hidden=true;
            input.focus();
          });
          matches.append(result);
        }
      });
      input.addEventListener('keydown',event=>{
        if (event.key==='Enter' && !matches.hidden && matches.querySelector('button')) {
          event.preventDefault();
          matches.querySelector('button').focus();
        }
        if (event.key==='Escape' && !matches.hidden) {
          event.preventDefault();
          matches.hidden=true;
        }
      });
      wrap.append(input,matches);
      return {element:wrap,input,value:()=>chosen == null ? null : Number(chosen)};
    }

    function buildField(spec,initial) {
      const field=el('div',null,spec.wide?'ops-field ops-wide':'ops-field');
      const label=el('label',spec.label);
      const value=initial ?? spec.defaultValue ?? '';
      let input,control;
      if (spec.type==='lookup') {
        control=lookupControl(spec,value || null,spec.rows);
        input=control.input;
      } else if (spec.type==='select') {
        input=el('select');
        if (spec.empty !== false) input.add(new Option(spec.placeholder || 'Selecione', ''));
        for (const [key,display] of spec.options) input.add(new Option(display,String(key)));
        input.value=String(value);
      } else if (spec.type==='textarea') {
        input=el('textarea');
        input.value=value;
      } else {
        input=el('input');
        input.type=spec.type;
        input.value=spec.type==='datetime-local' ? localDateValue(value) : value;
      }
      input.id='ops-input-'+spec.name;
      input.name=spec.name;
      input.required=Boolean(spec.required);
      label.htmlFor=input.id;
      if (spec.maxLength) input.maxLength=spec.maxLength;
      if (spec.type==='number') {
        input.step=spec.step ?? '0.01';
        input.min=spec.min ?? 0;
        if (spec.max != null) input.max=spec.max;
      }
      if (spec.placeholder && spec.type!=='lookup' && spec.type!=='select') input.placeholder=spec.placeholder;
      field.append(label,control?.element || input);
      return {field,input,value:control?.value ?? (() => {
        if (spec.numeric || spec.type==='number') return input.value==='' ? null : Number(input.value);
        if (spec.type==='datetime-local') {
          if (!input.value) return null;
          return initial && input.value===localDateValue(initial) ? initial : new Date(input.value).toISOString();
        }
        return input.value.trim();
      })};
    }

    function editor(title,specs,row,saveLabel,submit,close) {
      const panel=card(title);
      panel.classList.add('ops-editor');
      const form=el('form',null,'ops-form');
      const values=Object.fromEntries(specs.map(spec=>[spec.name,buildField(spec,row?.[spec.name])]));
      form.append(...Object.values(values).map(control=>control.field));
      const actions=el('div',null,'ops-form-actions ops-wide');
      const save=el('button',saveLabel,'ops-button ops-primary');
      save.type='submit';
      actions.append(button('Cancelar',close),save);
      form.append(actions);
      form.addEventListener('submit',event=>{
        event.preventDefault();
        const payload=Object.fromEntries(Object.entries(values).map(([key,control])=>[key,control.value()]));
        submit(payload);
      });
      panel.append(form);
      return {panel,values};
    }

    function openEditor(type,id=null,mode=null) {
      editing={type,id,mode};
      setNotice();
      draw();
      content.querySelector('.ops-editor :is(input,select)')?.focus();
    }
    function closeEditor() {
      editing=null;
      draw();
      content.querySelector('.ops-toolbar button, .ops-event-title button')?.focus();
    }
    function resourceFields(key,row) {
      if (key==='venues') return [{...nameField,maxLength:180},
        fieldSpec('address','Endereço','text',{wide:true,maxLength:300}),
        fieldSpec('city','Cidade','text',{maxLength:140}),
        fieldSpec('state','UF','select',{options:row?.state && !states.some(([value])=>value===row.state)
          ? [...states,[row.state,row.state]] : states}),
        fieldSpec('postal_code','CEP','text',{required:true,maxLength:9,placeholder:'00000-000'}),
        fieldSpec('capacity','Capacidade','number',{step:1,min:1,max:2147483647}),{...notesField,maxLength:3000}];
      if (key==='partners') return [{...nameField,maxLength:180},{...categoryField,maxLength:120},
        fieldSpec('city','Cidade','text',{maxLength:140}),
        fieldSpec('email','E-mail','email',{maxLength:254}),
        fieldSpec('phone','Telefone','tel',{maxLength:60}),{...notesField,maxLength:3000}];
      if (key==='inventory') return [nameField,fieldSpec('code','Código','text',{maxLength:100}),
        categoryField,fieldSpec('unit','Unidade','text',{defaultValue:'un',maxLength:35}),
        fieldSpec('minimum','Estoque mínimo','number',{defaultValue:0,step:'0.001'}),
        fieldSpec('cost','Custo unitário (R$)','number',{defaultValue:0}),
        fieldSpec('partner_id','Fornecedor','select',{options:optionsFor(records.partners),numeric:true}),notesField,
        ...(!row?[fieldSpec('initial_quantity','Saldo inicial','number',{defaultValue:0,step:'0.001'})]:[])];
      return [nameField,categoryField,fieldSpec('unit','Unidade','text',{defaultValue:'un',maxLength:35}),
        fieldSpec('cost','Custo unitário (R$)','number',{defaultValue:0}),
        fieldSpec('price','Preço de venda (R$)','number',{defaultValue:0}),
        fieldSpec('description','Descrição','textarea',{wide:true,maxLength:2000})];
    }


    function venueMatches(row, term, state) {
      return (!state || row.state===state) && (!term ||
        [row.name,row.address,row.city,row.state,row.postal_code].some(value=>normalize(value).includes(term)) ||
        (/^[\d-]+$/.test(term) && String(row.postal_code ?? '').replace(/\D/g,'').includes(term.replace(/-/g,''))));
    }

    function venueAddress(row) {
      const city = [row.city,row.state].filter(Boolean).join(' / ');
      return [row.address,city,row.postal_code ? 'CEP '+row.postal_code : ''].filter(Boolean);
    }

    function operationDialog(title,area,kind) {
      const dialog = el('dialog',null,'ops-'+area+'-dialog ops-'+area+'-'+kind+'-dialog');
      const heading = el('header',null,'ops-dialog-heading');
      const label = el('h2',title);
      label.id='ops-'+area+'-'+kind+'-title';
      dialog.setAttribute('aria-labelledby',label.id);
      const close = () => { if (!saving) dialog.close(); };
      const closeButton = button('×',close);
      closeButton.classList.add('ops-dialog-close');
      closeButton.setAttribute('aria-label','Fechar janela');
      heading.append(label,closeButton);
      dialog.addEventListener('cancel',event=>{if (saving) event.preventDefault();});
      dialog.addEventListener('close',()=>dialog.remove(),{once:true});
      return {dialog,heading,close};
    }

    async function saveOperationDialog(dialog, status, write, onSaved) {
      if (saving) return false;
      status.textContent = 'Salvando…';
      const controls = [...dialog.querySelectorAll('input,select,textarea,button')].filter(control=>!control.disabled);
      controls.forEach(control=>control.disabled=true);
      const saved = await write();
      if (saved) onSaved?.();
      else if (dialog.open) {
        status.textContent = notice.textContent;
        setNotice();
        controls.forEach(control=>control.disabled=false);
        dialog.querySelector('button[type="submit"]:enabled')?.focus();
      }
      return saved;
    }

    function focusSelectedVenue() {
      content.querySelector('.ops-venue-option[aria-pressed="true"]')?.focus({preventScroll:true});
    }

    function openVenueEditor(row) {
      if (saving) return;
      setNotice();
      const {dialog,heading,close} = operationDialog(row ? 'Editar local' : 'Criar local','venue','editor');
      const status = el('p',null,'ops-venue-error ops-wide');
      status.setAttribute('role','status');
      const edit = editor(null,resourceFields('venues',row),row,'Salvar local',payload=>
        saveOperationDialog(dialog,status,()=>mutate('/venues'+(row?'/'+row.id:''),row?'PUT':'POST',payload,
          row ? 'Local atualizado.' : 'Local cadastrado.', value => {
            selectedVenue = value.id;
            if (!venueMatches(payload,normalize(search),filter)) search=filter='';
            dialog.close();
          }),focusSelectedVenue),close);
      const form = edit.panel.querySelector('form');
      form.insertBefore(status,form.lastElementChild);
      edit.panel.prepend(heading);
      dialog.append(edit.panel);
      root.append(dialog);
      dialog.showModal();
      edit.values.name.input.focus();
    }

    function openVenueLink(row) {
      if (saving) return;
      setNotice();
      const {dialog,heading,close} = operationDialog('Vincular local ao evento','venue','link');
      const panel = card();
      panel.classList.add('ops-editor');
      const form = el('form',null,'ops-venue-link-form');
      const split = el('div',null,'ops-venue-split');
      const choices = el('section',null,'ops-venue-link-fields');
      const details = el('section',null,'ops-venue-details');
      details.setAttribute('aria-label','Detalhes do local');
      renderVenueDetails(details,row,()=>{
        dialog.close();
        openVenueEditor(row);
      });
      const activeEvents = records.events.filter(event=>['draft','quoted','confirmed'].includes(event.status));
      const eventPicker = buildField(fieldSpec('venue_event','Evento ativo','select',{
        options:activeEvents.map(event=>[event.id,[event.name,event.starts_at && dateTime.format(new Date(event.starts_at))]
          .filter(Boolean).join(' · ')]),
        placeholder:'Selecione um evento ativo',numeric:true,required:true
      }));
      const eventStatus = el('p',activeEvents.length ? '' : 'Nenhum evento ativo disponível.','ops-venue-link-status');
      eventStatus.setAttribute('role','status');
      const status = el('p',null,'ops-venue-error');
      status.setAttribute('role','status');
      const submit = el('button','Vincular ao evento','ops-button ops-primary');
      submit.type='submit';
      const actions = el('div',null,'ops-form-actions');
      actions.append(button('Cancelar',close),submit);
      choices.append(eventPicker.field,eventStatus);
      split.append(choices,details);
      form.append(split,status,actions);
      panel.append(heading,form);
      dialog.append(panel);

      function currentEvent() {
        return activeEvents.find(event=>same(event.id,eventPicker.input.value));
      }
      function describeEvent() {
        const event = currentEvent();
        const linked = same(event?.venue_id,row.id);
        submit.disabled = !event || linked;
        if (!event) {
          eventStatus.textContent = activeEvents.length ? '' : 'Nenhum evento ativo disponível.';
        } else if (linked) {
          eventStatus.textContent = 'Este local já está vinculado ao evento.';
        } else if (event.venue_id) {
          const previous = nameOf(records.venues,event.venue_id) || 'Local cadastrado';
          eventStatus.textContent = 'Local atual: '+previous+'. Este vínculo vai substituí-lo.';
        } else {
          eventStatus.textContent = 'O evento está sem local definido.';
        }
      }
      eventPicker.input.disabled = !activeEvents.length;
      eventPicker.input.addEventListener('change',describeEvent);
      form.addEventListener('submit',event=>{
        event.preventDefault();
        const item = currentEvent();
        if (!item || same(item.venue_id,row.id)) return;
        void saveOperationDialog(dialog,status,()=>mutate('/events/'+item.id+'/venue','PATCH',
          {venue_id:row.id,previous_venue_id:item.venue_id ?? null},
          'Local vinculado a '+item.name+'.',()=>dialog.close()),focusSelectedVenue);
      });
      describeEvent();
      root.append(dialog);
      dialog.showModal();
      (eventPicker.input.disabled ? heading.querySelector('button') : eventPicker.input).focus();
    }

    function renderVenueDetails(panel, row, edit = ()=>openVenueEditor(row)) {
      panel.replaceChildren();
      if (!row) {
        panel.append(el('p','Selecione um local para ver os detalhes.','ops-empty'));
        return;
      }
      const title = el('div',null,'ops-venue-detail-heading');
      title.append(el('h3',row.name));
      if (row.source_id) title.append(pill('MeEventos'));
      const address = el('div',null,'ops-venue-address');
      address.append(operationIcon('location'));
      const lines = el('div');
      for (const line of venueAddress(row)) lines.append(el('p',line));
      if (!lines.childElementCount) lines.append(el('p','Endereço não informado.'));
      address.append(lines);
      const properties = detailList([
        ['Capacidade',row.capacity ? number.format(row.capacity)+' pessoas' : 'Não informada'],
        ['Observações',row.notes || 'Sem observações']
      ]);
      panel.append(title,address,properties,button('Editar local',edit));
    }

    function renderVenues() {
      const section = card(directList ? null : navigation.venues);
      section.classList.add('ops-venues');
      section.setAttribute('aria-label','Cadastro de locais');
      const filters = el('div',null,'ops-filters ops-venue-filters');
      const query = buildField(fieldSpec('filter_query','Buscar','search',{placeholder:'Buscar por nome ou endereço'}),search);
      const searchBox = el('div',null,'ops-venue-search');
      searchBox.append(operationIcon('search'),query.input);
      query.field.append(searchBox);
      const availableStates = Array.from(new Set(records.venues.map(row=>row.state).filter(Boolean))).sort();
      const uf = buildField(fieldSpec('group_filter','UF','select',{
        options:availableStates.map(value=>[value,value]),placeholder:'Todas as UFs'
      }),filter);
      filters.append(query.field,uf.field);
      const split = el('div',null,'ops-venue-split');
      const results = el('section',null,'ops-venue-results');
      results.setAttribute('aria-label','Locais cadastrados');
      const count = el('p',null,'ops-count');
      count.setAttribute('aria-live','polite');
      const list = el('div',null,'ops-venue-list');
      list.setAttribute('role','group');
      list.setAttribute('aria-label','Selecionar local para ver detalhes');
      const details = el('section',null,'ops-venue-details');
      details.setAttribute('aria-label','Detalhes do local');
      results.append(count,list);
      split.append(results,details);
      const footer = el('div',null,'ops-venue-footer');
      const create = button('Criar local',()=>openVenueEditor(),true);
      create.prepend(operationIcon('plus'));
      footer.append(button('Importar do MeEventos',()=>mutate('/import/venues','POST',{},value=>value.inserted
        ? number.format(value.inserted)+' registrados nesta importação.'
        : 'Os registros disponíveis já constam neste cadastro.')),create);
      section.append(filters,split,footer);

      function fill() {
        const term = normalize(search);
        const venues = records.venues.filter(row=>venueMatches(row,term,filter));
        const chosen = venues.find(row=>same(row.id,selectedVenue)) || venues[0];
        selectedVenue = chosen?.id;
        count.textContent = number.format(venues.length)+' '+(venues.length===1?'resultado':'resultados');
        list.replaceChildren(...venues.map(row=>{
          const pick = el('button',null,'ops-venue-option');
          pick.type='button';
          pick.setAttribute('aria-label',row.name);
          pick.setAttribute('aria-pressed',String(same(row.id,selectedVenue)));
          pick.addEventListener('click',()=>{
            list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
            pick.setAttribute('aria-pressed','true');
            selectedVenue=row.id;
            renderVenueDetails(details,row);
            openVenueLink(row);
          });
          const info = el('span',null,'ops-venue-option-text');
          info.append(el('strong',row.name),...venueAddress(row).map(line=>el('span',line)));
          pick.append(el('span',null,'ops-venue-marker'),info);
          return pick;
        }));
        list.scrollTop=0;
        if (!venues.length) list.append(el('p',term || filter
          ? 'Nenhum local encontrado para esses filtros.' : 'Nenhum local cadastrado.','ops-empty'));
        renderVenueDetails(details,chosen);
      }

      query.input.addEventListener('input',()=>{search=query.input.value;fill();});
      uf.input.addEventListener('change',()=>{filter=uf.input.value;fill();});
      fill();
      content.append(section);
    }

    const partnerUses = [
      ['events','calendar','Parceiro principal do evento','Vinculado como parceiro principal em eventos.','evento','eventos'],
      ['inventory','box','Fornecedor de item de estoque','Vinculado a itens do estoque.','item','itens'],
      ['expenses','coins','Parceiro financeiro','Vinculado a lançamentos financeiros de eventos.','lançamento','lançamentos']
    ];
    const partnerActiveStatuses=['draft','quoted','confirmed'];

    function partnerMatches(row,term,category) {
      return (!category || row.category===category) &&
        (!term || [row.name,row.category,row.city].some(value=>normalize(value).includes(term)));
    }
    function partnerMetadata(row) {
      const lines=String(row.notes || '').split(/\r?\n/);
      const originLine=lines.findIndex(line=>/^Origem: MeEventos\. Tipo: (Fornecedor|Parceiro)\.$/i.test(line.trim()));
      const type=originLine<0?'':lines[originLine].trim().match(/Tipo: (Fornecedor|Parceiro)/i)[1];
      return {source:type?'MeEventos':'',type,notes:lines.filter((_,index)=>index!==originLine).join('\n').trim()};
    }
    function partnerMark(icon) {
      const mark=el('span',null,'ops-partner-mark');
      mark.append(partnerIcon(icon));
      return mark;
    }
    function focusSelectedPartner() {
      content.querySelector('.ops-partner-option[aria-pressed="true"]')?.focus({preventScroll:true});
    }
    function renderPartners() {
      const layout=el('div',null,'ops-partners');
      const sidebar=el('section',null,'ops-partner-sidebar');
      const details=el('section',null,'ops-partner-details');
      sidebar.setAttribute('aria-label','Cadastros de parceiros e fornecedores');
      details.setAttribute('aria-label','Ficha do parceiro ou fornecedor');
      const add=partnerButton('Novo parceiro ou fornecedor','plus',()=>openPartnerEditor(),true);
      const filters=el('div',null,'ops-partner-filters');
      const searchBox=el('div',null,'ops-partner-search');
      const query=el('input');
      query.type='search';
      query.setAttribute('aria-label','Buscar parceiro, categoria ou cidade');
      query.placeholder='Buscar parceiro, categoria ou cidade';
      query.value=search;
      searchBox.append(partnerIcon('search'),query);
      const category=el('select');
      category.setAttribute('aria-label','Categoria');
      category.add(new Option('Todas as categorias',''));
      const alphabetical=new Intl.Collator('pt-BR',{sensitivity:'base',numeric:true});
      const categories=[...new Set(records.partners.map(row=>row.category).filter(Boolean))].sort(alphabetical.compare);
      for (const name of categories) category.add(new Option(name,name));
      category.value=filter;
      filters.append(searchBox,category);

      const meta=el('div',null,'ops-partner-meta');
      const count=el('p');
      count.setAttribute('aria-live','polite');
      const sort=el('select');
      sort.setAttribute('aria-label','Ordenar por nome');
      sort.add(new Option('Ordenar por: Nome (A–Z)','asc'));
      sort.add(new Option('Ordenar por: Nome (Z–A)','desc'));
      sort.value=partnerOrder;
      meta.append(count,sort);
      const list=el('div',null,'ops-partner-list');
      list.setAttribute('role','group');
      list.setAttribute('aria-label','Selecionar parceiro ou fornecedor');
      sidebar.append(add,filters,meta,list);
      layout.append(sidebar,details);
      content.append(layout);

      function show(row) {
        if (!row) {
          selectedPartner=null;
          details.replaceChildren(el('p','Selecione um parceiro ou fornecedor para consultar a ficha.','ops-empty'));
          return;
        }
        selectedPartner=row.id;
        renderPartnerDetails(details,row);
        if (!same(partnerDetails?.id,row.id)) void loadPartnerDetails(details,row);
      }
      function fill(resetScroll) {
        const term=normalize(search);
        const rows=records.partners.filter(row=>partnerMatches(row,term,filter))
          .sort((a,b)=>(partnerOrder==='asc'?1:-1)*alphabetical.compare(a.name,b.name));
        const chosen=rows.find(row=>same(row.id,selectedPartner)) || rows[0];
        count.textContent=number.format(rows.length)+' '+(rows.length===1?'registro':'registros');
        list.replaceChildren(...rows.map(row=>{
          const entry=el('button',null,'ops-partner-option');
          entry.type='button';
          entry.setAttribute('aria-label',row.name);
          entry.setAttribute('aria-pressed',String(same(row.id,chosen?.id)));
          const info=el('span',null,'ops-partner-option-info');
          info.append(el('strong',row.name));
          const description=[row.category,partnerMetadata(row).type].filter(Boolean).join(' · ');
          if (description) info.append(el('span',description));
          const phone=el('span',row.phone || 'Telefone não informado','ops-partner-phone');
          phone.prepend(partnerIcon('phone'));
          info.append(phone);
          entry.append(partnerMark('building'),info,partnerIcon('chevron'));
          entry.addEventListener('click',()=>{
            list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
            entry.setAttribute('aria-pressed','true');
            show(row);
            if (details.offsetTop>sidebar.offsetTop) {
              details.querySelector('h2')?.focus({preventScroll:true});
              details.scrollIntoView({block:'start'});
            }
          });
          return entry;
        }));
        if (!rows.length) list.append(el('p',search || filter
          ? 'Nenhum parceiro ou fornecedor encontrado para esses filtros.' : 'Nenhum parceiro ou fornecedor cadastrado.','ops-empty'));
        if (resetScroll) list.scrollTop=0;
        else {
          const checked=list.querySelector('[aria-pressed="true"]');
          if (checked) list.scrollTop=checked.getBoundingClientRect().top-list.getBoundingClientRect().top;
        }
        show(chosen);
      }
      query.addEventListener('input',()=>{search=query.value;fill(true);});
      category.addEventListener('change',()=>{filter=category.value;fill(true);});
      sort.addEventListener('change',()=>{partnerOrder=sort.value;fill(true);});
      fill(false);
    }

    async function loadPartnerDetails(panel,row) {
      const request={id:row.id};
      partnerDetails=request;
      try {
        request.data=await api('/partners/'+row.id);
      } catch (error) {
        request.error=error.message;
      }
      if (panel.isConnected && partnerDetails===request && same(selectedPartner,row.id)) renderPartnerDetails(panel,row);
    }

    function renderPartnerDetails(panel,row) {
      const current=same(partnerDetails?.id,row.id)?partnerDetails:null;
      const details=current?.data;
      const partner={...row,...details?.partner};
      const company=companyById.get(Number(partner.company_id));
      const companyName=partner.company_name || company?.name;
      const metadata=partnerMetadata(partner);
      const nameFocused=panel.querySelector('h2')===document.activeElement;
      const header=el('header',null,'ops-partner-header');
      const title=el('div',null,'ops-partner-title');
      const name=el('h2',partner.name);
      name.tabIndex=-1;
      title.append(name);
      if (partner.category) {
        const category=pill(partner.category);
        category.prepend(partnerIcon('tag'));
        title.append(category);
      }
      header.append(partnerMark('building'),title,partnerButton('Editar cadastro','edit',()=>openPartnerEditor(partner)));
      const body=el('div',null,'ops-partner-body');
      const fields=el('dl',null,'ops-partner-fields');
      let companyValue=companyName || (partner.company_id?'Empresa vinculada':'Sem vínculo');
      if (company && openCompany) {
        companyValue=partnerButton(companyName,'building',()=>openCompany(Number(company.id)));
        companyValue.classList.add('ops-partner-company');
      }
      const roles=[details?.inventory.length && 'Fornecedor',details?.events.length && 'Parceiro de eventos'].filter(Boolean);
      for (const [icon,label,value] of [
        ['tag','Categoria',partner.category],['layers','Tipo',metadata.type || roles.join(' · ')],
        ['phone','Telefone',partner.phone],['mail','E-mail',partner.email],['location','Cidade',partner.city],
        ['source','Origem',metadata.source],['building','Empresa do CRM vinculada',companyValue]
      ]) {
        const field=el('div');
        const term=el('dt',label);
        term.prepend(partnerIcon(icon));
        const description=el('dd');
        description.append(value || '—');
        field.append(term,description);
        fields.append(field);
      }
      body.append(fields);
      if (metadata.notes) {
        const notes=el('details',null,'ops-partner-notes');
        notes.append(el('summary','Observações'),el('p',metadata.notes));
        body.append(notes);
      }
      const usage=el('section',null,'ops-partner-uses');
      usage.append(el('h3','Usos no sistema'));
      if (details) {
        for (const [key,icon,label,description,singular,plural] of partnerUses) {
          const total=details[key].length;
          const entry=el('button',null,'ops-partner-use');
          entry.type='button';
          const copy=el('span',null,'ops-partner-use-copy');
          copy.append(el('strong',label),el('span',description));
          entry.append(partnerMark(icon),copy,pill(number.format(total)+' '+(total===1?singular:plural),
            total && key!=='inventory'?'confirmed':''),partnerIcon('chevron'));
          entry.addEventListener('click',()=>openPartnerUses(partner,key,label,details[key]));
          usage.append(entry);
        }
      } else if (current?.error) {
        const error=el('p',current.error,'ops-partner-status');
        error.setAttribute('role','status');
        usage.append(error,button('Tentar novamente',()=>{
          void loadPartnerDetails(panel,row);
          renderPartnerDetails(panel,row);
        }));
      } else {
        const status=el('p','Carregando vínculos…','ops-partner-status');
        status.setAttribute('role','status');
        usage.append(status);
      }
      body.append(usage);
      const footer=el('footer',null,'ops-partner-footer');
      footer.append(partnerButton('Vincular empresa do CRM','link',()=>openPartnerLink(partner,'company')),
        partnerButton('Selecionar para evento','calendar',()=>openPartnerLink(partner,'events'),true));
      panel.replaceChildren(header,body,footer);
      if (nameFocused) name.focus({preventScroll:true});
    }

    function showPartnerDialog(dialog,panel,focus) {
      dialog.append(panel);
      root.append(dialog);
      dialog.showModal();
      (focus && !focus.disabled ? focus : panel.querySelector('button'))?.focus();
    }

    function openPartnerEditor(row) {
      const {dialog,heading,close}=operationDialog(row?'Editar cadastro':'Novo parceiro ou fornecedor','partner','editor');
      const status=el('p',null,'ops-partner-status ops-wide');
      status.setAttribute('role','status');
      const edit=editor(null,resourceFields('partners',row),row,'Salvar cadastro',payload=>
        saveOperationDialog(dialog,status,()=>mutate('/partners'+(row?'/'+row.id:''),row?'PUT':'POST',
          payload,row?'Cadastro atualizado.':'Cadastro criado.',value=>{
            selectedPartner=value.id;
            if (!partnerMatches(payload,normalize(search),filter)) search=filter='';
            dialog.close();
          }),focusSelectedPartner),close);
      const form=edit.panel.querySelector('form');
      form.insertBefore(status,form.lastElementChild);
      edit.panel.prepend(heading);
      showPartnerDialog(dialog,edit.panel,edit.values.name.input);
    }

    function openPartnerLink(row,key) {
      const companyLink=key==='company';
      const eventLink=key==='events';
      const title=companyLink?'Vincular empresa do CRM':eventLink?'Selecionar para evento':'Vincular item de estoque';
      const options=companyLink ? companies : eventLink
        ? records.events.filter(event=>partnerActiveStatuses.includes(event.status)) : records.inventory;
      const {dialog,heading,close}=operationDialog(title,'partner','link');
      const panel=card();
      panel.classList.add('ops-editor');
      const form=el('form');
      const context=el('p',row.name,'ops-partner-dialog-context');
      const field=companyLink ? buildField(fieldSpec('partner_company','Empresa do CRM','lookup',{
        required:true,rows:companies,placeholder:'Digite o nome da empresa'
      }),row.company_id) : buildField(fieldSpec('partner_target',eventLink?'Evento ativo':'Item de estoque','select',{
        required:true,numeric:true,options:options.map(item=>[item.id,[item.name,
          eventLink?(item.starts_at && dateTime.format(new Date(item.starts_at))):item.code].filter(Boolean).join(' · ')])
      }));
      const message=el('p',null,'ops-partner-link-context');
      const status=el('p',null,'ops-partner-status');
      status.setAttribute('role','status');
      const actions=el('div',null,'ops-form-actions');
      const save=el('button','Confirmar vínculo','ops-button ops-primary');
      save.type='submit';
      field.input.disabled=save.disabled=!options.length;
      actions.append(button('Cancelar',close),save);
      if (companyLink && row.company_id) {
        actions.prepend(button('Desvincular empresa',()=>writeLink(null)));
      }
      form.append(field.field,message,status,actions);
      panel.append(heading,context,form);

      function describeLink() {
        if (!options.length) {
          message.textContent=eventLink?'Nenhum evento ativo disponível.':companyLink?'Nenhuma empresa cadastrada.':'Nenhum item de estoque cadastrado.';
          return;
        }
        if (companyLink) {
          message.textContent=row.company_id?'Selecionar outra empresa substitui o vínculo atual.':'Selecione uma empresa nos resultados da busca.';
          return;
        }
        const target=options.find(item=>same(item.id,field.value()));
        const linked=same(target?.partner_id,row.id);
        save.disabled=!target || linked;
        const previous=nameOf(records.partners,target?.partner_id);
        message.textContent=linked?'Este cadastro já está vinculado.':target?.partner_id
          ? 'O vínculo com '+(previous || 'o parceiro atual')+' será substituído.' : '';
      }
      function writeLink(companyId) {
        const target=companyLink?null:options.find(item=>same(item.id,field.value()));
        if (!companyLink && (!target || same(target.partner_id,row.id))) return;
        const url=companyLink?'/partners/'+row.id+'/company':'/'+key+'/'+target.id+'/partner';
        const payload=companyLink?{company_id:companyId,previous_company_id:row.company_id ?? null}
          : {partner_id:row.id,previous_partner_id:target.partner_id ?? null};
        void saveOperationDialog(dialog,status,()=>mutate(url,'PATCH',payload,
          companyLink && companyId==null?'Empresa desvinculada.':'Vínculo atualizado.',()=>dialog.close()),focusSelectedPartner);
      }
      field.input.addEventListener('change',describeLink);
      form.addEventListener('submit',event=>{
        event.preventDefault();
        const chosen=field.value();
        if (companyLink && !chosen) return;
        writeLink(chosen);
      });
      describeLink();
      showPartnerDialog(dialog,panel,field.input);
    }

    function openPartnerUses(row,key,title,items) {
      const {dialog,heading,close}=operationDialog(title,'partner','uses');
      const panel=card();
      panel.classList.add('ops-editor');
      const list=el('div',null,'ops-partner-usage-list');
      if (!items.length) list.append(el('p','Nenhum vínculo registrado.','ops-empty'));
      for (const item of items) {
        const line=el('div',null,'ops-row');
        const text=el('div',null,'ops-row-main');
        text.append(el('strong',key==='expenses'?item.description:item.name));
        const caption=key==='events'?[statuses[item.status],item.starts_at && dateTime.format(new Date(item.starts_at))]
          : key==='inventory'?[item.code,item.category]:[item.event_name,calendarDate(item.occurred_on),shownMoney(item.amount)];
        const supporting=caption.filter(Boolean).join(' · ');
        if (supporting) text.append(el('p',supporting));
        const view=button(key==='inventory'?'Abrir item':'Abrir evento',()=>{
          dialog.close();
          if (key==='inventory') navigate('inventoryList',{inventoryId:item.id});
          else navigate('operations',{eventId:item.event_id ?? item.id,focusFinance:key==='expenses'});
        });
        line.append(text,view);
        list.append(line);
      }
      const actions=el('div',null,'ops-form-actions');
      actions.append(button('Fechar',close));
      if (key!=='expenses') {
        actions.append(button(key==='events'?'Selecionar para evento':'Vincular item de estoque',()=>{
          dialog.close();
          openPartnerLink(row,key);
        },true));
      }
      panel.append(heading,el('p',row.name,'ops-partner-dialog-context'),list,actions);
      showPartnerDialog(dialog,panel);
    }

    function renderResource() {
      const key=active;
      const labels=resourceLabels[key];
      if (key==='inventory' && stockHistory) {
        renderStockHistory();
        return;
      }
      const section=card();
      const actions=el('div',null,'ops-actions');
      const add=button(labels.add,()=>openEditor('resource'),true);
      if (labels.import) actions.append(button('Importar do MeEventos',()=>mutate(
        '/import/'+key,'POST',{},value=>value.inserted
          ? number.format(value.inserted)+' registrados nesta importação.'
          : 'Os registros disponíveis já constam neste cadastro.'
      )));
      actions.append(add);
      const top=el('div',null,'ops-toolbar');
      if (!directList) top.append(el('h2',labels.many));
      top.append(actions);
      section.append(top);
      if (editing?.type==='resource') {
        const row=records[key].find(entry=>same(entry.id,editing.id));
        const edit=editor(row?'Editar '+labels.one:labels.add,resourceFields(key,row),row,'Salvar',payload=>{
          mutate('/'+key+(row?'/'+row.id:''),row?'PUT':'POST',payload,'Cadastro salvo.',()=>{editing=null;});
        },closeEditor);
        section.append(edit.panel);
      }

      const filters=el('div',null,'ops-filters');
      const searchControl=buildField(fieldSpec('filter_query','Buscar','search',{placeholder:labels.search}),search);
      const categories=Array.from(new Set(records[key].map(row=>row.category).filter(Boolean))).sort((a,b)=>a.localeCompare(b,'pt-BR'));
      const category=buildField(fieldSpec('group_filter','Categoria','select',
        {options:categories.map(value=>[value,value]),placeholder:'Todas as categorias'}),filter);
      filters.append(searchControl.field,category.field);
      const count=el('p',null,'ops-count');
      count.setAttribute('aria-live','polite');
      const list=el('div',null,'ops-list');
      section.append(filters,count,list);
      const fill=()=>{
        const term=normalize(search);
        const rows=records[key].filter(row=>(!filter || row.category===filter) &&
          (!term || [row.name,row.city,row.address,row.state,row.code,row.category].some(value=>normalize(value).includes(term))));
        count.textContent=number.format(rows.length)+' '+(rows.length===1?'registro':'registros');
        list.replaceChildren(...rows.map(row=>resourceRow(key,row)));
        if (!rows.length) {
          list.append(el('p',term || filter?'Nenhum resultado para esses filtros.':'Nenhum cadastro ainda.','ops-empty'));
        }
      };
      searchControl.input.addEventListener('input',()=>{search=searchControl.input.value;fill();});
      category.input.addEventListener('change',()=>{filter=category.input.value;fill();});
      fill();
      content.append(section);
    }

    function resourceRow(key,row) {
      const line=el('article',null,'ops-row');
      const main=el('div',null,'ops-row-main');
      const badges=el('div',null,'ops-badges');
      if (row.source_id) badges.append(pill('MeEventos'));
      if (key==='inventory' && Number(row.quantity)-Number(row.reserved)<=Number(row.minimum)) badges.append(pill('Estoque baixo','warning'));
      const group=el('div',null,'ops-row-heading');
      group.append(el('h3',row.name),badges);
      main.append(group);
      const details={
        inventory:[row.code,row.category,number.format(Number(row.quantity)-Number(row.reserved))+' '+(row.unit || 'un')+' livres',
          number.format(row.reserved)+' reservados',nameOf(records.partners,row.partner_id)],
        catalog:[row.category,row.unit,shownMoney(row.price)]
      }[key].filter(Boolean);
      if (details.length) main.append(el('p',details.join(' · ')));
      const description=key==='catalog' ? row.description : row.notes;
      if (description) main.append(el('p',description,'ops-row-note'));
      const actions=el('div',null,'ops-actions');
      if (key==='inventory') actions.append(button('Movimentações',()=>openMovementDialog(row.id)));
      actions.append(button('Editar',()=>openEditor('resource',row.id)));
      line.append(main,actions);
      return line;
    }

    function applyStockHistory(history,result) {
      history.items=result.items || [];
      history.reservations=result.reservations || [];
      history.error=null;
      const stock=records.inventory.find(row=>same(row.id,history.id));
      if (stock && result.stock) Object.assign(stock,result.stock);
    }

    async function openStock(id,returnTo) {
      setNotice();
      const history={id,loading:true,items:[],reservations:[],returnTo};
      stockHistory=history;
      editing=null;
      draw();
      try {
        const result=await api('/inventory/'+id+'/movements');
        if (stockHistory!==history || !root.isConnected) return;
        applyStockHistory(history,result);
      } catch (error) {
        if (stockHistory!==history) return;
        history.error=error.message;
      } finally {
        if (stockHistory===history && root.isConnected) {
          history.loading=false;
          draw();
        }
      }
    }

    function renderStockHistory() {
      const stock=records.inventory.find(row=>same(row.id,stockHistory.id));
      if (!stock) {
        stockHistory=null;
        renderResource();
        return;
      }
      const section=card();
      const top=el('div',null,'ops-toolbar');
      const label=el('div');
      const returnTo=stockHistory.returnTo;
      label.append(button(returnTo?'Voltar ao evento':'Voltar ao estoque',()=>{
        if (returnTo) switchView(...returnTo);
        else {stockHistory=null;editing=null;setNotice();draw();}
      }),el('h2',stock.name));
      const create=button('Registrar movimentação',()=>openMovementDialog(stock.id),true);
      create.disabled=stockHistory.loading;
      top.append(label,create);
      section.append(top,metrics([
        ['Saldo total',number.format(stock.quantity)+' '+stock.unit],
        ['Disponível',number.format(Number(stock.quantity)-Number(stock.reserved))+' '+stock.unit],
        ['Reservado',number.format(stock.reserved)+' '+stock.unit],
        ['Estoque mínimo',number.format(stock.minimum)+' '+stock.unit]
      ]));
      const list=el('div',null,'ops-list');
      if (stockHistory.loading) list.append(el('p','Carregando movimentações…','ops-empty'));
      else if (stockHistory.error) list.append(el('p',stockHistory.error,'ops-empty'),button('Recarregar movimentações',()=>openStock(stock.id,returnTo)));
      else if (!stockHistory.items.length) list.append(el('p','Nenhuma movimentação registrada.','ops-empty'));
      else for (const entry of stockHistory.items) {
        const line=el('article',null,'ops-row');
        const description=el('div',null,'ops-row-main');
        const title=el('div',null,'ops-row-heading');
        title.append(el('h3',movements[entry.kind] || 'Movimentação'));
        if (entry.edited_at) {
          const edited=pill('Editada');
          edited.title=[entry.edited_by,'em '+dateTime.format(new Date(entry.edited_at))].filter(Boolean).join(' ');
          title.append(edited);
        }
        description.append(title);
        const event=entry.event_name || nameOf(records.events,entry.event_id);
        const timestamp=entry.created_at || entry.occurred_at;
        const detail=[timestamp?dateTime.format(new Date(timestamp)):'',event,entry.notes].filter(Boolean).join(' · ');
        if (detail) description.append(el('p',detail));
        const actions=el('div',null,'ops-actions');
        actions.append(el('strong',number.format(entry.quantity)+' '+stock.unit,'ops-value'),
          button('Editar movimentação',()=>openMovementDialog(stock.id,entry)));
        line.append(description,actions);
        list.append(line);
      }
      section.append(list);
      content.append(section);
    }

    async function refreshStockHistory(id) {
      const history=stockHistory;
      if (!history || !same(history.id,id)) return;
      try {
        const result=await api('/inventory/'+id+'/movements');
        if (stockHistory!==history || !root.isConnected) return;
        applyStockHistory(history,result);
      } catch (error) {
        if (stockHistory!==history) return;
        history.error=error.message;
      }
      if (root.isConnected && !editing) draw();
    }

    function openMovementDialog(inventoryId,initial={},returnTo) {
      if (saving) return;
      setNotice();
      const correcting=initial.id!=null;
      const title=correcting?'Editar movimentação':'Registrar movimentação';
      const {dialog,heading,close}=operationDialog(title,'stock','movement');
      const panel=card();
      panel.classList.add('ops-editor');
      const form=el('form',null,'ops-stock-form');
      const grid=el('div',null,'ops-stock-form-grid');
      const fields=el('div',null,'ops-stock-fields');
      const summary=el('section',null,'ops-stock-summary');
      const item=buildField(fieldSpec('inventory_id','Item','select',
        {options:optionsFor(records.inventory),numeric:true,required:true,placeholder:'Selecione um item'}),inventoryId);
      item.input.disabled=correcting;
      const kind=buildField(fieldSpec('kind','Tipo','select',
        {options:Object.entries(movements),defaultValue:'entry',empty:false}),initial.kind);
      const event=buildField(fieldSpec('event_id','Evento','select',
        {options:optionsFor(records.events),numeric:true,placeholder:'Sem evento'}),initial.event_id);
      const amount=buildField(fieldSpec('quantity','Quantidade','number',
        {required:true,min:'0.001',step:'0.001',max:99999999999.999}),initial.quantity);
      const note=buildField({...notesField,maxLength:1000},initial.notes);
      const quantityBox=el('div',null,'ops-stock-quantity');
      const unit=el('span');
      unit.setAttribute('aria-hidden','true');
      quantityBox.append(amount.input,unit);
      amount.field.append(quantityBox);
      const shortage=el('p',null,'ops-stock-shortage');
      shortage.id='ops-stock-quantity-message';
      shortage.setAttribute('role','status');
      amount.input.setAttribute('aria-describedby',shortage.id);
      const useAvailable=button('',()=>{
        if (available==null || available<=0) return;
        amount.input.value=String(available/1000);
        updateForm();
        amount.input.focus();
      });
      useAvailable.className='ops-stock-use';
      useAvailable.hidden=true;
      amount.field.append(shortage,useAvailable);
      const balanceNote=el('p',null,'ops-stock-balance-note');
      balanceNote.setAttribute('role','status');
      const status=el('p',null,'ops-stock-save-status');
      status.setAttribute('role','status');
      const footer=el('footer',null,'ops-stock-actions');
      const extra=el('div',null,'ops-stock-extra');
      const showHistory=button('Histórico de movimentações',()=>{
        const id=item.value();
        if (saving || !id) return;
        dialog.close();
        if (returnTo) {
          active='inventory';
          indicateView();
        }
        void openStock(id,returnTo || stockHistory?.returnTo);
      });
      showHistory.className='ops-stock-link';
      showHistory.hidden=correcting;
      if (!correcting) {
        note.field.hidden=true;
        note.field.id='ops-stock-notes';
        const showNotes=button('Observações',()=>{
          note.field.hidden=!note.field.hidden;
          showNotes.setAttribute('aria-expanded',String(!note.field.hidden));
          if (!note.field.hidden) note.input.focus();
        });
        showNotes.className='ops-stock-link';
        showNotes.setAttribute('aria-expanded','false');
        showNotes.setAttribute('aria-controls',note.field.id);
        extra.append(showHistory,showNotes);
      }
      const actions=el('div',null,'ops-form-actions');
      const cancel=button('Cancelar',close);
      cancel.classList.add('ops-stock-cancel');
      const submit=el('button',correcting?'Salvar alterações':'Registrar movimentação','ops-button ops-primary');
      submit.type='submit';
      actions.append(cancel,submit);
      footer.append(extra,actions);
      fields.append(item.field,kind.field,event.field,amount.field);
      grid.append(fields,summary);
      form.append(grid,note.field,status,footer);
      panel.append(heading,form);
      dialog.append(panel);

      let currentStock,reservations,available;
      let pending=false, loadError='', loadId=0, lastPayload, requestId;
      const thousandths=value=>Math.round(Number(value || 0)*1000);
      const currentEvent=()=>records.events.find(row=>same(row.id,event.input.value));

      function updateEvents() {
        const eventId=event.input.value;
        const reserve=kind.input.value==='reserve';
        const requiresEvent=['reserve','release','consume'].includes(kind.input.value);
        const eligible=records.events.filter(row=>!reserve || !['completed','cancelled'].includes(row.status) ||
          correcting && initial.kind==='reserve' && same(row.id,initial.event_id));
        event.input.replaceChildren(new Option(requiresEvent?'Selecione o evento':'Sem evento',''),
          ...eligible.map(row=>new Option(row.name,String(row.id))));
        event.input.value=eligible.some(row=>same(row.id,eventId))?eventId:'';
        event.input.required=requiresEvent;
      }

      function updateForm() {
        const selectedKind=kind.input.value;
        const selectedEvent=currentEvent();
        const activeUnit=currentStock?.unit || '';
        const shownUnit=activeUnit==='un'?'un.':activeUnit;
        const unitAmount=value=>number.format(value/1000)+(shownUnit?' '+shownUnit:'');
        const longAmount=value=>activeUnit==='un'
          ? number.format(value/1000)+(value===1000?' unidade':' unidades') : unitAmount(value);
        const stockTotal=currentStock?thousandths(currentStock.quantity):null;
        const stockReserved=currentStock?thousandths(currentStock.reserved):null;
        unit.textContent=shownUnit;
        summary.replaceChildren(el('h3','Saldo do item'));
        if (currentStock) summary.append(metrics([
          ['Livres',unitAmount(stockTotal-stockReserved)],
          ['Reservadas',unitAmount(stockReserved)]
        ]));
        summary.append(balanceNote);
        const held=reservations?.find(row=>same(row.event_id,selectedEvent?.id))?.quantity;
        balanceNote.textContent=loadError || (pending?'Consultando saldo…':!currentStock?'Selecione um item para consultar o saldo.':
          selectedEvent && thousandths(held)>0 && ['reserve','release','consume'].includes(selectedKind)
            ? 'Reserva deste evento: '+unitAmount(thousandths(held)) : '');
        showHistory.hidden=correcting || same(stockHistory?.id,item.input.value);
        showHistory.disabled=!item.value();

        available=null;
        if (currentStock && !pending && !loadError) {
          const [stockEffect,reserveEffect]=correcting?movementEffects[initial.kind]:[0,0];
          const previous=correcting?thousandths(initial.quantity):0;
          const baseTotal=stockTotal-stockEffect*previous;
          const baseReserved=stockReserved-reserveEffect*previous;
          if (selectedKind==='reserve' || selectedKind==='exit') available=Math.max(0,baseTotal-baseReserved);
          if (selectedEvent && (selectedKind==='release' || selectedKind==='consume')) {
            const priorHeld=thousandths(held)-(same(selectedEvent.id,initial.event_id)?reserveEffect*previous:0);
            available=Math.max(0,Math.min(priorHeld,baseReserved,selectedKind==='consume'?baseTotal:Infinity));
          }
        }
        const entered=thousandths(amount.input.valueAsNumber);
        const missing=available!=null && entered>available?entered-available:0;
        const operation={exit:'esta saída',reserve:'esta reserva',release:'esta liberação',consume:'esta baixa'}[selectedKind];
        const deficit=missing ? (missing===1000?'Falta ':'Faltam ')+longAmount(missing)+' para '+operation+'.' : '';
        shortage.textContent=deficit;
        if (deficit) amount.input.setAttribute('aria-invalid','true');
        else amount.input.removeAttribute('aria-invalid');
        useAvailable.hidden=!deficit || !available;
        useAvailable.textContent=available?'Usar '+longAmount(available):'';
        submit.textContent=correcting?'Salvar alterações':selectedKind==='reserve'?'Confirmar reserva':'Registrar movimentação';
        submit.disabled=saving || !currentStock || pending || Boolean(loadError || deficit) ||
          !amount.input.validity.valid || event.input.required && !selectedEvent;
      }

      async function loadBalance(force=false) {
        const sequence=++loadId;
        const id=Number(item.input.value);
        currentStock=records.inventory.find(row=>same(row.id,id));
        reservations=[];
        pending=Boolean(currentStock);
        loadError='';
        updateForm();
        if (!currentStock) return;
        try {
          const snapshot=!force && stockHistory && same(stockHistory.id,id) && !stockHistory.loading && !stockHistory.error
            ? {stock:currentStock,reservations:stockHistory.reservations}
            : await api('/inventory/'+id+'/movements');
          if (loadId!==sequence || !dialog.open) return;
          currentStock=snapshot.stock ? {...currentStock,...snapshot.stock} : currentStock;
          reservations=snapshot.reservations || [];
        } catch (error) {
          if (loadId!==sequence || !dialog.open) return;
          loadError=error.message;
        } finally {
          if (loadId===sequence && dialog.open) {
            pending=false;
            updateForm();
          }
        }
      }

      item.input.addEventListener('change',()=>void loadBalance());
      kind.input.addEventListener('change',()=>{updateEvents();updateForm();});
      event.input.addEventListener('change',updateForm);
      amount.input.addEventListener('input',updateForm);
      form.addEventListener('submit',async submitEvent=>{
        submitEvent.preventDefault();
        if (submit.disabled || saving) return;
        const id=item.value();
        const payload={kind:kind.value(),quantity:amount.value(),event_id:event.value(),notes:note.value()};
        const serialized=JSON.stringify(payload);
        if (!correcting && serialized!==lastPayload) requestId=window.crypto.randomUUID();
        lastPayload=serialized;
        const history=stockHistory;
        const saved=await saveOperationDialog(dialog,status,()=>mutate(
          '/inventory/'+id+'/movements'+(correcting?'/'+initial.id:''),
          correcting?'PATCH':'POST',
          correcting?{...payload,revision:initial.revision}:{...payload,request_id:requestId},
          correcting?'Movimentação atualizada.':'Movimentação registrada.',()=>dialog.close()));
        if (!saved && !correcting && dialog.open) void loadBalance(true);
        if (!saved || !history || stockHistory!==history) return;
        if (same(history.id,id)) await refreshStockHistory(id);
        else await openStock(id,history.returnTo);
      });
      updateEvents();
      root.append(dialog);
      dialog.showModal();
      void loadBalance();
      (correcting?amount.input:inventoryId?kind.input:item.input).focus();
    }

    function eventFields() {
      return [
        fieldSpec('name','Nome do evento','text',{required:true,maxLength:160,wide:true}),
        fieldSpec('status','Situação','select',{options:Object.entries(statuses),empty:false,defaultValue:'draft'}),
        fieldSpec('venue_id','Local','select',{options:optionsFor(records.venues),numeric:true,placeholder:'A definir'}),
        fieldSpec('starts_at','Início','datetime-local'),
        fieldSpec('ends_at','Término','datetime-local'),
        fieldSpec('contact_id','Contato do cliente','lookup',{rows:contacts}),
        fieldSpec('deal_id','Oportunidade no funil','lookup',{rows:deals}),
        fieldSpec('partner_id','Parceiro principal','select',{options:optionsFor(records.partners),numeric:true}),
        fieldSpec('staffing_event_id','Escala vinculada','select',{options:optionsFor(records.staffing),numeric:true,placeholder:'Nenhuma escala'}),
        fieldSpec('proposal_price','Preço da proposta (R$)','number',{placeholder:'Calcular a partir dos itens e da margem'}),
        fieldSpec('target_margin','Margem desejada (%)','number',{defaultValue:33,max:'99.99'}),
        fieldSpec('tax_percent','Impostos (%)','number',{defaultValue:0,max:'99.99'}),
        fieldSpec('commission_percent','Comissão (%)','number',{defaultValue:0,max:'99.99'}),
        notesField
      ];
    }

    function renderEventEditor(row) {
      const newLabel=active==='budgets'?'Novo orçamento':'Novo evento';
      const edit=editor(row?'Editar evento':newLabel,eventFields(),row || editing?.mode,'Salvar evento',payload=>{
        mutate('/events'+(row?'/'+row.id:''),row?'PUT':'POST',payload,'Evento salvo.',value=>{
          selected=value.id ?? value.event?.id ?? row?.id;
          editing=null;
        });
      },closeEditor);
      content.append(edit.panel);
    }

    function renderEventList() {
      const budgets=active==='budgets';
      const events=records.events;
      const section=card();
      const top=el('div',null,'ops-toolbar');
      top.append(el('h2',budgets?'Orçamentos e propostas':'Agenda de produção'),
        button(budgets?'Novo orçamento':'Novo evento',()=>openEditor('event'),true));
      section.append(top);
      const filters=el('div',null,'ops-filters');
      const term=buildField(fieldSpec('event_query','Buscar','search',{placeholder:'Nome do evento, cliente ou local'}),search);
      const status=buildField(fieldSpec('event_filter','Situação','select',{
        options:Object.entries(statuses),placeholder:'Todas as situações'
      }),filter);
      filters.append(term.field,status.field);
      const list=el('div',null,'ops-list');
      const count=el('p',null,'ops-count');
      count.setAttribute('aria-live','polite');
      section.append(filters,count,list);
      const fill=()=>{
        const query=normalize(search);
        const visible=events.filter(event=>{
          const terms=[event.name,nameOf(records.venues,event.venue_id),clientName(event)];
          if (filter && event.status!==filter) return false;
          return !query || terms.some(text=>normalize(text).includes(query));
        });
        count.textContent=number.format(visible.length)+' '+(visible.length===1?'evento':'eventos');
        list.replaceChildren(...visible.map(event=>eventRow(event,budgets)));
        if (!visible.length) list.append(el('p',query || filter?'Nenhum resultado para esses filtros.':(budgets?'Nenhum orçamento ainda.':'Nenhum evento na agenda.'),'ops-empty'));
      };
      term.input.addEventListener('input',()=>{search=term.input.value;fill();});
      status.input.addEventListener('change',()=>{filter=status.input.value;fill();});
      fill();
      content.append(section);
      if (!budgets) renderUnlinkedStaffing();
    }
    function renderUnlinkedStaffing() {
      const linked=new Set(records.events.map(event=>event.staffing_event_id));
      const available=records.staffing.filter(event=>!linked.has(event.id));
      if (!available.length) return;
      const section=card();
      const top=el('div',null,'ops-toolbar');
      top.append(el('h2','Escalas sem planejamento'));
      if (navigate) top.append(button('Ver todas as escalas',()=>navigate('staffing')));
      section.append(top);
      const list=el('div',null,'ops-list');
      for (const schedule of available.slice(0,8)) {
        const line=el('article',null,'ops-row');
        const info=el('div',null,'ops-row-main');
        info.append(el('h3',schedule.name),el('p',dateTime.format(new Date(schedule.starts_at))));
        line.append(info,button('Planejar evento',()=>openEditor('event',null,{
          name:schedule.name,starts_at:schedule.starts_at,ends_at:schedule.ends_at,staffing_event_id:schedule.id
        })));
        list.append(line);
      }
      section.append(list);
      content.append(section);
    }
    function clientName(event) {
      const contact=contactById.get(Number(event.contact_id));
      const deal=dealById.get(Number(event.deal_id));
      return contact?.name || companyById.get(Number(deal?.company))?.name || contactById.get(Number(deal?.contact))?.name;
    }
    function eventRow(event,budgets) {
      const line=el('article',null,'ops-row ops-event-row');
      const date=el('div',null,'ops-date');
      if (event.starts_at) {
        const instant=new Date(event.starts_at);
        date.append(el('strong',shortDay.format(instant)),el('span',month.format(instant).replace('.','')));
        date.setAttribute('aria-label',day.format(instant));
      } else date.append(el('span','Sem data'));
      const main=el('div',null,'ops-row-main');
      const heading=el('div',null,'ops-row-heading');
      heading.append(el('h3',event.name),pill(statuses[event.status] || event.status,event.status));
      const detail=[event.starts_at?dateTime.format(new Date(event.starts_at)):'',nameOf(records.venues,event.venue_id),clientName(event)].filter(Boolean);
      main.append(heading);
      if (detail.length) main.append(el('p',detail.join(' · ')));
      const end=el('div',null,'ops-actions');
      if (budgets) end.append(el('strong',shownMoney(proposalValue(event)),'ops-value'));
      end.append(button('Abrir '+(budgets?'orçamento':'evento'),()=>{
        selected=event.id;
        setNotice();
        draw();
        content.querySelector('.ops-event-title h2')?.focus();
      }));
      line.append(date,main,end);
      return line;
    }


    function renderEventDetail(event) {
      if (proposal) {
        renderProposal(event);
        return;
      }
      const overview=card();
      overview.classList.add('ops-event-overview');
      const title=el('div',null,'ops-event-title');
      const identity=el('div');
      identity.append(button(active==='budgets'?'Voltar aos orçamentos':'Voltar à produção',()=>{
        selected=null;editing=null;setNotice();draw();
      }));
      const heading=el('h2',event.name);
      heading.tabIndex=-1;
      const headingGroup=el('div',null,'ops-row-heading');
      headingGroup.append(heading,pill(statuses[event.status] || event.status,event.status));
      identity.append(headingGroup);
      const actions=el('div',null,'ops-actions');
      actions.append(button('Editar evento',()=>openEditor('event',event.id)),
        event.proposal_id?button('Ver proposta aceita',()=>window.DealProposals.open({apiFetch,dealId:event.deal_id}),true):button('Visualizar proposta',()=>{proposal=true;editing=null;draw();content.querySelector('.ops-proposal h2')?.focus();},true));
      title.append(identity,actions);
      overview.append(title);
      const venue=records.venues.find(row=>same(row.id,event.venue_id));
      const dates=event.starts_at && event.ends_at
        ? dateTime.format(new Date(event.starts_at))+' a '+dateTime.format(new Date(event.ends_at))
        : 'A definir';
      const related=detailList([
        ['Data e horário',dates],
        ['Local',venue?.name || 'A definir'],
        ['Cliente',clientName(event)],
        ['Oportunidade',dealById.get(Number(event.deal_id))?.name],
        ['Parceiro',nameOf(records.partners,event.partner_id)],
        ['Escala',nameOf(records.staffing,event.staffing_event_id)]
      ]);
      overview.append(related);
      if (event.notes) overview.append(el('p',event.notes,'ops-event-notes'));
      if (event.staffing_event_id && navigate) {
        overview.append(button('Abrir escala',()=>navigate('staffing',event.staffing_event_id)));
      } else if (event.starts_at && event.ends_at) {
        overview.append(button('Criar escala para este evento',()=>mutate('/events/'+event.id+'/staffing','POST',{},
          'Escala vinculada ao evento.')));
      }
      content.append(overview);
      if (editing?.type==='event') renderEventEditor(event);
      const budget=card('Precificação');
      budget.append(metrics([
        ['Custo estimado',shownMoney(event.estimated_cost)],
        ['Preço dos itens',shownMoney(event.listed_price)],
        [event.has_production?'Venda sugerida':'Preço mínimo',shownMoney(event.suggested_price)],
        ['Preço da proposta',shownMoney(proposalValue(event)),'accent'],
        ['Margem calculada',event.net_margin == null ? '—' : number.format(event.net_margin)+'%',
          event.net_margin != null && Number(event.net_margin)<Number(event.target_margin)?'warning':'']
      ]));
      if(event.has_production)budget.append(button('Custos e ordem de serviço',()=>window.ServiceOrders.open({apiFetch,eventId:event.id,onUpdate:async()=>{await load();draw();}}),true));
      else budget.append(el('p','Meta de margem '+number.format(event.target_margin)+'% · Impostos '+
        number.format(event.tax_percent)+'% · Comissão '+number.format(event.commission_percent)+'%','ops-summary-note'));
      content.append(budget);
      if(!event.proposal_id)renderEventItems(event);
      renderExpenses(event);
    }

    function itemEditor(event,item) {
      const edit=editor(item?'Editar item':'Adicionar item',[
        fieldSpec('catalog_id','Produto ou serviço','select',{options:optionsFor(records.catalog),numeric:true}),
        fieldSpec('inventory_id','Item de estoque','select',{options:optionsFor(records.inventory),numeric:true}),
        fieldSpec('name','Descrição do item','text',{required:true,maxLength:160,wide:true}),
        fieldSpec('quantity','Quantidade','number',{required:true,defaultValue:1,min:'0.001',step:'0.001'}),
        fieldSpec('unit_cost','Custo unitário (R$)','number',{required:true,defaultValue:0}),
        fieldSpec('unit_price','Preço unitário (R$)','number',{required:true,defaultValue:0})
      ],item,'Salvar item',payload=>{
        mutate('/events/'+event.id+'/items'+(item?'/'+item.id:''),item?'PUT':'POST',payload,'Item do evento salvo.',()=>{editing=null;});
      },closeEditor);
      function setFrom(sourceKey,clearKey,rows) {
        edit.values[sourceKey].input.addEventListener('change',()=>{
          const value=edit.values[sourceKey].input.value;
          const entry=rows.find(row=>same(row.id,value));
          if (!entry) return;
          edit.values[clearKey].input.value='';
          edit.values.name.input.value=entry.name;
          edit.values.unit_cost.input.value=entry.cost ?? 0;
          edit.values.unit_price.input.value=entry.price ?? 0;
        });
      }
      setFrom('catalog_id','inventory_id',records.catalog);
      setFrom('inventory_id','catalog_id',records.inventory);
      return edit.panel;
    }
    function deleteLine(event,type,id,description) {
      if (!window.confirm('Remover '+description+' deste evento?')) return;
      mutate('/events/'+event.id+'/'+type+'/'+id,'DELETE',{},'Registro removido.',()=>{editing=null;});
    }
    function renderEventItems(event) {
      const section=card();
      const tools=el('div',null,'ops-toolbar');
      tools.append(el('h2','Itens do evento'),button('Adicionar item',()=>openEditor('item'),true));
      section.append(tools);
      const rows=event.items || [];
      if (editing?.type==='item') section.append(itemEditor(event,rows.find(row=>same(row.id,editing.id))));
      const list=el('div',null,'ops-list');
      if (!rows.length) list.append(el('p','Adicione serviços, equipamentos ou itens avulsos ao evento.','ops-empty'));
      for (const row of rows) {
        const line=el('article',null,'ops-row');
        const main=el('div',null,'ops-row-main');
        main.append(el('h3',row.name),el('p',number.format(row.quantity)+' × '+shownMoney(row.unit_price)+
          ' · Custo unitário '+shownMoney(row.unit_cost)));
        const controls=el('div',null,'ops-actions');
        controls.append(button('Editar',()=>openEditor('item',row.id)));
        if (row.inventory_id && records.inventory.some(item=>same(item.id,row.inventory_id))) {
          controls.append(button('Reservar no estoque',()=>{
            openMovementDialog(row.inventory_id,{kind:'reserve',quantity:row.quantity,event_id:event.id},[active,event.id]);
          }));
        }
        controls.append(button('Remover',()=>deleteLine(event,'items',row.id,'o item')));
        line.append(main,controls);
        list.append(line);
      }
      section.append(list);
      content.append(section);
    }

    function expenseEditor(event,row) {
      return editor(row?'Editar lançamento':'Novo lançamento',[
        fieldSpec('description','Descrição','text',{required:true,wide:true,maxLength:240}),
        fieldSpec('kind','Tipo','select',{options:Object.entries(expenseKinds),empty:false,defaultValue:'expense'}),
        fieldSpec('status','Situação','select',{options:Object.entries(expenseStatuses),empty:false,defaultValue:'planned'}),
        fieldSpec('amount','Valor (R$)','number',{required:true,min:'0.01'}),
        fieldSpec('category','Categoria','text',{maxLength:100,placeholder:'Transporte, equipe, alimentação…'}),
        fieldSpec('occurred_on','Vencimento ou data da baixa','date'),
        fieldSpec('partner_id','Parceiro ou fornecedor','select',{options:optionsFor(records.partners),numeric:true})
      ],row,'Salvar lançamento',payload=>{
        mutate('/events/'+event.id+'/expenses'+(row?'/'+row.id:''),row?'PUT':'POST',payload,'Lançamento salvo.',()=>{editing=null;});
      },closeEditor).panel;
    }
    function renderExpenses(event) {
      const section=card();
      section.classList.add('ops-event-finance');
      const tools=el('div',null,'ops-toolbar');
      const title=el('h2','Financeiro do evento');
      title.tabIndex=-1;
      tools.append(title,button('Novo lançamento',()=>openEditor('expense'),true));
      section.append(tools,metrics([
        ['Despesas realizadas',shownMoney(event.actual_cost)],
        ['Receitas realizadas',shownMoney(event.actual_revenue)],
        ['Saldo realizado',shownMoney(event.actual_balance),Number(event.actual_balance)<0?'warning':'accent']
      ]));
      const rows=event.expenses || [];
      if (editing?.type==='expense') section.append(expenseEditor(event,rows.find(row=>same(row.id,editing.id))));
      const list=el('div',null,'ops-list');
      if (!rows.length) list.append(el('p','Registre custos previstos e valores pagos ou recebidos.','ops-empty'));
      for (const row of rows) {
        const line=el('article',null,'ops-row');
        const main=el('div',null,'ops-row-main');
        const heading=el('div',null,'ops-row-heading');
        heading.append(el('h3',row.description),pill(expenseKinds[row.kind] || row.kind),
          pill(expenseStatuses[row.status] || row.status,row.status==='realized'?'confirmed':''));
        main.append(heading);
        const extras=[row.category,calendarDate(row.occurred_on),nameOf(records.partners,row.partner_id)].filter(Boolean);
        if (extras.length) main.append(el('p',extras.join(' · ')));
        const actions=el('div',null,'ops-actions');
        actions.append(el('strong',shownMoney(row.amount),'ops-value'),
          button('Editar',()=>openEditor('expense',row.id)),
          button('Remover',()=>deleteLine(event,'expenses',row.id,'o lançamento')));
        line.append(main,actions);
        list.append(line);
      }
      section.append(list);
      content.append(section);
    }

    function renderProposal(event) {
      const tools=el('div',null,'ops-toolbar ops-print-tools');
      tools.append(button('Voltar ao evento',()=>{proposal=false;draw();}),
        button('Imprimir ou salvar PDF',()=>window.print(),true));
      const doc=card();
      doc.classList.add('ops-proposal');
      const head=el('header');
      head.append(el('p','Apito de Mestre','ops-proposal-brand'),el('p','Proposta comercial','ops-proposal-type'));
      const heading=el('h2',event.name);
      heading.tabIndex=-1;
      head.append(heading);
      doc.append(head,detailList([
        ['Cliente',clientName(event)],
        ['Início',event.starts_at && dateTime.format(new Date(event.starts_at))],
        ['Término',event.ends_at && dateTime.format(new Date(event.ends_at))],
        ['Local',nameOf(records.venues,event.venue_id)]
      ]));
      if (event.items?.length) {
        let subtotal=0;
        const rows=el('div',null,'ops-list');
        for (const item of event.items) {
          const line=el('div',null,'ops-row');
          const lineCents=Math.round(Number(item.quantity)*Number(item.unit_price)*100);
          subtotal+=lineCents;
          line.append(el('strong',item.name),el('span',number.format(item.quantity)+' × '+shownMoney(item.unit_price)),
            el('strong',shownMoney(lineCents/100),'ops-value'));
          rows.append(line);
        }
        const adjustment=Math.round(proposalValue(event)*100)-subtotal;
        if (adjustment) {
          const line=el('div',null,'ops-row');
          line.append(el('strong','Ajuste comercial'),el('span'),el('strong',shownMoney(adjustment/100),'ops-value'));
          rows.append(line);
        }
        doc.append(rows);
      }
      const total=el('div',null,'ops-proposal-total');
      total.append(el('span','Valor da proposta'),el('strong',shownMoney(proposalValue(event))));
      doc.append(total);
      content.append(tools,doc);
    }

    function draw() {
      content.replaceChildren();
      if (active==='events' || active==='budgets') {
        const event=records.events.find(row=>same(row.id,selected));
        if (event) renderEventDetail(event);
        else if (editing?.type==='event') renderEventEditor(null);
        else renderEventList();
      } else if (active==='venues') renderVenues();
      else if (active==='partners') renderPartners();
      else renderResource();
    }
    return start();
  }

  return {render};
})();
