window.DeveloperIntegrations = (() => {
  const endpoint = '/api/developer';
  const dateFormat = new Intl.DateTimeFormat('pt-BR', {dateStyle:'short', timeStyle:'short'});
  const panels = {
    keys: {
      tab:'Chaves de API', icon:'key', item:'chave', add:'Nova chave', create:'Criar chave',
      help:'Autorize ferramentas externas a acessar operações específicas do CRM.',
      choices:'scopes', legend:'Permissões da chave',
      empty:'Nenhuma chave de API cadastrada.', success:'Chave criada.'
    },
    subscriptions: {
      tab:'Webhooks de saída', icon:'out', item:'webhook', add:'Novo webhook', create:'Criar webhook',
      help:'Avise outro sistema quando os eventos selecionados acontecerem no CRM.',
      choices:'events', legend:'Eventos enviados',
      empty:'Nenhum webhook de saída cadastrado.', success:'Webhook criado.'
    },
    receivers: {
      tab:'Webhooks de entrada', icon:'in', item:'receptor', add:'Novo receptor', create:'Criar receptor',
      help:'Receba dados de outros sistemas e defina as operações que cada receptor pode executar.',
      choices:'operations', legend:'Operações autorizadas',
      empty:'Nenhum receptor de entrada cadastrado.', success:'Receptor criado.'
    }
  };
  const glyphs = {
    code:'<path d="m8 5-7 7 7 7m8-14 7 7-7 7M14 3l-4 18"/>',
    key:'<circle cx="7.5" cy="9.5" r="4.5"/><path d="m11 13 8 8m-4-4 3-3m-1 5 3-3"/>',
    out:'<path d="M12 14V3m-4 4 4-4 4 4M5 11v9h14v-9"/>',
    in:'<path d="M12 3v11m-4-4 4 4 4-4M5 11v9h14v-9"/>',
    file:'<path d="M5 3h9l5 5v13H5zM14 3v5h5M8 12h8m-8 4h8"/>',
    plus:'<path d="M12 5v14M5 12h14"/>',
    close:'<path d="m6 6 12 12M18 6 6 18"/>'
  };
  const deliveryStates = {
    pending:['Pendente','warning'], queued:['Na fila','warning'], sending:['Enviando','warning'],
    retrying:['Nova tentativa agendada','warning'], failed:['Falhou','error'], delivered:['Entregue','positive'],
    success:['Entregue','positive'], canceled:['Cancelada',''], cancelled:['Cancelada','']
  };

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = glyphs[name];
    return svg;
  }

  function control(text, onClick, {tone, glyph} = {}) {
    const node = element('button', text, 'dev-integrations-control' + (tone ? ' is-' + tone : ''));
    node.type = 'button';
    if (glyph) node.prepend(icon(glyph));
    node.addEventListener('click', onClick);
    return node;
  }

  function pill(text, tone) {
    return element('span', text, 'dev-integrations-pill' + (tone ? ' is-' + tone : ''));
  }

  function date(value) {
    if (!value) return '';
    const parsed = new Date(value);
    return Number.isNaN(+parsed) ? '' : dateFormat.format(parsed);
  }

  function feedback(node, text = '', tone = '') {
    node.textContent = text;
    node.dataset.tone = tone;
  }

  function field(label, type, attributes = {}) {
    const wrapper = element('label', label);
    const input = Object.assign(element('input'), {type, ...attributes});
    wrapper.append(input);
    return {wrapper,input};
  }

  function mount(host, {apiFetch}) {
    const root = element('section', null, 'developer-integrations');
    const header = element('header', null, 'dev-integrations-header');
    const heading = element('div', null, 'dev-integrations-title');
    const badge = element('span', null, 'dev-integrations-icon');
    badge.append(icon('code'));
    const title = element('div');
    title.append(element('h2', 'API e webhooks'), element('p', 'Gerencie o acesso de outros sistemas ao CRM Apito.'));
    heading.append(badge,title);
    const docs = element('a', 'Documentação da API', 'dev-integrations-control');
    docs.href = '/documentacao-api';
    docs.prepend(icon('file'));
    header.append(heading,docs);

    const shell = element('div', null, 'dev-integrations-body');
    const navigation = element('div', null, 'dev-integrations-nav');
    navigation.setAttribute('role','group');
    navigation.setAttribute('aria-label','Tipos de integração de API');
    const message = element('p', '', 'dev-integrations-message');
    message.setAttribute('role','status');
    const content = element('div');
    shell.append(navigation,message,content);
    root.append(header,shell);
    host.append(root);

    let active = 'keys';
    let data;
    let refreshId = 0;
    const tabs = new Map(Object.entries(panels).map(([key,panel]) => {
      const tab = control(panel.tab, () => {
        active = key;
        feedback(message);
        render();
      }, {glyph:panel.icon});
      navigation.append(tab);
      return [key,tab];
    }));

    async function request(path = '', method = 'GET', payload) {
      const options = {method,cache:'no-store'};
      if (payload != null) {
        options.headers = {'Content-Type':'application/json'};
        options.body = JSON.stringify(payload);
      }
      const response = await apiFetch(endpoint + path, options);
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw Error(result.error?.message || (typeof result.error === 'string' && result.error) ||
          'Não foi possível concluir a operação.');
      }
      return result;
    }

    async function refresh(initial = false) {
      const id = ++refreshId;
      root.setAttribute('aria-busy','true');
      if (initial) content.replaceChildren(element('p','Carregando integrações de API…','dev-integrations-empty'));
      try {
        const result = await request();
        if (id === refreshId) {
          data = result;
          render();
        }
        return true;
      } catch (error) {
        if (id !== refreshId) return false;
        feedback(message,error.message,'error');
        if (!data) content.replaceChildren(control('Tentar novamente', () => {
          feedback(message);
          void refresh(true);
        }));
        return false;
      } finally {
        if (id === refreshId) root.removeAttribute('aria-busy');
      }
    }

    async function reloadAfterWrite(text) {
      if (await refresh()) return text;
      return text + ' Atualize a página para consultar o cadastro.';
    }

    function labels(kind, values) {
      const labelsById = new Map((data.catalog?.[kind] || []).map(({id,label}) => [id,label]));
      const list = element('div', null, 'dev-integrations-labels');
      for (const value of values || []) list.append(pill(labelsById.get(value) || value));
      return list;
    }

    function statusFor(kind, item) {
      if (item.revoked_at) {
        const status = {keys:'Revogada', subscriptions:'Excluído', receivers:'Revogado'};
        return pill(status[kind],'error');
      }
      if (kind === 'keys' && item.expires_at && Date.parse(item.expires_at) <= Date.now()) return pill('Expirada','warning');
      if (kind !== 'keys' && !item.active) return pill(kind === 'receivers' ? 'Desativado' : 'Pausado','warning');
      return pill(kind === 'keys' ? 'Ativa' : 'Ativo','positive');
    }

    function render() {
      for (const [key,button] of tabs) button.setAttribute('aria-pressed',String(key === active));
      if (!data || !root.isConnected) return;
      const kind = active;
      const panel = panels[kind];
      const header = element('div',null,'dev-integrations-panel-head');
      const copy = element('div');
      copy.append(element('h3',panel.tab),element('p',panel.help));
      const create = control(panel.add, () => openCreate(kind), {tone:'primary',glyph:'plus'});
      if (kind !== 'keys' && data.webhooks_configured === false) {
        create.disabled = true;
        copy.append(element('p','O serviço de webhooks está indisponível neste ambiente.'));
      }
      header.append(copy,create);
      const items = Array.isArray(data[kind]) ? data[kind] : [];
      const rows = element('ul', null, 'dev-integrations-list');
      for (const item of items) rows.append(itemRow(kind,item));
      content.replaceChildren(header,items.length ? rows : element('p',panel.empty,'dev-integrations-empty'));
    }

    function itemRow(kind, item) {
      const panel = panels[kind];
      const row = element('li',null,'dev-integrations-row');
      const main = element('div',null,'dev-integrations-row-main');
      const title = element('h4',item.name);
      title.append(statusFor(kind,item));
      main.append(title);
      if (item.prefix) main.append(element('p',item.prefix + '…','dev-integrations-address'));
      if (item.url) main.append(element('p',item.url,'dev-integrations-address'));
      if (kind === 'subscriptions' && item.has_authorization) {
        main.append(element('p','Autorização do destino configurada.'));
      }
      const timestamps = [
        date(item.created_at) && ('Criado em '+date(item.created_at)),
        kind === 'keys' && (date(item.expires_at) ? 'Expira em '+date(item.expires_at) : 'Sem expiração'),
        kind !== 'subscriptions' && (date(item.last_used_at) ? 'Último uso em '+date(item.last_used_at) : 'Sem uso registrado')
      ].filter(Boolean);
      if (timestamps.length) main.append(element('p',timestamps.join(' · ')));
      main.append(labels(panel.choices,item[panel.choices]));
      const actions = element('div',null,'dev-integrations-actions');
      if (kind === 'subscriptions') {
        actions.append(control('Entregas', () => { void openDeliveries(item); }));
      }
      if (!item.revoked_at) {
        if (kind === 'subscriptions' && item.active && data.webhooks_configured !== false) {
          actions.append(control('Testar', event => {
            void runAction(event.currentTarget, async () => {
              const result = await request('/subscriptions/'+encodeURIComponent(item.id)+'/test','POST',{});
              return result.status === 'delivered' ? 'Teste entregue.' : 'Teste registrado. Consulte as entregas para ver o resultado.';
            });
          }));
        }
        if (kind !== 'keys') {
          const pause = kind === 'receivers' ? 'Desativar' : 'Pausar';
          actions.append(control(item.active ? pause : 'Reativar', event => {
            void runAction(event.currentTarget,async () => {
              await request('/'+kind+'/'+encodeURIComponent(item.id),'PATCH',{active:!item.active});
              const inactive = kind === 'receivers' ? 'Receptor desativado.' : 'Webhook pausado.';
              return reloadAfterWrite(item.active ? inactive : 'Integração reativada.');
            });
          }));
        }
        actions.append(control(kind === 'subscriptions' ? 'Excluir' : 'Revogar', () => confirmRemove(kind,item), {tone:'danger'}));
      }
      row.append(main,actions);
      return row;
    }

    function dialog(title) {
      const layer = element('dialog',null,'dev-integrations-dialog');
      const header = element('header',null,'dev-integrations-dialog-head');
      const heading = element('h3',title);
      heading.id = 'dev-integrations-dialog-title';
      layer.setAttribute('aria-labelledby',heading.id);
      const state = {layer,busy:false,close:() => { if (!state.busy) layer.close(); }};
      const close = control('',state.close,{glyph:'close'});
      close.classList.add('dev-integrations-dialog-close');
      close.setAttribute('aria-label','Fechar janela');
      const body = element('div');
      const status = element('p','','dev-integrations-message');
      status.setAttribute('role','status');
      header.append(heading,close);
      layer.append(header,body);
      layer.addEventListener('cancel',event => {
        if (state.busy) event.preventDefault();
      });
      layer.addEventListener('close',() => layer.remove(),{once:true});
      root.append(layer);
      return Object.assign(state,{body,status,show(focus) { layer.showModal(); focus?.focus(); }});
    }

    async function runAction(button, task) {
      button.disabled = true;
      feedback(message,'Processando…');
      try {
        feedback(message,await task(),'success');
      } catch (error) {
        feedback(message,error.message,'error');
      } finally {
        button.disabled = false;
      }
    }

    async function submit(modal, controls, task, after) {
      if (modal.busy) return;
      modal.busy = true;
      controls.disabled = true;
      feedback(modal.status,'Processando…');
      try {
        const result = await task();
        modal.busy = false;
        modal.close();
        after(result);
      } catch (error) {
        feedback(modal.status,error.message,'error');
      } finally {
        modal.busy = false;
        controls.disabled = false;
      }
    }

    function openCreate(kind) {
      const panel = panels[kind];
      const modal = dialog(panel.add);
      const form = element('form');
      const fields = element('fieldset');
      const name = field('Nome','text',{required:true,maxLength:120,autocomplete:'off'});
      const url = kind === 'subscriptions'
        ? field('URL de destino','url',{required:true,maxLength:2048,placeholder:'https://integra.exemplo.com/webhook',spellcheck:false})
        : null;
      const authorization = url ? field('Token do destino (opcional)','password',{
        autocomplete:'off',maxLength:1000,spellcheck:false
      }) : null;
      const expiry = kind === 'keys' ? field('Expiração (opcional)','datetime-local') : null;
      const choices = element('fieldset');
      const options = element('div',null,'dev-integrations-options');
      const checked = [];
      choices.append(element('legend',panel.legend),options);
      for (const {id,label} of data.catalog?.[panel.choices] || []) {
        const option = element('label',label,'dev-integrations-option');
        const box = Object.assign(element('input'),{type:'checkbox',value:id});
        option.prepend(box);
        options.append(option);
        checked.push(box);
      }
      const actions = element('div',null,'dev-integrations-actions');
      const save = element('button',panel.create,'dev-integrations-control is-primary');
      save.type = 'submit';
      actions.append(control('Cancelar',modal.close),save);
      fields.className = 'dev-integrations-form-fields';
      fields.append(name.wrapper);
      if (url) {
        const hint = element('span','Informe somente o token. O CRM adiciona o prefixo Bearer ao enviar.','dev-integrations-hint');
        hint.id = 'dev-integrations-bearer-help';
        authorization.input.setAttribute('aria-label','Token do destino (opcional)');
        authorization.input.setAttribute('aria-describedby',hint.id);
        hint.setAttribute('aria-hidden','true');
        authorization.wrapper.append(hint);
        fields.append(url.wrapper,authorization.wrapper);
      }
      if (expiry) fields.append(expiry.wrapper);
      fields.append(choices,modal.status,actions);
      form.append(fields);
      modal.body.append(form);
      form.addEventListener('submit',event => {
        event.preventDefault();
        if (!name.input.value.trim()) {
          feedback(modal.status,'Informe o nome.','error');
          name.input.focus();
          return;
        }
        const selected = checked.filter(box => box.checked).map(box => box.value);
        if (!selected.length) {
          feedback(modal.status,'Selecione pelo menos uma opção.','error');
          checked[0]?.focus();
          return;
        }
        const payload = {name:name.input.value.trim(),[panel.choices]:selected};
        if (url) {
          const target = new URL(url.input.value);
          if (target.protocol !== 'https:' || target.username || target.password) {
            feedback(modal.status,'Informe uma URL HTTPS sem usuário ou senha.','error');
            url.input.focus();
            return;
          }
          payload.url = target.href;
          if (authorization.input.value.trim()) payload.authorization = authorization.input.value.trim();
        }
        if (expiry?.input.value) {
          const expires = new Date(expiry.input.value);
          if (!(+expires > Date.now())) {
            feedback(modal.status,'Informe uma data de expiração futura.','error');
            expiry.input.focus();
            return;
          }
          payload.expires_at = expires.toISOString();
        }
        void submit(modal,fields,() => request('/'+kind,'POST',payload),result => {
          feedback(message,panel.success,'success');
          if (typeof result.secret === 'string' && result.secret) showSecret(kind,result.secret);
          void reloadAfterWrite(panel.success).then(text => feedback(message,text,'success'));
        });
      });
      modal.show(name.input);
    }

    function showSecret(kind, secret) {
      const modal = dialog(kind === 'keys' ? 'Chave de API criada' : kind === 'receivers' ? 'Receptor criado' : 'Webhook criado');
      const value = element('textarea',null,'dev-integrations-secret');
      value.readOnly = true;
      value.spellcheck = false;
      value.setAttribute('aria-label',kind === 'keys' ? 'Chave de API' : 'Segredo');
      value.value = secret;
      const note = element('p','Copie e guarde em local seguro. Este valor só aparece agora.','dev-integrations-hint');
      const actions = element('div',null,'dev-integrations-actions');
      const copy = control(kind === 'keys' ? 'Copiar chave' : 'Copiar segredo', async () => {
        try {
          await navigator.clipboard.writeText(value.value);
          feedback(modal.status,'Copiado.','success');
        } catch {
          value.focus();
          value.select();
          feedback(modal.status,'Selecione e copie o valor.','');
        }
      },{tone:'primary'});
      actions.append(control('Concluir',modal.close),copy);
      modal.body.append(note,value,modal.status,actions);
      modal.layer.addEventListener('close',() => { value.value = ''; },{once:true});
      modal.show(copy);
    }

    function confirmRemove(kind,item) {
      const remove = kind === 'subscriptions' ? 'Excluir' : 'Revogar';
      const modal = dialog(remove+' '+panels[kind].item);
      const hint = element('p',item.name);
      const detail = element('p',kind === 'subscriptions'
        ? 'As próximas entregas desse webhook serão interrompidas.'
        : 'O acesso associado a esta credencial será encerrado imediatamente.','dev-integrations-hint');
      const actions = element('fieldset',null,'dev-integrations-actions');
      const confirm = control(remove, () => {
        void submit(modal,actions,() => request('/'+kind+'/'+encodeURIComponent(item.id),'DELETE'),() => {
          const result = kind === 'subscriptions' ? 'Webhook excluído.' : 'Acesso revogado.';
          feedback(message,result,'success');
          void reloadAfterWrite(result).then(text => feedback(message,text,'success'));
        });
      },{tone:'danger'});
      const cancel = control('Cancelar',modal.close);
      actions.append(cancel,confirm);
      modal.body.append(hint,detail,modal.status,actions);
      modal.show(cancel);
    }

    async function openDeliveries(item) {
      const modal = dialog('Entregas de webhook');
      const results = element('div',null,'dev-integrations-deliveries');
      const actions = element('div',null,'dev-integrations-actions');
      const done = control('Fechar',modal.close);
      actions.append(done);
      modal.body.append(element('p',item.name),modal.status,results,actions);
      modal.show(done);
      feedback(modal.status,'Carregando entregas…');
      try {
        const result = await request('/subscriptions/'+encodeURIComponent(item.id)+'/deliveries');
        if (!modal.layer.open) return;
        const items = Array.isArray(result.items) ? result.items : [];
        if (!items.length) {
          results.replaceChildren(element('p','Nenhuma entrega registrada.','dev-integrations-empty'));
        } else {
          const rows = element('ul',null,'dev-integrations-list');
          for (const delivery of items) rows.append(deliveryRow(delivery));
          results.replaceChildren(rows);
        }
        feedback(modal.status);
      } catch (error) {
        feedback(modal.status,error.message,'error');
      }
    }

    function deliveryRow(delivery) {
      const row = element('li',null,'dev-integrations-row');
      const copy = element('div',null,'dev-integrations-row-main');
      const name = data.catalog?.events?.find(item => item.id === delivery.event)?.label ||
        (delivery.event === 'test' || delivery.event === 'webhook.test' ? 'Teste de webhook' : delivery.event);
      const [label,tone] = deliveryStates[delivery.status] || ['Status indisponível',''];
      copy.append(element('strong',name));
      const details = [
        date(delivery.created_at), Number.isInteger(delivery.attempts) && delivery.attempts+' tentativa(s)',
        delivery.last_status && ('HTTP '+delivery.last_status),
        date(delivery.delivered_at) && ('Entregue em '+date(delivery.delivered_at)),
        date(delivery.next_attempt_at) && ('Próxima tentativa em '+date(delivery.next_attempt_at))
      ].filter(Boolean);
      if (details.length) copy.append(element('p',details.join(' · ')));
      if (delivery.last_error) copy.append(element('p',delivery.last_error));
      row.append(copy,pill(label,tone));
      return row;
    }

    render();
    void refresh(true);
    return root;
  }

  return {mount};
})();
