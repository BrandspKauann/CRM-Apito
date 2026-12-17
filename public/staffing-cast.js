window.StaffingCast = (() => {
  const endpoint = '/api/casting';
  const pageSize = 10;
  const normalize = text => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
  const roleKey = role => normalize(role).replace(/\s+/g,' ');
  const allRoles = member => [member.role,...(member.skills ?? [])];
  const roleChoices = members => new Map(members.flatMap(allRoles).filter(roleKey).map(title=>[roleKey(title),title]));
  const compareNames = new Intl.Collator('pt-BR', {sensitivity:'base',numeric:true}).compare;
  const formatCount = new Intl.NumberFormat('pt-BR');
  const icons = {
    people:'<circle cx="12" cy="7" r="3"/><path d="M6 20v-2a6 6 0 0 1 12 0v2H6ZM5 10a2.5 2.5 0 0 1 0-5m-3 13v-2a4 4 0 0 1 3-4m14-2a2.5 2.5 0 0 0 0-5m3 13v-2a4 4 0 0 0-3-4"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 4h2m4 0h2m-8 3h2m4 0h2"/>',
    star:'<path fill="currentColor" stroke="none" d="m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z"/>',
    refresh:'<path d="M20 8a8 8 0 0 0-14-2L3 9m0-5v5h5m-4 7a8 8 0 0 0 14 2l3-3m0 5v-5h-5"/>',
    search:'<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',
    filter:'<path d="M3 4h18l-7 8v7l-4 2v-9L3 4Zm13 12 5 5m0-5-5 5"/>',
    plus:'<path d="M12 5v14M5 12h14"/>',
    link:'<path d="m10 13 4-4m-6 8-1 1a3.5 3.5 0 0 1-5-5l5-5a3.5 3.5 0 0 1 5 0m0 8a3.5 3.5 0 0 0 5 0l5-5a3.5 3.5 0 0 0-5-5l-1 1"/>',
    edit:'<path d="m13 6 5 5M4 20l4-.8L20 7a2.8 2.8 0 0 0-4-4L4.8 15.8 4 20Z"/>',
    more:'<path d="M5 12h.1m6.9 0h.1m6.9 0h.1" stroke-width="3"/>',
    phone:'<path d="M5 3h4l2 5-3 2a13 13 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2Z"/>',
    mail:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
    case:'<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V4h8v3M3 12h18m-9 0v2"/>',
    list:'<path d="M9 5h12M9 12h12M9 19h12M3 5h.1M3 12h.1M3 19h.1"/>',
    grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    left:'<path d="m15 6-6 6 6 6"/>', right:'<path d="m9 6 6 6-6 6"/>',
    sort:'<path d="m8 8 4-4 4 4m-8 8 4 4 4-4"/>',
    up:'<path d="m6 14 6-6 6 6"/>', down:'<path d="m6 10 6 6 6-6"/>'
  };
  const columns = [['name','Profissional'],['role','Função'],['phone','Telefone'],['email','E-mail'],['active','Situação']];

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    for (const [key,value] of Object.entries({class:'casting-icon',viewBox:'0 0 24 24','aria-hidden':'true',
      fill:'none',stroke:'currentColor','stroke-width':'1.7','stroke-linecap':'round','stroke-linejoin':'round'})) {
      svg.setAttribute(key,value);
    }
    svg.innerHTML = icons[name];
    return svg;
  }
  function button(text, fn, {primary = false, glyph, iconOnly = false} = {}) {
    const node = el('button', iconOnly ? null : text, primary ? 'casting-button casting-primary' : 'casting-button');
    node.type = 'button';
    if (glyph) node.prepend(icon(glyph));
    if (iconOnly) {
      node.setAttribute('aria-label',text);
      node.title=text;
    }
    node.onclick = fn;
    return node;
  }
  function field(parent, title, options) {
    const label = el('label', title, 'casting-field');
    const input = Object.assign(el('input'), options);
    label.append(input);
    parent.append(label);
    return input;
  }
  function filterSelect(parent, title, options) {
    const label = el('label', title, 'casting-field');
    const select = el('select');
    select.setAttribute('aria-label',title);
    for (const [name,value] of options) select.add(new Option(name,value));
    label.append(select);
    parent.append(label);
    return select;
  }

  async function request(apiFetch, path = '', method = 'GET', data) {
    const headers = data ? {'Content-Type':'application/json'} : undefined;
    const response = await apiFetch(endpoint + path, {
      method, headers, body:data ? JSON.stringify(data) : undefined, cache:'no-store'
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(typeof value.error === 'string' ? value.error : 'Erro ao consultar o Casting.');
    return value;
  }
  async function roster(apiFetch) {
    const data = await request(apiFetch);
    if (!Array.isArray(data.members)) throw Error('A lista da equipe não pôde ser carregada.');
    return data;
  }
  async function list(apiFetch) {
    return (await roster(apiFetch)).members.sort((a,b) => compareNames(a.name,b.name));
  }

  function memberIdentity(member) {
    const node=el('div',null,'casting-identity');
    const names=member.name.trim().split(/\s+/);
    const initials=(Array.from(names[0] || '')[0] || '')+(names.length>1?(Array.from(names.at(-1))[0] || ''):'');
    const avatar=el('span',initials.toLocaleUpperCase('pt-BR'),'casting-avatar');
    avatar.setAttribute('aria-hidden','true');
    node.append(avatar,el('strong',member.name));
    return node;
  }
  function badge(text,glyph,className) {
    const node=el('span',text,className);
    if (glyph) node.prepend(icon(glyph));
    return node;
  }
  function memberRoles(member) {
    const main=badge(member.role,'case','casting-role');
    if (!member.skills?.length) return main;
    const stack=el('div',null,'casting-roles');
    stack.append(main,el('small','Também atua em '+member.skills.join(' · '),'casting-secondary-roles'));
    return stack;
  }
  function memberStatus(member) {
    const node=badge(member.active?'Ativo':'Inativo',null,'casting-status');
    node.dataset.active=String(member.active);
    return node;
  }
  function contactLink(value, key) {
    const digits=key==='phone'?String(value ?? '').replace(/\D/g,''):'';
    if (!value) return el('span','—','casting-no-contact');
    const href=key==='phone' ? (digits && 'tel:'+(/^\s*\+/.test(value)?'+':'')+digits)
      : (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && 'mailto:'+encodeURIComponent(value));
    const node=el(href?'a':'span',value,'casting-contact');
    if (href) node.href=href;
    node.prepend(icon(key==='phone'?'phone':'mail'));
    return node;
  }

  function mount(host, {apiFetch, navigate, openContact, data, directory, onSaved}) {
    const root = el('section', null, 'casting');
    const header=el('header',null,'casting-heading');
    const intro=el('div');
    intro.append(el('h1','Casting / equipe'),el('p','Cadastre e consulte a equipe que pode ser escalada para os eventos.'));
    const actions=el('div',null,'casting-actions');
    const create=button('Novo profissional',()=>openEditor(),{primary:true,glyph:'plus'});
    const link=button('Vincular contato existente',()=>openEditor(null,true),{glyph:'link'});
    actions.append(link,create);
    header.append(intro,actions);

    const summary=el('div',null,'casting-metrics');
    const stats = [
      ['active','Profissionais ativos','people'],
      ['scheduled_this_month','Escalados no mês','calendar', 'Profissionais ativos com pelo menos uma escala confirmada neste mês.'],
      ['roles','Funções cadastradas','star','Funções principais e competências adicionais da equipe ativa.'],
      ['available_this_month','Disponíveis','refresh','Profissionais ativos sem escala confirmada neste mês.']
    ];
    const statValues = new Map(stats.map(([key,label,glyph,description])=>{
      const item=el('div',null,'casting-metric');
      const mark=el('span',null,'casting-metric-icon');
      mark.append(icon(glyph));
      const copy=el('div',null,'casting-metric-copy');
      const value=el('strong','—');
      copy.append(el('span',label),value);
      item.append(mark,copy);
      if (description) item.title=description;
      if (key==='scheduled_this_month' && navigate) {
        const link=button('Gestão de Eventos',()=>navigate('eventManagement'),{glyph:'right',iconOnly:true});
        link.classList.add('casting-metric-link');
        item.append(link);
      }
      summary.append(item);
      return [key,value];
    }));

    const filters=el('div',null,'casting-filters');
    const searchBox=el('div',null,'casting-search');
    const search=el('input');
    search.type='search';
    search.placeholder='Buscar por nome, função, telefone ou e-mail…';
    search.setAttribute('aria-label','Buscar profissional');
    searchBox.append(icon('search'),search);
    filters.append(searchBox);
    const roles=filterSelect(filters,'Função',[['Todas as funções','']]);
    const status=filterSelect(filters,'Situação',[['Ativos','active'],['Inativos','inactive'],['Todos','all']]);
    const availability=filterSelect(filters,'Disponibilidade',[
      ['Todas',''],['Disponíveis no mês','available_this_month'],['Escalados no mês','scheduled_this_month']
    ]);
    const reset=button('Limpar filtros',()=>{
      search.value=roles.value=availability.value='';
      status.value='active';
      changeFilters();
    },{glyph:'filter'});
    reset.classList.add('casting-reset');
    filters.append(reset);

    const notice=el('p','','casting-notice');
    notice.setAttribute('role','status');
    const toolbar=el('div',null,'casting-toolbar');
    const count=el('p','','casting-count');
    count.setAttribute('aria-live','polite');
    const toggle=el('div',null,'casting-toggle');
    toggle.setAttribute('role','group');
    toggle.setAttribute('aria-label','Visualização da equipe');
    const views=new Map([['list','Exibir em lista'],['grid','Exibir em grade']].map(([key,label])=>{
      const control=button(label,()=>{
        view=key;
        renderMembers();
      },{glyph:key,iconOnly:true});
      toggle.append(control);
      return [key,control];
    }));
    toolbar.append(count,toggle);
    const results=el('div',null,'casting-results');
    const menu=el('div',null,'casting-menu');
    menu.setAttribute('popover','auto');
    menu.setAttribute('role','dialog');
    menu.setAttribute('aria-label','Ações do profissional');
    root.append(header,summary,filters,notice,toolbar,results,menu);
    host.replaceChildren(root);

    let members=null, metrics={}, submitting=false, page=1;
    let view=matchMedia('(max-width: 680px)').matches?'grid':'list';
    let orderBy='name', direction=1;
    const contacts = data?.contacts ?? Array.from(directory?.contacts?.values() ?? []);
    setControls();

    function setControls() {
      create.disabled=link.disabled=!members || submitting;
      availability.disabled=!Number.isInteger(metrics.scheduled_this_month);
    }
    function setNotice(message='',tone='',target=notice) {
      target.textContent=message;
      target.dataset.tone=tone;
    }
    function changeFilters() {
      page=1;
      renderMembers();
    }
    function updateRoles() {
      const previous=roles.value;
      const options=roleChoices(members);
      roles.replaceChildren(new Option('Todas as funções',''),
        ...[...options].filter(([key])=>key).sort((a,b)=>compareNames(a[1],b[1])).map(([key,name])=>new Option(name,key)));
      roles.value=options.has(previous)?previous:'';
    }
    function showMenu(member, anchor) {
      const changeStatus = button(member.active?'Desativar profissional':'Reativar profissional',()=>{
        menu.hidePopover();
        void saveMember(member,{active:!member.active},notice,null,false,anchor);
      });
      menu.replaceChildren(changeStatus);
      if (openContact) menu.prepend(button('Abrir contato no CRM',()=>{
        menu.hidePopover();
        openContact(Number(member.contact_id));
      },{glyph:'link'}));
      menu.showPopover();
      const rect=anchor.getBoundingClientRect();
      menu.style.left=Math.max(8,rect.right-menu.offsetWidth)+'px';
      menu.style.top=(rect.bottom+5+menu.offsetHeight>window.innerHeight
        ? Math.max(8,rect.top-menu.offsetHeight-5) : rect.bottom+5)+'px';
      menu.querySelector('button').focus();
    }
    function memberActions(member) {
      const controls=el('div',null,'casting-row-actions');
      const edit=button('Editar '+member.name,()=>openEditor(member),{glyph:'edit',iconOnly:true});
      const more=button('Mais ações para '+member.name,()=>showMenu(member,more),{glyph:'more',iconOnly:true});
      edit.dataset.memberEdit=String(member.id);
      more.setAttribute('aria-haspopup','dialog');
      controls.append(edit,more);
      return controls;
    }
    function tableRows(visible) {
      const scroll=el('div',null,'casting-scroll');
      const table=el('table',null,'casting-table');
      table.setAttribute('aria-label','Lista da equipe');
      const header=table.createTHead().insertRow();
      for (const [key,label] of columns) {
        const cell=el('th');
        cell.scope='col';
        if (key===orderBy) cell.setAttribute('aria-sort',direction===1?'ascending':'descending');
        const sort=button(label,()=>{
          direction=key===orderBy?-direction:1;
          orderBy=key;
          changeFilters();
          results.querySelector('[data-sort="'+key+'"]')?.focus();
        });
        sort.dataset.sort=key;
        sort.append(icon(key!==orderBy?'sort':direction===1?'up':'down'));
        cell.append(sort);
        header.append(cell);
      }
      const heading=el('th','Ações','casting-row-actions-heading');
      heading.scope='col';
      header.append(heading);
      const body=table.createTBody();
      for (const member of visible) {
        const values=[memberIdentity(member),memberRoles(member),
          contactLink(member.phone,'phone'),contactLink(member.email,'email'),memberStatus(member),memberActions(member)];
        const row=body.insertRow();
        for (const [index,value] of values.entries()) {
          const cell=index===0?el('th'):el('td');
          if (!index) cell.scope='row';
          cell.append(value);
          row.append(cell);
        }
      }
      scroll.append(table);
      return scroll;
    }
    function cardRows(visible) {
      const grid=el('ul',null,'casting-grid');
      grid.setAttribute('aria-label','Grade da equipe');
      for (const member of visible) {
        const card=el('li',null,'casting-card');
        const details=el('div',null,'casting-card-contact');
        const controls=el('div',null,'casting-card-footer');
        details.append(contactLink(member.phone,'phone'),contactLink(member.email,'email'));
        controls.append(memberStatus(member),memberActions(member));
        card.append(memberIdentity(member),memberRoles(member),details,controls);
        grid.append(card);
      }
      return grid;
    }
    function pager(start,end,total,pages) {
      const footer=el('footer',null,'casting-pagination');
      footer.append(el('p','Exibindo '+formatCount.format(start+1)+'–'+formatCount.format(end)+' de '+formatCount.format(total)+' registros'));
      if (pages===1) return footer;
      const nav=el('nav',null,'casting-page-buttons');
      nav.setAttribute('aria-label','Paginação da equipe');
      const go=next=>{
        page=next;
        renderMembers();
        results.querySelector('[aria-current="page"]')?.focus();
      };
      const previous=button('Página anterior',()=>go(page-1),{glyph:'left',iconOnly:true});
      previous.disabled=page===1;
      nav.append(previous);
      const first=Math.max(2,Math.min(page-1,pages-4));
      const last=Math.min(pages-1,Math.max(5,page+1));
      let lastShown=0;
      for (const next of new Set([1,...Array.from({length:Math.max(0,last-first+1)},(_,i)=>first+i),pages])) {
        if (lastShown && next-lastShown>1) nav.append(el('span','…','casting-page-gap'));
        const control=button(String(next),()=>go(next));
        control.setAttribute('aria-label','Página '+next);
        if (next===page) control.setAttribute('aria-current','page');
        nav.append(control);
        lastShown=next;
      }
      const following=button('Próxima página',()=>go(page+1),{glyph:'right',iconOnly:true});
      following.disabled=page===pages;
      nav.append(following);
      footer.append(nav);
      return footer;
    }
    function renderMembers() {
      views.forEach((toggle,key)=>toggle.setAttribute('aria-pressed',String(view===key)));
      if (!members) return;
      const term=normalize(search.value);
      const digits=/^\+?[\d .()-]+$/.test(term)?term.replace(/\D/g,''):'';
      const visible=members.filter(member=>{
        if (status.value!=='all' && member.active!==(status.value==='active')) return false;
        if (roles.value && !allRoles(member).some(title=>roleKey(title)===roles.value)) return false;
        if (availability.value && !member[availability.value]) return false;
        return !term || normalize([member.name,...allRoles(member),member.email,member.phone].join(' ')).includes(term) ||
          (digits && String(member.phone ?? '').replace(/\D/g,'').includes(digits));
      }).sort((a,b)=>{
        const compare=orderBy==='active'?Number(b.active)-Number(a.active):compareNames(a[orderBy] ?? '',b[orderBy] ?? '');
        return direction*compare || compareNames(a.name,b.name) || a.id-b.id;
      });
      count.textContent=formatCount.format(visible.length)+(visible.length===1?' profissional':' profissionais');
      results.dataset.view=view;
      if (!visible.length) {
        results.replaceChildren(el('p',members.length?'Nenhum profissional encontrado para esses filtros.'
          :'Cadastre o primeiro profissional para incluí-lo nas escalas.','casting-empty'));
        return;
      }
      const pages=Math.ceil(visible.length/pageSize);
      page=Math.min(page,pages);
      const start=(page-1)*pageSize;
      const end=Math.min(start+pageSize,visible.length);
      const items=visible.slice(start,end);
      results.replaceChildren(view==='list'?tableRows(items):cardRows(items),pager(start,end,visible.length,pages));
    }

    async function fetchRoster() {
      const response=await roster(apiFetch);
      members=response.members;
      metrics=response.metrics ?? {};
      for (const [key,value] of statValues) {
        value.textContent=Number.isInteger(metrics[key])?formatCount.format(metrics[key]):'—';
      }
      updateRoles();
      setControls();
    }
    async function load() {
      setNotice('Carregando a equipe…');
      try {
        await fetchRoster();
        setNotice();
        renderMembers();
      } catch (error) {
        setNotice(error.message,'error');
        results.replaceChildren(button('Tentar novamente',load));
      }
    }
    async function saveMember(member,payload,message,dialog,contactChanged,trigger) {
      if (submitting) return;
      submitting=true;
      setControls();
      const fields=dialog?.querySelector('fieldset');
      if (fields) fields.disabled=true;
      setNotice('Salvando…','',message);
      try {
        const saved=await request(apiFetch,member?'/'+member.id:'',member?'PATCH':'POST',payload);
        dialog?.close();
        if (!member) {
          search.value=roles.value=availability.value='';
          status.value='active';
          page=1;
        }
        try {
          await fetchRoster();
          renderMembers();
          setNotice(member?'Cadastro atualizado.':'Profissional cadastrado na equipe.','success');
        } catch (error) {
          // The write succeeded even if refreshing the directory failed.
          members=[...members.filter(row=>row.id!==saved.id),{...member,...saved}];
          metrics={};
          for (const value of statValues.values()) value.textContent='—';
          availability.value='';
          updateRoles();
          renderMembers();
          setNotice('Cadastro salvo. Atualize a página para consultar os indicadores.','success');
        }
        if (contactChanged && onSaved) void Promise.resolve().then(onSaved).catch(()=>{});
      } catch (error) {
        setNotice(error.message,'error',message);
      } finally {
        if (fields) fields.disabled=false;
        submitting=false;
        setControls();
        if (!dialog?.open) {
          const focus=trigger?.isConnected ? trigger
            : results.querySelector('[data-member-edit="'+member?.id+'"]') || search;
          focus.focus({preventScroll:true});
        }
      }
    }

    function openEditor(member, linkOnly=false) {
      if (submitting || !members) return;
      const dialog=el('dialog',null,'casting-editor');
      const trigger=document.activeElement;
      const header=el('header',null,'casting-dialog-heading');
      const heading=el('h2',member?'Editar profissional':linkOnly?'Vincular contato existente':'Novo profissional');
      heading.id='casting-dialog-title';
      dialog.setAttribute('aria-labelledby',heading.id);
      const close=()=>{if (!submitting) dialog.close();};
      const dismiss=button('×',close);
      dismiss.setAttribute('aria-label','Fechar janela');
      header.append(heading,dismiss);
      const form=el('form');
      form.noValidate=true;
      const fields=el('fieldset',null,'casting-form');
      const details=el('div',null,'casting-fields');
      const name=field(details,'Nome',{name:'name',type:'text',required:true,maxLength:200,value:member?.name ?? ''});
      const phone=field(details,'Telefone (opcional)',{name:'phone',type:'tel',maxLength:40,value:member?.phone ?? ''});
      const email=field(details,'E-mail (opcional)',{name:'email',type:'email',maxLength:254,value:member?.email ?? ''});
      const choices=roleChoices(members);
      if (member) choices.set(roleKey(member.role),member.role);
      const role=filterSelect(fields,'Função principal',[
        ['Selecione a função',''],
        ...[...choices.values()].sort(compareNames).map(title=>[title,title])
      ]);
      role.name='role';
      role.required=true;
      role.value=member?.role ?? '';
      const addRole=new Option('+ Cadastrar outra função','');
      role.add(addRole);
      const custom=field(fields,'Nova função',{type:'text',maxLength:120,placeholder:'Ex.: Palestrante'});
      const adding=()=>role.selectedOptions[0]===addRole;
      function toggleCustom(){
        custom.parentElement.style.display=adding()?'':'none';
        custom.disabled=!adding();
        custom.required=adding();
        if (adding()) custom.focus();
      }
      const primaryTitle=()=>adding()?custom.value.trim().replace(/\s+/g,' '):role.value.trim();
      const skills=new Map((member?.skills ?? []).map(title=>[roleKey(title),title]));
      const extra=el('div',null,'casting-skills');
      const skillInput=field(extra,'Competências adicionais (opcional)',{
        type:'text',maxLength:120,placeholder:'Selecione ou digite outra função',autocomplete:'off'
      });
      const suggestions=el('datalist');
      suggestions.id='casting-skill-options';
      skillInput.setAttribute('list',suggestions.id);
      const skillHelp=el('small','Inclua apenas funções que a pessoa pode exercer. Elas também entram nas sugestões da produção.');
      skillHelp.id='casting-skill-help';
      skillInput.setAttribute('aria-describedby',skillHelp.id);
      const selectedSkills=el('div',null,'casting-skill-tags');
      selectedSkills.setAttribute('aria-live','polite');
      const addSkill=button('Adicionar',()=>{appendSkill();skillInput.focus();},{glyph:'plus'});
      extra.append(addSkill,suggestions,skillHelp,selectedSkills);
      fields.append(extra);
      function renderSkills() {
        const primary=roleKey(primaryTitle());
        suggestions.replaceChildren(...[...choices].filter(([key])=>key!==primary&&!skills.has(key))
          .map(([,title])=>title).sort(compareNames).map(title=>new Option(title,title)));
        selectedSkills.replaceChildren();
        for (const [key,title] of skills) {
          if (key===primary) continue;
          const remove=button(title+' ×',()=>{skills.delete(key);renderSkills();skillInput.focus();});
          remove.setAttribute('aria-label','Remover competência '+title);
          selectedSkills.append(remove);
        }
      }
      function appendSkill() {
        const title=skillInput.value.trim().replace(/\s+/g,' ');
        const key=roleKey(title);
        if (key && key!==roleKey(primaryTitle()) && !skills.has(key)) skills.set(key,choices.get(key)||title);
        skillInput.value='';
        renderSkills();
      }
      skillInput.onkeydown=event=>{
        if (event.key==='Enter' && !event.isComposing) {
          event.preventDefault();
          appendSkill();
        }
      };
      role.onchange=()=>{toggleCustom();renderSkills();};
      custom.oninput=renderSkills;
      toggleCustom();
      renderSkills();
      let linked, active, linkSearch;

      const save=el('button',member?'Salvar alterações':linkOnly?'Vincular profissional':'Cadastrar profissional','casting-button casting-primary');
      save.type='submit';
      save.disabled=linkOnly;
      if (member) {
        const label=el('label',null,'casting-active');
        active=Object.assign(el('input'),{type:'checkbox',checked:member.active});
        label.append(active,' Ativo para novas escalas');
        fields.prepend(details);
        fields.append(label);
      } else {
        const picker=el(linkOnly?'section':'details',null,'casting-link');
        if (!linkOnly) picker.append(el('summary','Vincular contato existente'));
        linkSearch=field(picker,'Buscar na base de contatos',{type:'search',placeholder:'Nome, telefone ou e-mail'});
        const selection=el('p','','casting-link-selection');
        selection.setAttribute('role','status');
        const options=el('div',null,'casting-link-options');
        const unavailable=new Set(members.map(row=>String(row.contact_id)));
        let draft;
        const personal=[[name,'name'],[phone,'phone'],[email,'email']];
        function setContact(contact) {
          if (contact && !linked) draft=Object.fromEntries(personal.map(([input,key])=>[key,input.value]));
          linked=contact;
          for (const [input,key] of personal) {
            input.readOnly=Boolean(contact);
            input.value=(contact || draft)?.[key] ?? '';
          }
          selection.textContent=contact?contact.name+' selecionado.':'';
          linkSearch.value='';
          linkSearch.disabled=Boolean(contact);
          save.disabled=linkOnly && !contact;
          options.replaceChildren();
          if (contact) {
            options.append(button('Trocar contato',()=>{setContact(null);linkSearch.focus();}));
            role.focus();
          }
        }
        linkSearch.addEventListener('input',()=>{
          const term=normalize(linkSearch.value);
          options.replaceChildren();
          if (term.length<2) {
            selection.textContent=term?'Digite pelo menos dois caracteres.':'';
            return;
          }
          let found=0;
          for (const person of contacts) {
            if (unavailable.has(String(person.id)) ||
                !normalize([person.name,person.email,person.phone].join(' ')).includes(term)) continue;
            options.append(button([person.name,person.email || person.phone].filter(Boolean).join(' · '),()=>setContact(person)));
            if (++found===8) break;
          }
          selection.textContent=found?'Selecione um contato para vincular.':'Nenhum contato disponível para essa busca.';
        });
        picker.append(selection,options);
        if (linkOnly) fields.prepend(picker);
        else fields.prepend(picker,details);
      }

      const message=el('p',null,'casting-notice');
      message.setAttribute('role','status');
      const buttons=el('div',null,'casting-actions');
      buttons.append(button('Cancelar',close),save);
      fields.append(message,buttons);
      form.append(fields);
      dialog.append(header,form);
      dialog.addEventListener('cancel',event=>{if (submitting) event.preventDefault();});
      dialog.addEventListener('close',()=>dialog.remove(),{once:true});
      root.append(dialog);
      dialog.showModal();
      (linkOnly?linkSearch:name).focus();
      form.addEventListener('submit',event=>{
        event.preventDefault();
        if (submitting || (linkOnly && !linked)) return;
        const selected=primaryTitle();
        const roleName=choices.get(roleKey(selected))||selected;
        if (!roleName || (!linked && !name.value.trim())) {
          (!linked && !name.value.trim()?name:adding()?custom:role).focus();
          setNotice('Informe o nome e a função.','error',message);
          return;
        }
        const personal={name:name.value.trim(),phone:phone.value.trim(),email:email.value.trim()};
        const changed=member
          ? Object.fromEntries(Object.entries(personal).filter(([key,value])=>value!==(member[key] ?? '').trim()))
          : personal;
        if (!linked && Object.hasOwn(changed,'email') && !email.reportValidity()) return;
        const payload=linked?{contact_id:Number(linked.id)}:{...changed};
        if (!member || roleName!==member.role) payload.role=roleName;
        if (skillInput.value.trim()) appendSkill();
        const additional=[...skills.values()].filter(title=>roleKey(title)!==roleKey(roleName));
        if (JSON.stringify(additional)!==JSON.stringify(member?.skills ?? [])) payload.skills=additional;
        if (member && active.checked!==member.active) payload.active=active.checked;
        if (!Object.keys(payload).length) return close();
        void saveMember(member,payload,message,dialog,!linked && Object.keys(changed).length>0,trigger);
      });
    }

    search.oninput=changeFilters;
    roles.onchange=status.onchange=availability.onchange=changeFilters;
    return load();
  }

  return {mount,list};
})();
