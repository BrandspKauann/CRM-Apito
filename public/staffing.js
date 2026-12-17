const EventStaffing = (() => {
  const endpoint = '/api/staffing';
  const columns = [
    ['draft','Convidar','Pessoas que ainda não foram convidadas.','send'],
    ['waiting','Aguardando resposta','Convites aguardando confirmação.','hourglass'],
    ['confirmed','Confirmados','Pessoas que confirmaram presença na escala.','check'],
    ['declined','Recusados / conflito','Pessoas que recusaram ou têm conflito de horário.','cancel']
  ];
  const glyphs = {
    calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
    whatsapp:'<path d="M20 11.5a8 8 0 0 1-11.5 7.2L4 20l1.3-4.4A8 8 0 1 1 20 11.5Z"/><path d="M9 8c0 3 2 5 5 6l1-1-2-1-1 1a6 6 0 0 1-2-2l1-1-1-2H9Z"/>',
    plus:'<path d="M12 5v14M5 12h14"/>',
    send:'<path d="m3 10 18-7-7 18-4-7-7-4Zm7 4L21 3"/>',
    hourglass:'<path d="M6 3h12M6 21h12m-2-18v3c0 2-1 3-4 6 3 3 4 4 4 6v3m-8 0v-3c0-2 1-3 4-6-3-3-4-4-4-6V3"/>',
    check:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    cancel:'<path d="m6 6 12 12M18 6 6 18"/>',
    phone:'<path d="M5 3h4l2 5-3 2a13 13 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2Z"/>',
    mail:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
    external:'<path d="M13 4h7v7m0-7-9 9m-1-8H5v14h14v-5"/>',
    warn:'<path d="m12 3 10 17H2L12 3Zm0 6v5m0 3h.01"/>',
    car:'<path d="m5 10 2-5h10l2 5m-15 1 1-1h14l1 1v7H4v-7Zm2 7v2m12-2v2M7 14h1m8 0h1"/>',
    music:'<path d="M9 18V6l11-3v12M9 9l11-3"/><ellipse cx="6" cy="18" rx="3" ry="2.4"/><ellipse cx="17" cy="15" rx="3" ry="2.4"/>',
    dance:'<circle cx="12" cy="4" r="2"/><path d="m4 6 5 3 3-1 3 1 5-3m-8 2v6m0 0-4 7m4-7 5 6"/>',
    people:'<circle cx="12" cy="7" r="3"/><path d="M6 20v-2a6 6 0 0 1 12 0v2H6ZM5 10a2.5 2.5 0 0 1 0-5m-3 13v-2a4 4 0 0 1 3-4m14-2a2.5 2.5 0 0 0 0-5m3 13v-2a4 4 0 0 0-3-4"/>',
    edit:'<path d="m13 6 5 5M4 20l4-.8L20 7a2.8 2.8 0 0 0-4-4L4.8 15.8 4 20Z"/>',
    more:'<path d="M5 12h.1m6.9 0h.1m6.9 0h.1" stroke-width="3"/>'
  };
  const formatDate = new Intl.DateTimeFormat('pt-BR', {dateStyle:'short',timeStyle:'short'});
  const displayDate = value => formatDate.format(new Date(value));
  const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
  const upcoming = event => Date.parse(event.starts_at)>Date.now();
  const confirmedCount = role => role.assignments.filter(assignment=>assignment.status==='confirmed').length;
  const phoneDigits = value => String(value ?? '').replace(/\D/g,'');
  function roleGlyph(name) {
    const role=normalize(name);
    if (role.includes('motorist')) return 'car';
    if (role.includes('passist') || role.includes('danc')) return 'dance';
    if (/music|percussion|instrument|cantor/.test(role)) return 'music';
    return 'people';
  }
  function groupUrl(value) {
    try {
      const url=new URL(value);
      if (url.origin==='https://chat.whatsapp.com' && !url.username && !url.password &&
          /^\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) return url.href;
    } catch { /* An event can have no group. */ }
    return '';
  }
  function laneOf(assignment) {
    if (assignment.status==='confirmed') return 'confirmed';
    if (assignment.status==='declined' || assignment.conflict) return 'declined';
    return assignment.invite_state==='pending' ? 'waiting' : 'draft';
  }

  function element(tag,text,className) {
    const node=document.createElement(tag);
    if (text!=null) node.textContent=text;
    if (className) node.className=className;
    return node;
  }
  function icon(name) {
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    for (const [key,value] of Object.entries({class:'staff-icon',viewBox:'0 0 24 24','aria-hidden':'true',
      fill:'none',stroke:'currentColor','stroke-width':'1.7','stroke-linecap':'round','stroke-linejoin':'round'})) {
      svg.setAttribute(key,value);
    }
    svg.innerHTML=glyphs[name];
    return svg;
  }
  function action(text, fn, {primary=false,glyph,iconOnly=false}={}) {
    const button=element('button',iconOnly?null:text,primary?'staff-primary':'staff-action');
    button.type='button';
    if (glyph) button.prepend(icon(glyph));
    if (iconOnly) button.setAttribute('aria-label',text);
    button.onclick=fn;
    return button;
  }
  function field(parent,title,type,required=false) {
    const label=element('label',title);
    const input=element('input');
    input.type=type;
    input.required=required;
    label.append(input);
    parent.append(label);
    return input;
  }
  function selectField(parent,title,options,value='') {
    const label=element('label',title);
    const select=element('select');
    select.setAttribute('aria-label',title);
    for (const [id,name] of options) select.add(new Option(name,String(id)));
    select.value=String(value);
    label.append(select);
    parent.append(label);
    return select;
  }
  function submit(text) {
    const button=element('button',text,'staff-primary');
    button.type='submit';
    return button;
  }
  function external(text,href,glyph) {
    const link=element('a',text,'staff-link');
    link.href=href;
    link.target='_blank';
    link.rel='noopener noreferrer';
    link.prepend(icon(glyph));
    link.append(icon('external'));
    return link;
  }
  function contactLine(value,key) {
    if (!value) return null;
    const digits=phoneDigits(value);
    const phone=key==='phone';
    const href=phone ? (digits && 'tel:'+(/^\s*\+/.test(value)?'+':'')+digits)
      : (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && 'mailto:'+encodeURIComponent(value));
    const link=element(href?'a':'span',value);
    if (href) link.href=href;
    link.prepend(icon(key));
    return link;
  }

  async function mount(root,data,directory,apiFetch,eventId) {
    const section=element('section',null,'staffing');
    const notice=element('p',null,'staff-notice');
    notice.setAttribute('role','status');
    const view=element('div',null,'staff-view');
    section.append(notice,view);
    root.replaceChildren(section);

    let events=[],selectedId=Number(eventId),roleFilter='',statusFilter='',busy=false;
    let casting=null;
    const contacts=data?.contacts ?? Array.from(directory?.contacts?.values() ?? []);
    const contactsById=directory?.contacts ?? new Map(contacts.map(row=>[Number(row.id),row]));
    const preparedInvites=new Map();

    async function request(path='',method,payload) {
      const response=await apiFetch(endpoint+path,method?{
        method,headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
      }:undefined);
      const value=await response.json().catch(()=>({}));
      if (!response.ok) throw Error(value.error || 'A operação não pôde ser concluída.');
      return value;
    }
    async function load() {
      const result=await request();
      if (!Array.isArray(result.events)) throw Error('Resposta de escala inválida.');
      events=result.events;
      if (!events.some(event=>event.id===selectedId)) selectedId=events[0]?.id;
      render();
    }
    async function start() {
      view.replaceChildren();
      notice.textContent='Carregando escalas…';
      try {
        await load();
        notice.textContent='';
      } catch (error) { retry(error.message); }
    }
    async function loadCasting() {
      try { casting=await window.StaffingCast.list(apiFetch); }
      catch { casting=null; }
    }
    function retry(message) {
      notice.textContent=message;
      view.replaceChildren(action('Carregar escalas novamente',start));
    }
    async function change(path,method,payload,success,{afterWrite,modal}={}) {
      if (busy) return;
      busy=true;
      view.inert=true;
      const status=modal?.status ?? notice;
      const fields=modal?.panel.querySelector('fieldset');
      if (fields) fields.disabled=true;
      status.textContent='Salvando…';
      try {
        const row=await request(path,method,payload);
        afterWrite?.(row);
        modal?.dialog.close();
        try { await load(); notice.textContent=success; }
        catch { retry(success+' Recarregue para ver a escala atualizada.'); }
      } catch (error) {
        status.textContent=error.message;
      } finally {
        busy=false;
        view.inert=false;
        if (fields) fields.disabled=false;
      }
    }

    function render() {
      const event=events.find(item=>item.id===selectedId);
      const toolbar=element('div',null,'staff-toolbar');
      if (event) {
        const picker=element('div',null,'staff-event-picker');
        const select=selectField(picker,'Evento',events.map(item=>[item.id,item.name+' – '+displayDate(item.starts_at)]),selectedId);
        picker.firstElementChild.append(icon('calendar'));
        select.onchange=()=>{
          selectedId=Number(select.value);
          roleFilter=statusFilter='';
          notice.textContent='';
          render();
          view.querySelector('.staff-event-picker select')?.focus();
        };
        toolbar.append(picker);
      }
      toolbar.append(action('Novo evento',openEventForm,{primary:true}));
      view.replaceChildren(toolbar);
      if (event) renderEvent(event);
      else view.append(element('p','Crie um evento para organizar funções, vagas e convites.','staff-empty'));
    }

    function dialogFor(title) {
      const dialog=element('dialog',null,'staff-dialog');
      const panel=element('section',null,'staff-card');
      const header=element('header',null,'staff-dialog-heading');
      const label=element('h2',title);
      label.id='staff-dialog-title';
      dialog.setAttribute('aria-labelledby',label.id);
      const close=()=>{if (!busy) dialog.close();};
      const dismiss=action('×',close);
      dismiss.setAttribute('aria-label','Fechar janela');
      header.append(label,dismiss);
      const status=element('p',null,'staff-dialog-status');
      status.setAttribute('role','status');
      panel.append(header);
      dialog.append(panel);
      dialog.addEventListener('cancel',event=>{if (busy) event.preventDefault();});
      dialog.addEventListener('close',()=>dialog.remove(),{once:true});
      return {dialog,panel,status,close};
    }
    function showDialog(modal,focus) {
      section.append(modal.dialog);
      modal.dialog.showModal();
      focus?.focus();
    }
    function dialogForm(modal,saveLabel) {
      const form=element('form',null,'staff-form');
      const fields=element('fieldset',null,'staff-form-fields');
      const body=element('div',null,'staff-form-body');
      const actions=element('div',null,'staff-actions staff-dialog-actions');
      const save=submit(saveLabel);
      actions.append(action('Cancelar',modal.close),save);
      fields.append(body,modal.status,actions);
      form.append(fields);
      modal.panel.append(form);
      return {form,body,save};
    }

    function openEventForm() {
      const modal=dialogFor('Novo evento');
      const {form,body}=dialogForm(modal,'Criar evento');
      const name=field(body,'Nome do evento','text',true);
      name.maxLength=160;
      const start=field(body,'Início','datetime-local',true);
      const end=field(body,'Término','datetime-local',true);
      const where=field(body,'Local','text');
      where.maxLength=250;
      const url=field(body,'Link do grupo do WhatsApp (opcional)','url');
      url.placeholder='https://chat.whatsapp.com/…';
      url.maxLength=600;
      form.onsubmit=event=>{
        event.preventDefault();
        if (!name.value.trim()) { name.focus(); modal.status.textContent='Informe o nome do evento.'; return; }
        if (!(new Date(end.value)>new Date(start.value))) {
          end.focus(); modal.status.textContent='Informe um término posterior ao início.'; return;
        }
        void change('/events','POST',{name:name.value.trim(),starts_at:new Date(start.value).toISOString(),
          ends_at:new Date(end.value).toISOString(),location:where.value.trim(),group_url:url.value.trim()},
          'Evento criado.',{modal,afterWrite:row=>{selectedId=row.id;roleFilter=statusFilter='';}});
      };
      showDialog(modal,name);
    }

    function openGroupForm(event) {
      const modal=dialogFor('Vincular grupo de WhatsApp');
      const {form,body}=dialogForm(modal,'Salvar link');
      const url=field(body,'Link de convite do grupo','url',true);
      url.maxLength=600;
      url.placeholder='https://chat.whatsapp.com/…';
      url.value=event.group_url || '';
      form.onsubmit=submitEvent=>{
        submitEvent.preventDefault();
        if (!groupUrl(url.value.trim())) {
          modal.status.textContent='Informe um link de convite do WhatsApp.';
          return;
        }
        void change('/events/'+event.id+'/group','PATCH',{group_url:url.value.trim()},'Link do grupo atualizado.',{modal});
      };
      showDialog(modal,url);
    }

    function openRoleForm(event) {
      const modal=dialogFor('Adicionar função e vagas');
      const {form,body}=dialogForm(modal,'Adicionar função');
      const role=field(body,'Função','text',true);
      const capacity=field(body,'Vagas','number',true);
      role.maxLength=120;
      capacity.min='1';capacity.max='999';capacity.step='1';capacity.value='1';
      form.onsubmit=submitEvent=>{
        submitEvent.preventDefault();
        void change('/events/'+event.id+'/roles','POST',{name:role.value.trim(),capacity:Number(capacity.value)},
          'Função adicionada.',{modal,afterWrite:()=>{roleFilter=statusFilter='';}});
      };
      showDialog(modal,role);
    }

    function renderEvent(event) {
      const total=event.roles.reduce((count,role)=>count+role.capacity,0);
      const confirmed=event.roles.reduce((count,role)=>count+confirmedCount(role),0);
      const hero=element('header',null,'staff-header');
      const identity=element('div',null,'staff-header-identity');
      const calendar=element('span',null,'staff-header-calendar');
      calendar.append(icon('calendar'));
      const copy=element('div');
      copy.append(element('h2',event.name),element('p',displayDate(event.starts_at)+' até '+displayDate(event.ends_at)));
      if (event.location) copy.append(element('p',event.location));
      identity.append(calendar,copy);
      const group=element('div',null,'staff-group');
      const groupBadge=element('span',null,'staff-group-icon');
      groupBadge.append(icon('whatsapp'));
      const groupCopy=element('div',null,'staff-group-copy');
      groupCopy.append(element('strong','Grupo de WhatsApp'));
      const href=groupUrl(event.group_url);
      if (href) {
        const open=external('Grupo vinculado',href,'check');
        open.classList.add('staff-group-status');
        const edit=action('Editar link do grupo',()=>openGroupForm(event),{glyph:'edit',iconOnly:true});
        edit.classList.add('staff-group-setup');
        groupCopy.append(open,edit);
      } else {
        const link=action('Vincular grupo',()=>openGroupForm(event));
        link.classList.add('staff-group-setup');
        groupCopy.append(link);
      }
      group.append(groupBadge,groupCopy);
      const count=element('div',null,'staff-count');
      count.append(element('strong',confirmed+' / '+total),element('span','vagas confirmadas'));
      hero.append(identity,group,count);

      const tools=element('div',null,'staff-board-tools');
      tools.append(action('Adicionar função e vagas',()=>openRoleForm(event),{glyph:'plus'}));
      const roles=selectField(tools,'Filtrar por função',[['','Todas as funções'],...event.roles.map(role=>[role.id,role.name])],roleFilter);
      const statuses=selectField(tools,'Filtrar por status',[['','Todos os status'],...columns.map(([lane,title])=>[lane,title])],statusFilter);
      const slots=element('section',null,'staff-slots');
      slots.setAttribute('aria-label','Vagas por função');
      const heading=element('h3','Vagas por função');
      const roleCounts=element('div',null,'staff-slot-list');
      if (!event.roles.length) roleCounts.append(element('p','Nenhuma função cadastrada.','staff-help'));
      for (const role of event.roles) {
        const chip=action(role.name,()=>{
          roleFilter=roleFilter===String(role.id)?'':String(role.id);
          roles.value=roleFilter;
          updateBoard();
        });
        chip.classList.add('staff-slot');
        const label=element('span',role.name,'staff-slot-role');
        label.prepend(icon(roleGlyph(role.name)));
        chip.replaceChildren(label,element('strong',confirmedCount(role)+'/'+role.capacity));
        chip.dataset.role=String(role.id);
        chip.setAttribute('aria-label',role.name+', '+confirmedCount(role)+' de '+role.capacity+' vagas');
        roleCounts.append(chip);
      }
      const totals=element('p',null,'staff-slot-total');
      totals.append('Total: ',element('strong',confirmed+' / '+total),' confirmadas');
      slots.append(heading,roleCounts,totals);

      const board=element('div',null,'staff-grid');
      board.setAttribute('aria-label','Quadro da escala');
      function updateBoard() {
        for (const chip of roleCounts.querySelectorAll('button')) {
          chip.setAttribute('aria-pressed',String(chip.dataset.role===roleFilter));
        }
        renderBoard(board,event);
      }
      roles.onchange=()=>{roleFilter=roles.value;updateBoard();};
      statuses.onchange=()=>{statusFilter=statuses.value;updateBoard();};
      view.append(hero,tools,slots,board);
      updateBoard();
    }

    function renderBoard(board,event) {
      board.replaceChildren();
      const byLane=new Map(columns.map(([key])=>[key,[]]));
      for (const role of event.roles) {
        if (roleFilter && roleFilter!==String(role.id)) continue;
        for (const assignment of role.assignments) byLane.get(laneOf(assignment)).push({assignment,role});
      }
      for (const [key,title,description,glyph] of columns) {
        if (statusFilter && key!==statusFilter) continue;
        const entries=byLane.get(key);
        const lane=element('section',null,'staff-lane');
        lane.dataset.lane=key;
        lane.setAttribute('aria-label',title);
        const header=element('header',null,'staff-lane-head');
        const mark=element('span',null,'staff-lane-icon');
        mark.append(icon(glyph));
        const copy=element('div');
        copy.append(element('h3',title),element('p',description));
        header.append(mark,copy,element('span',entries.length,'staff-lane-count'));
        const stack=element('div',null,'staff-stack');
        for (const {assignment,role} of entries) stack.append(personCard(event,role,assignment,key));
        if (!entries.length) stack.append(element('p','Nenhuma pessoa nesta etapa.','staff-lane-empty'));
        if (key==='draft' && event.roles.length) {
          const add=action('Adicionar pessoa',()=>void openPersonForm(event),{glyph:'plus'});
          add.classList.add('staff-add-person');
          stack.append(add);
        }
        lane.append(header,stack);
        board.append(lane);
      }
    }

    function personCard(event,role,assignment,lane) {
      const card=element('article',null,'staff-person');
      const person=contactsById.get(Number(assignment.contact_id));
      const name=assignment.contact_name || person?.name || 'Contato';
      const phone=assignment.contact_phone ?? person?.phone;
      const email=assignment.contact_email ?? person?.email;
      const names=name.trim().split(/\s+/);
      const initials=[names[0]?.[0],names.length>1?names.at(-1)?.[0]:''].join('').toLocaleUpperCase('pt-BR');
      const avatar=element('span',initials,'staff-avatar');
      avatar.setAttribute('aria-hidden','true');
      const header=element('div',null,'staff-person-head');
      const identity=element('div',null,'staff-person-copy');
      const title=element('div',null,'staff-person-title');
      const chip=element('span',role.name,'staff-chip');
      chip.prepend(icon(roleGlyph(role.name)));
      title.append(element('strong',name),chip);
      identity.append(title,element('p','Função: '+role.name));
      for (const line of [contactLine(phone,'phone'),contactLine(email,'mail')].filter(Boolean)) identity.append(line);
      header.append(avatar,identity);
      card.append(header);

      if (assignment.conflict && lane==='declined') {
        const warning=element('div',null,'staff-conflict');
        const text=element('div');
        text.append(element('strong','Conflito de horário'),element('p','Há outra escala confirmada no mesmo horário.'));
        warning.append(icon('warn'),text);
        card.append(warning);
      }
      const footer=element('footer',null,'staff-person-foot');
      const status=element('span',null,'staff-person-status');
      const stamp=assignment.responded_at;
      if (assignment.status==='confirmed') status.append(icon('check'),stamp?'Confirmado em '+displayDate(stamp):'Confirmado');
      else if (assignment.status==='declined') status.append(icon('cancel'),stamp?'Recusado em '+displayDate(stamp):'Recusado');
      else if (assignment.direct_invite) status.textContent=assignment.shared_at?'Convite enviado em '+displayDate(assignment.shared_at):'Ver envio na Produção';
      else if (assignment.link_expired) status.textContent='Link expirado';
      else if (assignment.shared_at) status.append(icon('check'),'Link enviado em '+displayDate(assignment.shared_at));
      else if (assignment.has_link) status.textContent=assignment.link_prepared_at?'Link preparado':'Link gerado anteriormente';
      else status.textContent='Link não enviado';
      footer.append(status);
      const invite=lane==='draft' && upcoming(event);
      const control=action(invite?'Enviar link':'Opções para '+name,
        ()=>openAssignment(event,role,assignment,{name,phone,email}),{glyph:invite?'send':'more',iconOnly:!invite});
      if(!assignment.direct_invite)footer.append(control);
      card.append(footer);
      const group=groupUrl(event.group_url);
      if (assignment.status==='confirmed' && group) card.append(external('Abrir grupo de WhatsApp',group,'whatsapp'));
      return card;
    }

    async function openPersonForm(event) {
      const modal=dialogFor('Adicionar pessoa à escala');
      const {form,body,save}=dialogForm(modal,'Adicionar à escala');
      const rolePicker=selectField(body,'Função',event.roles.map(role=>[role.id,role.name]),roleFilter || event.roles[0]?.id);
      const search=field(body,'Buscar no Casting','search');
      search.placeholder='Nome, função, telefone ou e-mail';
      const other=element('label',null,'staff-other-contact');
      const allowOther=element('input');
      allowOther.type='checkbox';
      other.append(allowOther,' Buscar outros contatos do CRM');
      const matches=element('div',null,'staff-choices');
      const selection=element('p',null,'staff-help');
      selection.setAttribute('role','status');
      body.append(other,selection,matches);
      let chosen;
      function fill() {
        const role=event.roles.find(item=>item.id===Number(rolePicker.value));
        const present=new Set(role?.assignments.map(item=>Number(item.contact_id)));
        const castingContacts=new Set(casting?.map(person=>Number(person.contact_id)));
        const term=normalize(search.value);
        const pool=allowOther.checked?contacts.filter(person=>!castingContacts.has(Number(person.id))) :
          (casting ?? []).filter(person=>person.active).sort((a,b)=>
            Number(normalize(b.role)===normalize(role?.name))-Number(normalize(a.role)===normalize(role?.name)));
        const candidates=pool.filter(person=>!present.has(Number(person.contact_id ?? person.id)) &&
          normalize([person.name,person.role,person.email,person.phone].join(' ')).includes(term)).slice(0,8);
        matches.replaceChildren();
        if (allowOther.checked && term.length<2) {
          selection.textContent='Digite pelo menos dois caracteres para buscar na base do CRM.';
          return;
        }
        selection.textContent=candidates.length?'Selecione uma pessoa para adicionar.'
          : casting===null && !allowOther.checked?'Consultando o Casting…':'Nenhuma pessoa encontrada para esta busca.';
        for (const person of candidates) {
          const pick=action([person.name,person.role || person.email || person.phone].filter(Boolean).join(' · '),()=>{
            chosen=Number(person.contact_id ?? person.id);
            for (const node of matches.children) node.setAttribute('aria-pressed',String(node===pick));
            selection.textContent=person.name+' selecionado.';
            save.disabled=false;
          });
          pick.setAttribute('aria-pressed','false');
          matches.append(pick);
        }
      }
      const reset=()=>{chosen=null;save.disabled=true;fill();};
      rolePicker.onchange=allowOther.onchange=search.oninput=reset;
      form.onsubmit=submitEvent=>{
        submitEvent.preventDefault();
        if (!chosen) return;
        void change('/roles/'+rolePicker.value+'/assignments','POST',{contact_id:chosen},
          'Pessoa adicionada à escala.',{modal,afterWrite:()=>{roleFilter=rolePicker.value;statusFilter='';}});
      };
      reset();
      showDialog(modal,search);
      if (!casting) {
        await loadCasting();
        if (modal.dialog.open && !chosen) {
          reset();
          if (!casting && !allowOther.checked) selection.textContent='Não foi possível consultar o Casting. Você pode buscar outros contatos do CRM.';
        }
      }
    }

    function openAssignment(event,role,assignment,person) {
      const canPrepare=assignment.status==='invited' && !assignment.conflict && !assignment.link_expired && upcoming(event);
      const modal=dialogFor(canPrepare?'Convite para a escala':'Opções da escala');
      const about=element('p',person.name+' · '+role.name,'staff-invite-person');
      const formFields=element('fieldset',null,'staff-form-fields');
      const invitation=element('div',null,'staff-invite');
      const controls=element('div',null,'staff-actions');
      const responsiveActions=element('div',null,'staff-actions staff-dialog-actions');
      const cached=preparedInvites.get(assignment.id);
      let linkPreparedAt=assignment.link_prepared_at;
      let token=cached?.preparedAt===linkPreparedAt ? cached?.token : null;
      let sharedAt=assignment.shared_at;
      let hasLink=Boolean(token || assignment.has_link);
      const baseMessage=[
        'Olá, '+person.name+'! Você tem disponibilidade para trabalhar no evento '+event.name+'?',
        'Função: '+role.name,'Período: '+displayDate(event.starts_at)+' até '+displayDate(event.ends_at),
        event.location && 'Local: '+event.location
      ].filter(Boolean).join('\n');
      function updateMessage() {
        const url=new URL('/convite.html',location.origin);
        if (token) url.hash=encodeURIComponent(token);
        message.value=baseMessage+(token?'\nConfirme ou recuse sua participação: '+url.href:
          '\nPor favor, responda confirmando ou recusando o convite.');
        const digits=phoneDigits(person.phone).replace(/^00/,'');
        const number=(digits.length===10 || digits.length===11)?'55'+digits:digits;
        whatsapp.hidden=!token || !/^[1-9]\d{9,14}$/.test(number);
        if (!whatsapp.hidden) whatsapp.href='https://wa.me/'+number+'?text='+encodeURIComponent(message.value);
        mark.disabled=!hasLink || Boolean(sharedAt);
      }
      const message=element('textarea');
      message.readOnly=true;
      message.rows=5;
      const messageLabel=element('label','Mensagem do convite');
      messageLabel.append(message);
      const whatsapp=external('Abrir no WhatsApp','#','whatsapp');
      whatsapp.classList.add('staff-share');
      const copy=action('Copiar mensagem',async ()=>{
        try {
          await navigator.clipboard.writeText(message.value);
          modal.status.textContent='Mensagem copiada.';
        } catch {
          message.focus();
          message.select();
          modal.status.textContent='Selecione e copie a mensagem.';
        }
      });
      const generate=action(hasLink?'Gerar novo link':'Gerar link do convite',async ()=>{
        if (busy) return;
        busy=true;
        formFields.disabled=true;
        modal.status.textContent='Gerando link…';
        try {
          const response=await request('/assignments/'+assignment.id+'/link','POST',{});
          if (typeof response.token!=='string' || !response.token) throw Error('Não foi possível obter o link.');
          token=response.token;
          linkPreparedAt=response.link_prepared_at;
          sharedAt=response.shared_at;
          preparedInvites.set(assignment.id,{token,preparedAt:linkPreparedAt});
          hasLink=true;
          generate.textContent='Gerar novo link';
          updateMessage();
          modal.status.textContent='Link pronto. Compartilhe a mensagem e registre o envio depois.';
          try { await load(); } catch { /* Keep the prepared link accessible in the open dialog. */ }
        } catch (error) { modal.status.textContent=error.message; }
        finally { busy=false;formFields.disabled=false; }
      });
      const mark=action('Marcar como enviado',()=>{
        const payload={link_prepared_at:linkPreparedAt ?? null};
        void change('/assignments/'+assignment.id+'/shared','POST',payload,'Envio registrado.',{
          modal,afterWrite:()=>preparedInvites.delete(assignment.id)
        });
      },{primary:true});
      const respond=(label,status)=>action(label,()=>{
        void change('/assignments/'+assignment.id,'PATCH',{status},'Resposta registrada.',{
          modal,afterWrite:()=>preparedInvites.delete(assignment.id)
        });
      });
      if (canPrepare) {
        const hint=element('p','O WhatsApp abre com a mensagem preenchida. Registre o envio depois de compartilhar.','staff-help');
        invitation.append(hint,generate,messageLabel);
        if (hasLink) invitation.append(element('p','Gerar outro link substitui o link anterior.','staff-help'));
        controls.append(copy,whatsapp,mark);
        updateMessage();
      } else if (assignment.conflict && assignment.status==='invited') {
        invitation.append(element('p','Há outra escala confirmada no mesmo horário.','staff-help'));
      } else if (assignment.status==='invited') {
        invitation.append(element('p','O prazo do convite com link terminou.','staff-help'),messageLabel);
        message.value=baseMessage+'\nPor favor, responda confirmando ou recusando o convite.';
        controls.append(copy);
      }
      if (assignment.status==='invited') {
        const confirm=respond('Confirmar presença','confirmed');
        confirm.disabled=assignment.conflict || confirmedCount(role)>=role.capacity;
        responsiveActions.append(confirm,respond('Registrar recusa','declined'));
      } else {
        if (assignment.status==='confirmed' && groupUrl(event.group_url)) {
          controls.append(external('Abrir grupo de WhatsApp',groupUrl(event.group_url),'whatsapp'));
        }
        responsiveActions.append(respond('Reabrir convite','invited'));
      }
      responsiveActions.append(action('Fechar',modal.close));
      formFields.append(invitation,controls,modal.status,responsiveActions);
      modal.panel.append(about,formFields);
      showDialog(modal);
    }

    await start();
  }
  return {mount};
})();
