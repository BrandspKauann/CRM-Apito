window.StaffingCast = (() => {
  const endpoint = '/api/casting';
  const normalize = text => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
  const compareNames = new Intl.Collator('pt-BR', {sensitivity:'base'}).compare;

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(text, fn, primary = false) {
    const node = el('button', text, primary ? 'casting-button casting-primary' : 'casting-button');
    node.type = 'button';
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

  async function request(apiFetch, path = '', method = 'GET', data) {
    const headers = data ? {'Content-Type':'application/json'} : undefined;
    const response = await apiFetch(endpoint + path, {
      method, headers, body:data ? JSON.stringify(data) : undefined, cache:'no-store'
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(typeof value.error === 'string' ? value.error : 'Erro ao consultar o Casting.');
    return value;
  }

  async function list(apiFetch) {
    const data = await request(apiFetch);
    if (!Array.isArray(data.members)) throw Error('A lista da equipe não pôde ser carregada.');
    return data.members.sort((a,b) => compareNames(a.name,b.name));
  }

  function mount(host, {apiFetch, navigate, data, directory, onSaved}) {
    const root = el('section', null, 'casting');
    const summary = el('div', null, 'casting-toolbar');
    const filters = el('div', null, 'casting-filters');
    const actions = el('div', null, 'casting-actions');
    const editor = el('section', null, 'casting-editor');
    editor.hidden = true;
    const notice = el('p', '', 'casting-notice');
    notice.setAttribute('role', 'status');
    const count = el('p', '', 'casting-count');
    count.setAttribute('aria-live', 'polite');
    const results = el('div', null, 'casting-results');

    let members = null;
    let submitting = false;
    const contacts = data?.contacts ?? Array.from(directory?.contacts?.values() ?? []);
    const search = field(filters, 'Buscar funcionário', {type:'search', placeholder:'Nome, função, telefone ou e-mail'});
    const stateLabel = el('label', 'Situação', 'casting-field');
    const status = el('select');
    status.add(new Option('Ativos', 'active'));
    status.add(new Option('Inativos', 'inactive'));
    status.add(new Option('Todos', 'all'));
    stateLabel.append(status);
    filters.append(stateLabel);
    const create = button('Cadastrar funcionário', () => openEditor(), true);
    create.disabled = true;
    actions.append(create);
    if (navigate) actions.append(button('Abrir escalas', () => navigate('staffing')));
    summary.append(actions, filters);
    root.append(summary, notice, editor, count, results);
    host.replaceChildren(root);

    function setNotice(message = '', tone = '') {
      notice.textContent = message;
      notice.dataset.tone = tone;
    }

    function renderMembers() {
      if (!members) return;
      const term = normalize(search.value);
      const digits = /^\+?[\d .()-]+$/.test(term) ? term.replace(/\D/g, '') : '';
      const visible = members.filter(member => {
        if (status.value !== 'all' && member.active !== (status.value === 'active')) return false;
        const fields = normalize([member.name,member.role,member.email,member.phone].join(' '));
        return fields.includes(term) || (digits && String(member.phone ?? '').replace(/\D/g, '').includes(digits));
      });
      count.textContent = visible.length + (visible.length === 1 ? ' funcionário' : ' funcionários');
      if (!visible.length) {
        const empty = !members.length ? 'Cadastre o primeiro funcionário para incluí-lo nas escalas.'
          : 'Nenhum funcionário encontrado para esses filtros.';
        results.replaceChildren(el('p', empty, 'casting-empty'));
        return;
      }
      const roster = el('ul', null, 'casting-list');
      for (const member of visible) {
        const row = el('li', null, 'casting-member');
        const identity = el('div', null, 'casting-identity');
        identity.append(el('h2', member.name), el('p', member.role));
        const communication = el('div', null, 'casting-contact');
        if (member.phone) communication.append(el('span', member.phone));
        if (member.email) communication.append(el('span', member.email));
        if (!communication.children.length) communication.append(el('span', 'Sem telefone ou e-mail'));
        const controls = el('div', null, 'casting-actions');
        const badge = el('span', member.active ? 'Ativo' : 'Inativo', 'casting-status');
        badge.dataset.active = String(member.active);
        const edit = button('Editar', () => openEditor(member));
        edit.setAttribute('aria-label', 'Editar ' + member.name);
        controls.append(badge, edit);
        row.append(identity, communication, controls);
        roster.append(row);
      }
      results.replaceChildren(roster);
    }

    function openEditor(member) {
      if (submitting) return;
      editor.replaceChildren();
      editor.hidden = false;
      setNotice();
      const heading = el('h2', member ? 'Editar funcionário' : 'Cadastrar funcionário');
      const form = el('form');
      const buttons = el('div', null, 'casting-actions');
      const fields = el('fieldset', null, 'casting-form');
      const details = el('div', null, 'casting-fields');
      const name = field(details, 'Nome', {name:'name', type:'text', required:true, maxLength:200, value:member?.name ?? ''});
      const role = field(details, 'Função', {name:'role', type:'text', required:true, maxLength:120, value:member?.role ?? ''});
      const phone = field(details, 'Telefone (opcional)', {name:'phone', type:'tel', maxLength:40, value:member?.phone ?? ''});
      const email = field(details, 'E-mail (opcional)', {name:'email', type:'email', maxLength:254, value:member?.email ?? ''});
      let linked;
      let active;

      if (member) {
        const label = el('label', null, 'casting-active');
        active = Object.assign(el('input'), {type:'checkbox', checked:member.active});
        label.append(active, ' Ativo para novas escalas');
        fields.append(details, label);
      } else {
        const linkPanel = el('details', null, 'casting-link');
        linkPanel.append(el('summary', 'Vincular contato existente'));
        const linkSearch = field(linkPanel, 'Buscar na base de contatos', {type:'search', placeholder:'Nome, telefone ou e-mail'});
        const selection = el('p', '', 'casting-link-selection');
        selection.setAttribute('role', 'status');
        const options = el('div', null, 'casting-link-options');
        const unavailable = new Set(members.map(row => String(row.contact_id)));
        let draft;
        function setContact(contact) {
          const values = [[name,'name'],[phone,'phone'],[email,'email']];
          if (contact && !linked) draft = Object.fromEntries(values.map(([input,key]) => [key,input.value]));
          linked = contact;
          for (const [input,key] of values) {
            input.readOnly = Boolean(contact);
            input.value = (contact || draft)?.[key] ?? '';
          }
          selection.textContent = contact ? contact.name + ' selecionado para vincular.' : '';
          linkSearch.value = '';
          linkSearch.disabled = Boolean(contact);
          options.replaceChildren();
          if (contact) {
            options.append(button('Remover vínculo', () => {setContact(null); linkSearch.focus();}));
            role.focus();
          }
        }
        linkSearch.oninput = () => {
          const term = normalize(linkSearch.value);
          options.replaceChildren();
          if (term.length < 2) {
            selection.textContent = term ? 'Digite pelo menos dois caracteres.' : '';
            return;
          }
          let found = 0;
          for (const person of contacts) {
            if (unavailable.has(String(person.id)) ||
                !normalize([person.name,person.email,person.phone].join(' ')).includes(term)) continue;
            options.append(button([person.name,person.email || person.phone].filter(Boolean).join(' · '), () => setContact(person)));
            if (++found === 8) break;
          }
          selection.textContent = found ? 'Selecione um contato para vincular.' : 'Nenhum contato disponível para essa busca.';
        };
        linkPanel.append(selection,options);
        fields.append(linkPanel, details);
      }

      const save = el('button', member ? 'Salvar alterações' : 'Cadastrar', 'casting-button casting-primary');
      save.type = 'submit';
      const cancel = button('Cancelar', () => {
        editor.hidden = true;
        create.focus();
      });
      buttons.append(cancel, save);
      fields.append(buttons);
      form.append(fields);
      editor.append(heading, form);
      name.focus();
      form.onsubmit = async event => {
        event.preventDefault();
        if (submitting) return;
        if (!name.value.trim() || !role.value.trim()) {
          (name.value.trim() ? role : name).focus();
          setNotice('Informe o nome e a função.', 'error');
          return;
        }
        const payload = linked ? {contact_id:Number(linked.id), role:role.value.trim()} : {
          name:name.value.trim(), role:role.value.trim(), phone:phone.value.trim(), email:email.value.trim()
        };
        const contactChanged = member
          ? ['name','phone','email'].some(key => payload[key] !== (member[key] ?? ''))
          : !linked;
        if (member) payload.active = active.checked;
        submitting = true;
        fields.disabled = true;
        create.disabled = true;
        setNotice('Salvando…');
        try {
          const saved = await request(apiFetch, member ? '/' + member.id : '', member ? 'PATCH' : 'POST', payload);
          members = [...members.filter(row => row.id !== saved.id), saved].sort((a,b) => compareNames(a.name,b.name));
          if (status.value !== 'all') status.value = saved.active ? 'active' : 'inactive';
          search.value = '';
          editor.hidden = true;
          renderMembers();
          setNotice(member ? 'Cadastro atualizado.' : 'Funcionário cadastrado na equipe.', 'success');
          if (contactChanged && onSaved) void Promise.resolve().then(onSaved).catch(() => {});
        } catch (error) {
          setNotice(error.message, 'error');
        } finally {
          create.disabled = false;
          fields.disabled = false;
          submitting = false;
          if (editor.hidden && root.isConnected) create.focus();
        }
      };
    }

    async function load() {
      setNotice('Carregando a equipe…');
      results.replaceChildren();
      try {
        members = await list(apiFetch);
        create.disabled = false;
        setNotice();
        renderMembers();
      } catch (error) {
        setNotice(error.message, 'error');
        results.replaceChildren(button('Tentar novamente', load));
      }
    }
    search.oninput = renderMembers;
    status.onchange = renderMembers;
    return load();
  }

  return {mount,list};
})();
