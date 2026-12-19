// The mobile shell uses the existing CRM navigation, forms and action handlers.
window.CrmMobile = (() => {
  const el = selector => document.querySelector(selector);
  const mobile = matchMedia('(max-width: 760px)');
  const dock = el('.m-dock'), frame = el('.frame'), menu = el('#crm-sidebar');
  const filter = el('#m-filter'), toggle = el('#menu-toggle'), main = el('.workspace-main');
  const lens = el('.m-search-toggle'), input = el('#crm-search');
  const paths = {
    dashboard:'M3 11 12 3l9 8v10h-6v-7H9v7H3Z',
    deals:'M3 5h18v14H3zM9 5v14m6-14v14M5.5 9h1M11.5 9h1M17.5 9h1',
    whatsapp:'M4 17a9.6 9.6 0 1 1 3 3L2 22Z M8 8c.2 4 4 8 8 8l1-2-3-1-1 1-3-3 1-1-1-3Z',
    eventManagement:'M3 6h18v15H3zM7 3v5m10-5v5M3 11h18m-12 5 2 2 4-4',
    menu:'M4 6h16M4 12h16M4 18h16'
  };
  const links = {dashboard:'Início', deals:'Negócios', whatsapp:'WhatsApp', eventManagement:'Eventos', menu:'Menu'};
  for (const [id,label] of Object.entries(links)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.shortcut = id;
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[id]+'"/></svg>'+label;
    button.onclick = () => {
      if (id === 'menu') return openMenu();
      if (main.dataset.page === id) { close(); window.scrollTo(0,0); return; }
      el('#main-nav [data-page="'+id+'"]')?.click();
    };
    dock.append(button);
  }
  const more = dock.lastElementChild;
  more.setAttribute('aria-controls','crm-sidebar');
  more.setAttribute('aria-expanded','false');

  function filterMenu() {
    const clean = v => v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
    const term = clean(filter.value);
    let visible = false;
    for (const group of menu.querySelectorAll('.nav-group')) {
      for (const b of group.querySelectorAll('button')) b.hidden = !clean(b.textContent).includes(term);
      group.hidden = !group.querySelector('button:not([hidden])');
      if (!group.hidden) visible = true;
    }
    el('.m-find p').hidden = visible;
  }
  function search(open) {
    frame.classList.toggle('m-searching',open);
    lens.setAttribute('aria-expanded',String(open));
    lens.setAttribute('aria-label',open?'Fechar busca':'Abrir busca');
    if (open) input.focus();
    else { input.value = ''; closeCrmSearch(); }
  }
  function close() {
    if (frame.classList.contains('m-searching')) search(false);
    if (!frame.classList.contains('m-menu-open')) return;
    frame.classList.remove('m-menu-open');
    toggle.setAttribute('aria-expanded','false');
    more.setAttribute('aria-expanded','false');
    toggle.removeAttribute('aria-label');
    main.inert = dock.inert = false;
    filter.value = '';
    filterMenu();
    if (mobile.matches) more.focus({preventScroll:true});
  }
  function openMenu() {
    close();
    frame.classList.add('m-menu-open');
    main.inert = dock.inert = true;
    toggle.setAttribute('aria-label','Fechar menu');
    toggle.setAttribute('aria-expanded','true');
    more.setAttribute('aria-expanded','true');
    menu.scrollTop = 0;
    toggle.focus({preventScroll:true});
  }
  filter.oninput = filterMenu;
  el('.m-shade').onclick = close;
  toggle.addEventListener('click',()=>{ if (mobile.matches) close(); });
  lens.onclick = () => search(!frame.classList.contains('m-searching'));
  document.addEventListener('click', e => {
    if (frame.classList.contains('m-searching') && !e.target.closest('.crm-search,.m-search-toggle')) search(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (frame.classList.contains('m-searching')) { search(false); lens.focus(); }
    if (frame.classList.contains('m-menu-open')) close();
  });
  function sync(page) {
    for (const b of dock.children) {
      const selected = b.dataset.shortcut === (Object.hasOwn(links,page) ? page : 'menu');
      if (selected) b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    }
    if (frame.classList.contains('m-menu-open')) filterMenu();
  }

  function followUpMenu() {
    const fieldset = el('#pipeline-filters');
    if (!fieldset) return;
    let filter = el('.m-followup');
    if (!filter) {
      filter = document.createElement('select');
      filter.className = 'm-followup';
      filter.setAttribute('aria-label','Filtrar por acompanhamento');
      filter.onchange = () => fieldset.querySelectorAll('input')[filter.selectedIndex].click();
      fieldset.before(filter);
    }
    const options = [...fieldset.querySelectorAll('label')].map(label=>{
      const radio = label.querySelector('input');
      const title = label.textContent.trim().replace(/ ([0-9]+)$/, ' ($1)');
      return new Option(title,radio.value,false,radio.checked);
    });
    filter.replaceChildren(...options);
    filter.value = fieldset.querySelector(':checked')?.value || 'all';
    filter.classList.toggle('m-active',filter.value !== 'all');
  }

  // One column at a time. Keep the selection when a search, proposal sync or task refresh redraws the board.
  function board(root) {
    if (!mobile.matches || !root) return;
    const tasks = root.matches('.cw-task-columns');
    if (!tasks) followUpMenu();
    const parent = tasks ? root.closest('[data-cw-task-board]').parentElement : root.parentElement;
    const cols = [...root.querySelectorAll(':scope > .stage-column,:scope > .cw-task-column')];
    parent.querySelector('.m-stages')?.remove();
    if (!cols.length) return;
    const key = tasks ? 'taskIndex' : root.matches('.portfolio') ? 'portfolioIndex' : 'dealIndex';
    const holder = tasks ? parent : root;
    const controls = document.createElement('div');
    controls.className = 'm-stages';
    controls.innerHTML = '<button type="button" aria-label="Coluna anterior">‹</button><select></select><button type="button" aria-label="Próxima coluna">›</button>';
    const [prev,select,next] = controls.children;
    const info = document.createElement('div');
    info.className = 'm-stage-label';
    const totalLabel = document.createElement('small');
    totalLabel.setAttribute('aria-live','polite');
    select.replaceWith(info);
    const stageName = document.createElement('span');
    stageName.setAttribute('aria-hidden','true');
    info.append(select,stageName,totalLabel);
    select.setAttribute('aria-label',tasks?'Filtrar tarefas por prazo':'Selecionar etapa');
    cols.forEach((col,i)=>{
      const name = col.querySelector('h2').textContent;
      const count = col.querySelector('.stage-count,.cw-task-count').textContent;
      select.add(new Option(name+' ('+count+')',String(i)));
    });
    function activate(i) {
      cols.forEach((col,index)=>col.classList.toggle('m-current',index===i));
      select.selectedIndex = i;
      holder.dataset[key] = i;
      stageName.textContent = select.options[i].textContent;
      prev.disabled = i===0;
      next.disabled = i===cols.length-1;
      const current = cols[i];
      const total = current.querySelector('.stage-count')?.title;
      totalLabel.textContent = total ? total.replace(/^Total nesta etapa: /,'') : '';
      controls.style.setProperty('--m-tone',getComputedStyle(current).getPropertyValue(tasks?'--task-tone':'--column-line') || 'var(--accent)');
      for (const card of current.querySelectorAll('.deal-card,.cw-task-card,.portfolio-card')) {
        const task = card.matches('.cw-task-card'), portfolio = card.matches('.portfolio-card');
        if (card.querySelector('.m-more') || card.parentElement.matches('.m-card-row')) continue;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'm-more';
        btn.textContent = '•••';
        btn.setAttribute('aria-label','Ações de '+(card.querySelector('strong')?.textContent || 'registro'));
        btn.onclick = e => {
          e.stopPropagation();
          const r = btn.getBoundingClientRect();
          card.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left-135,clientY:r.bottom}));
        };
        if (task || portfolio) {
          const row = document.createElement('div');
          row.className = 'm-card-row';
          card.before(row);
          row.append(card,btn);
        } else card.append(btn);
      }
    }
    prev.onclick = () => activate(select.selectedIndex-1);
    next.onclick = () => activate(select.selectedIndex+1);
    select.onchange = () => activate(select.selectedIndex);
    (tasks ? root.parentElement : root).before(controls);
    const populated = cols.findIndex(col=>col.querySelector('.deal-card,.cw-task-card,.portfolio-card'));
    const saved = Number(holder.dataset[key]);
    const searching = el('#search')?.value || el('.m-followup.m-active');
    const match = cols[saved]?.querySelector('.deal-card,.portfolio-card');
    activate(cols[saved] && (!searching || match || populated < 0) ? saved : Math.max(0,populated));
  }
  // Do not strand the user when a field keeps focus after dismissing the keyboard.
  let fullHeight = window.innerHeight;
  function keyboard() {
    const visibleHeight = window.visualViewport?.height ?? window.innerHeight;
    const editing = document.activeElement?.matches('textarea,input:not([type=checkbox],[type=radio]),[contenteditable=true]');
    if (!editing) fullHeight = window.innerHeight;
    frame.classList.toggle('m-keyboard',mobile.matches && editing && fullHeight - visibleHeight > 140);
  }
  window.visualViewport?.addEventListener('resize',keyboard);
  document.addEventListener('focusin',keyboard);
  document.addEventListener('focusout',()=>requestAnimationFrame(keyboard));
  function resize() {
    close();
    if (mobile.matches) {
      toggle.setAttribute('aria-expanded','false');
      board(el('#rows.board,.cw-task-columns'));
    } else {
      for (const wrapper of main.querySelectorAll('.m-card-row')) wrapper.replaceWith(wrapper.firstElementChild);
      for (const extra of main.querySelectorAll('.m-stages,.m-more,.m-followup')) extra.remove();
    }
  }
  mobile.addEventListener('change',resize);
  if (main.dataset.page) sync(main.dataset.page);
  resize();
  return { get active(){return mobile.matches;}, sync, close, board };
})();
