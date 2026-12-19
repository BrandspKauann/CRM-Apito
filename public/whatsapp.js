window.WhatsAppCRM = (() => {
  const base = '/api/whatsapp';
  const pairWindow = 120_000;
  const maxMessageLength = 4000;
  const documentLimit = 2 * 1024 * 1024;
  const documentExtensions = ['pdf', 'txt', 'csv', 'docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt', 'jpeg', 'jpg', 'png'];
  const emojis = ['😀','😊','😂','😉','😍','🥳','🤔','🙏','👍','👋','👏','🙌','❤️','💜','🎉','🎵','🎶','🥁','✨','✅','📅','📍','💼','📎'];
  const refreshInterval = 5_000;
  const idleAfter = 60_000;
  const idleRefreshInterval = 30_000;
  const statusInterval = 60_000;
  const dateTime = new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo'
  });
  const clock = new Intl.DateTimeFormat('pt-BR', {timeStyle: 'short', timeZone: 'America/Sao_Paulo'});
  const dayLabel = new Intl.DateTimeFormat('pt-BR', {dateStyle: 'full', timeZone: 'America/Sao_Paulo'});
  const currency = new Intl.NumberFormat('pt-BR', {style:'currency', currency:'BRL'});
  const number = new Intl.NumberFormat('pt-BR');
  const states = {
    idle: 'Aguardando conexão', pairing: 'Aguardando pareamento', connected: 'Conectado',
    disconnected: 'Desconectado', error: 'Conexão indisponível'
  };
  const media = {image: 'Imagem', video: 'Vídeo', audio: 'Áudio', voice: 'Áudio', document: 'Documento',
    sticker: 'Figurinha', location: 'Localização', contact: 'Contato compartilhado'};
  const sendStates = {
    queued: 'Aguardando envio', sending: 'Enviando', accepted: 'Enviada ao WhatsApp',
    failed: 'Falha no envio', unknown: 'Envio sem confirmação'
  };
  const formatDate = value => Number.isFinite(Date.parse(value)) ? dateTime.format(new Date(value)) : '—';
  const prettyPhone = value => value ? '+' + String(value).replace(/^\+/, '') : '';
  const nameOf = row => row.name?.trim() || prettyPhone(row.phone) || 'Contato sem nome';
  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function button(label, callback, className = 'wa-button') {
    const el = node('button', className, label);
    el.type = 'button';
    el.addEventListener('click', callback);
    return el;
  }

  function iconButton(label, graphic, callback, className = 'wa-button wa-icon-button') {
    const el = button('', callback, className);
    el.innerHTML = graphic;
    el.setAttribute('aria-label', label);
    el.title = label;
    return el;
  }

  function prependIcon(element, graphic) {
    const emblem = node('span', 'wa-button-icon');
    emblem.innerHTML = graphic;
    element.prepend(emblem);
  }

  function updateAvatar(avatar, name, row) {
    const initials = name.match(/\p{L}+/gu)?.slice(0, 2).map(word => word[0]).join('').toUpperCase() || '#';
    const url = row?.photoAvailable && row.id != null ?
      base + '/conversations/' + encodeURIComponent(row.id) + '/photo?v=' + encodeURIComponent(row.photoVersion || '') : '';
    if (avatar.dataset.initials === initials && avatar.dataset.photo === url) return;
    avatar.dataset.initials = initials;
    avatar.dataset.photo = url;
    avatar.classList.remove('wa-has-photo');
    avatar.textContent = initials;
    if (url) {
      const image = node('img');
      image.alt = '';
      image.decoding = 'async';
      image.loading = 'lazy';
      image.addEventListener('load', () => {
        if (image.parentNode === avatar) avatar.classList.add('wa-has-photo');
      });
      image.addEventListener('error', () => image.remove());
      image.src = url;
      avatar.append(image);
    }
  }

  function avatarFor(name, row) {
    const avatar = node('span', 'wa-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    updateAvatar(avatar, name, row);
    return avatar;
  }

  function timeElement(value, short = false) {
    const date = Number.isFinite(Date.parse(value)) ? new Date(value) : null;
    const el = node('time', '', date && short ? clock.format(date) : formatDate(value));
    if (Number.isFinite(Date.parse(value))) el.dateTime = new Date(value).toISOString();
    return el;
  }

  async function request(apiFetch, path, {signal: cancellation, timeoutMs = 15_000, ...options} = {}) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = cancellation ? AbortSignal.any([cancellation, timeout]) : timeout;
    const response = await apiFetch(base + path, {cache: 'no-store', ...options, signal});
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(typeof body.error === 'string' ? body.error : 'Não foi possível concluir a consulta ao WhatsApp.');
    return body;
  }

  function createApitinho(apiFetch, getIcon, signal) {
    const stages = {
      ai: 'Pré-qualificação', human: 'Atendimento humano',
      blocked: 'Desativado neste contato', qualified: 'Qualificação simulada'
    };
    const panel = node('section', 'wa-panel wa-agent');
    panel.setAttribute('aria-label', 'Apitinho');
    const bar = node('div', 'wa-agent-bar');
    const identity = node('div', 'wa-agent-identity');
    const emblem = node('span', 'wa-agent-icon');
    emblem.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="m10 4 2.5 7.5L20 14l-7.5 2.5L10 24l-2.5-7.5L0 14l7.5-2.5Z" transform="translate(1 -1) scale(.97)"/><path d="M18 1v8m-4-4h8"/></svg>';
    const mode = node('span', 'wa-agent-mode', 'Consultando…');
    mode.setAttribute('role', 'status');
    identity.append(emblem, node('h2', '', 'Apitinho'), mode);
    const activity = node('span', 'wa-agent-activity');
    const controls = node('div', 'wa-actions');
    const details = node('div', 'wa-agent-details');
    details.id = 'wa-agent-details';
    details.hidden = true;
    const expand = button('Detalhes', () => {
      details.hidden = !details.hidden;
      expand.setAttribute('aria-expanded', String(!details.hidden));
      if (!details.hidden) void refresh();
    });
    prependIcon(expand, getIcon('chevron'));
    expand.setAttribute('aria-expanded', 'false');
    expand.setAttribute('aria-controls', details.id);
    const toggle = button('Parar agente', () => update(data?.enabled === false ? 'resume' : 'stop'), 'wa-button wa-agent-toggle');
    toggle.disabled = true;
    controls.append(expand, toggle);
    bar.append(identity, activity, controls);
    const warning = node('p', 'wa-agent-warning');
    warning.setAttribute('role', 'alert');
    const settings = node('div', 'wa-agent-settings');
    const metrics = node('dl', 'wa-agent-metrics');
    const values = ['Modelo', 'Respostas', 'Tokens'].map(label => {
      const metric = node('div');
      const value = node('dd');
      metric.append(node('dt', '', label), value);
      metrics.append(metric);
      return value;
    });
    const scope = node('p', 'wa-muted');
    settings.append(metrics, scope);
    const record = node('div', 'wa-agent-record');
    const summary = node('p', 'wa-muted');
    const profile = node('dl', 'wa-agent-profile');
    const profileFields = {
      nome: 'Nome', empresa: 'Empresa', cargo: 'Cargo', evento: 'Evento', servico: 'Serviço',
      cidade: 'Cidade', local: 'Local', data: 'Data', duracao: 'Duração',
      participantes: 'Participantes', publico: 'Público', objetivo: 'Objetivo',
      infraestrutura: 'Infraestrutura', orcamento: 'Orçamento', origem: 'Origem'
    };
    let profileSignature;
    record.append(node('strong', '', 'Resumo da qualificação'), summary, profile,
      node('p', 'wa-muted', 'Esta simulação não envia avisos ao grupo nem aciona a Ana Rosa.'));
    details.append(settings, record);
    panel.append(bar, warning, details);

    const chat = node('div', 'wa-agent-chat');
    const status = node('strong');
    const takeover = button('Assumir', () => update(data?.state === 'ai' ? 'takeover' : 'return'));
    const block = button('Desativar neste contato', () => update('block'));
    chat.append(status, takeover, block);
    chat.hidden = true;
    let data, selected, requestNumber = 0, saving = false, reading = false, stale = false, nextRefresh = 0;

    function isTestChat() {
      return data?.conversationId != null && String(data.conversationId) === selected;
    }

    function render() {
      const active = data?.enabled && data.online && data.connected !== false && !stale;
      const human = data?.state !== 'ai';
      const stage = !human && data.profile?.aguardandoConfirmacao ?
        'Aguardando confirmação' : stages[data?.state] || 'Aguardando mensagem';
      const disabled = saving || stale || !data;
      mode.dataset.active = String(Boolean(active));
      const label = stale ? 'Estado indisponível' : !data ? 'Consultando…' :
        data.enabled ? 'Teste exclusivo • final ' + data.suffix : 'Desativado';
      if (mode.textContent !== label) mode.textContent = label;
      activity.textContent = !data || stale ? '' : !data.enabled ? 'Respostas automáticas pausadas' :
        !data.online ? 'Agente sem conexão' :
        data.connected === false ? 'Agente online • aguardando WhatsApp' : stage;
      toggle.textContent = data?.enabled === false ? 'Retomar teste' : 'Parar agente';
      toggle.classList.toggle('wa-primary', data?.enabled === false);
      toggle.disabled = saving || (!data && !stale) || (stale && data?.enabled === false);
      expand.disabled = !data;
      chat.hidden = !isTestChat();
      if (!data) return;
      status.textContent = stale ? 'Estado indisponível' : human ? stage :
        active ? 'Apitinho' : data.enabled && data.online ? 'Aguardando WhatsApp' : 'Apitinho pausado';
      takeover.textContent = human ? 'Devolver à IA' : 'Assumir';
      takeover.disabled = disabled || (human && !data.enabled);
      block.disabled = disabled;
      block.hidden = data.state === 'blocked';
      values[0].textContent = data.model || '—';
      values[1].textContent = number.format(data.stats?.replies ?? 0);
      values[2].textContent = number.format(data.stats?.tokens ?? 0);
      scope.textContent = 'Só mensagens novas do final ' + data.suffix +
        '. O Apitinho espera 10 segundos para reunir as mensagens. Ao responder pelo CRM, você assume a conversa.';
      summary.textContent = data.summary || 'Ainda não há um resumo desta conversa.';
      const signature = JSON.stringify(data.profile || {});
      if (profileSignature === signature) return;
      profileSignature = signature;
      profile.replaceChildren();
      for (const [key, caption] of Object.entries(profileFields)) {
        const value = String(data.profile?.[key] ?? '').trim();
        if (!value) continue;
        const item = node('div');
        const field = node('dd');
        if (value.length > 100) {
          const full = node('details');
          const disclosure = node('summary', '', 'Ver detalhes');
          disclosure.setAttribute('aria-label', 'Ver detalhes de ' + caption.toLocaleLowerCase('pt-BR'));
          full.append(disclosure, node('p', 'wa-muted', value));
          field.append(full);
        } else {
          field.textContent = value;
        }
        item.append(node('dt', '', caption), field);
        profile.append(item);
      }
    }

    async function update(action) {
      if (signal.aborted || saving || (!action && reading)) return;
      if (action && !['stop', 'resume'].includes(action) && !isTestChat()) return;
      const revision = ++requestNumber;
      saving = Boolean(action);
      reading = !saving;
      if (saving) render();
      try {
        const result = await request(apiFetch, '/apitinho', action ? {
          method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({action})
        } : {signal});
        if (revision !== requestNumber || signal.aborted) return;
        if (result.mode !== 'test' || typeof result.enabled !== 'boolean' || !/^\d{4}$/.test(result.suffix)) {
          throw Error('Configuração de teste indisponível.');
        }
        data = result;
        stale = false;
        warning.textContent = result.lastError ? 'O Apitinho registrou uma falha. Confira a conversa antes de continuar.' : '';
      } catch {
        if (revision !== requestNumber || signal.aborted) return;
        stale = true;
        warning.textContent = action ? 'Não foi possível confirmar a alteração. Verifique o estado do agente.' :
          'Não foi possível consultar o Apitinho. Tentando novamente em instantes.';
      } finally {
        if (revision === requestNumber && !signal.aborted) {
          saving = reading = false;
          nextRefresh = Date.now() + (isTestChat() || !details.hidden ? refreshInterval : stale ? 15_000 : statusInterval);
          render();
        }
      }
    }

    function refresh(force = true) {
      if (force || Date.now() >= nextRefresh) return update();
    }

    function select(id, header) {
      selected = id;
      chat.remove();
      if (header) header.append(chat);
      render();
      if (isTestChat()) void refresh();
    }
    return {panel, select, refresh, isTestChat};
  }

  function openLinkDialog({host, apiFetch, path, conversation, showIcon, signal, initialKind, onSave}) {
    if (signal.aborted || host.querySelector('.wa-link-dialog')) return;
    const dialog = node('dialog', 'wa-link-dialog');
    dialog.setAttribute('aria-labelledby', 'wa-link-title');
    const title = node('h2', '', 'Vincular contato ou empresa');
    title.id = 'wa-link-title';
    const close = iconButton('Fechar vínculos', showIcon('close'), () => dialog.close());
    const heading = node('header', 'wa-link-heading');
    heading.append(title, close);
    const tabs = node('nav', 'wa-link-tabs');
    tabs.setAttribute('aria-label', 'Tipo de cadastro');
    const kindLabels = {contact:'Contato', company:'Empresa'};
    const choices = new Map();
    const fields = node('div', 'wa-link-body');
    const currentLink = node('div', 'wa-link-current');
    const main = node('div', 'wa-link-main');
    fields.append(currentLink, main);
    const footer = node('footer', 'wa-link-footer');
    const feedback = node('p', 'wa-link-feedback');
    feedback.setAttribute('role', 'status');
    const buttons = node('div', 'wa-actions');
    const cancel = button('Cancelar', () => dialog.close());
    const save = button('Salvar vínculos', saveChanges, 'wa-button wa-primary');
    save.disabled = true;
    buttons.append(cancel, save);
    footer.append(feedback, buttons);
    dialog.append(heading, tabs, fields, footer);
    host.append(dialog);

    let kind = initialKind;
    let saving = false;
    let searchController;
    let timer;
    const original = {
      contact: {id:conversation.contactId, name:conversation.contactName || nameOf(conversation)},
      company: {id:conversation.companyId, name:conversation.companyName}
    };
    const pick = Object.fromEntries(Object.entries(kindLabels).map(([key,label]) => [key, button(label, () => showTab(key))]));
    tabs.append(...Object.values(pick));

    function closeDialog() { if (dialog.open) dialog.close(); }
    signal.addEventListener('abort', closeDialog, {once:true});
    dialog.addEventListener('close', () => {
      signal.removeEventListener('abort', closeDialog);
      clearTimeout(timer);
      searchController?.abort();
      dialog.remove();
    }, {once:true});
    dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });

    function renderSelection() {
      const pending = choices.has(kind);
      const selection = pending ? choices.get(kind) : original[kind];
      const row = node('div', 'wa-link-summary');
      const cap = node('span', 'wa-muted', pending ? 'Alteração pendente' : 'Vínculo atual');
      row.append(cap, node('strong', '', selection?.name && (selection.id || pending) ? selection.name : 'Sem vínculo'));
      const actions = node('div', 'wa-actions');
      if (pending) actions.append(button('Desfazer', () => {
        choices.delete(kind);
        renderSelection();
      }));
      const inherited = kind === 'company' && !conversation.directCompanyId && Boolean(original.company.id);
      if (selection?.id && !inherited) actions.append(button('Remover vínculo', () => {
        choices.set(kind, null);
        renderSelection();
      }));
      if (!pending && inherited && selection?.id) row.append(node('span', 'wa-muted', 'Empresa do contato vinculado'));
      currentLink.replaceChildren(row, actions);
      save.disabled = saving || choices.size === 0;
    }

    function showTab(next, focus = true) {
      if (saving) return;
      kind = next;
      feedback.textContent = '';
      for (const [key, tab] of Object.entries(pick)) tab.setAttribute('aria-pressed', String(key === kind));
      renderSelection();
      renderSearch(focus);
    }

    function renderSearch(focus) {
      clearTimeout(timer);
      searchController?.abort();
      const searchingKind = kind;
      const queryLabel = node('label', 'wa-composer-label', 'Buscar ' + kindLabels[kind].toLowerCase());
      const input = node('input');
      input.type = 'search';
      input.maxLength = 100;
      input.placeholder = kind === 'contact' ? 'Nome, telefone ou e-mail' : 'Nome ou cidade';
      queryLabel.append(input);
      const add = button(kind === 'contact' ? 'Criar contato' : 'Criar empresa', renderCreate);
      const tools = node('div', 'wa-link-tools');
      tools.append(queryLabel, add);
      const result = node('div', 'wa-link-results');
      result.append(node('p', 'wa-muted', 'Digite para buscar nos cadastros do CRM.'));
      main.replaceChildren(tools, result);
      if (searchingKind === 'contact' && conversation.phone) {
        const lookup = button('Buscar pelo número da conversa', () => {
          input.value = prettyPhone(conversation.phone);
          queueSearch('', true);
        });
        lookup.classList.add('wa-link-phone-lookup');
        main.insertBefore(lookup, result);
      }
      if (focus) input.focus();
      input.addEventListener('input', () => queueSearch(input.value.trim()));

      function queueSearch(term, byConversation = false) {
        clearTimeout(timer);
        searchController?.abort();
        if (!byConversation && term.length < 2) {
          result.replaceChildren(node('p', 'wa-muted', 'Digite pelo menos dois caracteres.'));
          return;
        }
        timer = setTimeout(async () => {
          const controller = new AbortController();
          searchController = controller;
          result.replaceChildren(node('p', 'wa-muted', 'Buscando cadastros…'));
          try {
            const params = new URLSearchParams({kind:searchingKind, q:term});
            const body = await request(apiFetch, path + '/links?' + params, {signal:controller.signal});
            if (controller.signal.aborted || !dialog.open) return;
            const items = Array.isArray(body.items) ? body.items : [];
            const options = items.map(row => {
              const option = button('', () => {
                choices.set(searchingKind, {id:row.id,name:row.name});
                renderSelection();
                for (const entry of result.querySelectorAll('button')) entry.setAttribute('aria-pressed', String(entry === option));
              }, 'wa-link-option');
              const selection = choices.has(searchingKind) ? choices.get(searchingKind) : original[searchingKind];
              option.setAttribute('aria-pressed', String(selection?.id === row.id));
              const subtitle = [row.phone, row.email, row.companyName, row.city].filter(Boolean).join(' · ');
              option.append(node('strong', '', row.name));
              if (subtitle) option.append(node('span', 'wa-muted', subtitle));
              return option;
            });
            result.replaceChildren(...(options.length ? options : [node('p', 'wa-muted', 'Nenhum cadastro encontrado.')]));
          } catch (error) {
            if (!controller.signal.aborted && dialog.open) result.replaceChildren(node('p', 'wa-muted', error.message));
          }
        }, byConversation ? 0 : 230);
      }
    }

    function renderCreate() {
      clearTimeout(timer);
      searchController?.abort();
      const contact = kind === 'contact';
      const form = node('form', 'wa-link-create');
      const nameLabel = node('label', 'wa-composer-label', contact ? 'Nome do contato' : 'Nome da empresa');
      const name = node('input');
      name.required = true;
      name.maxLength = 200;
      nameLabel.append(name);
      const detailLabel = node('label', 'wa-composer-label', contact ? 'E-mail (opcional)' : 'Cidade (opcional)');
      const detail = node('input');
      detail.type = contact ? 'email' : 'text';
      detail.maxLength = contact ? 254 : 120;
      detailLabel.append(detail);
      form.append(nameLabel, detailLabel);
      if (contact && conversation.phone) {
        form.append(node('p', 'wa-muted', 'Telefone da conversa: ' + prettyPhone(conversation.phone)));
      }
      const actions = node('div', 'wa-actions');
      const apply = node('button', 'wa-button wa-primary', contact ? 'Usar novo contato' : 'Usar nova empresa');
      apply.type = 'submit';
      actions.append(button('Voltar à busca', () => renderSearch(true)), apply);
      form.append(actions);
      form.addEventListener('submit', event => {
        event.preventDefault();
        const value = name.value.trim();
        if (!value) return name.focus();
        choices.set(kind, {name:value, create:true, [contact ? 'email' : 'city']:detail.value.trim()});
        renderSelection();
        renderSearch(false);
        save.focus();
      });
      main.replaceChildren(form);
      name.focus();
    }

    async function saveChanges() {
      if (saving || choices.size === 0) return;
      const data = {};
      for (const [key, value] of choices) {
        if (value?.create) {
          const {create, ...record} = value;
          data[key === 'contact' ? 'createContact' : 'createCompany'] = record;
        } else data[key + 'Id'] = value?.id ?? null;
      }
      saving = true;
      save.disabled = close.disabled = cancel.disabled = true;
      tabs.inert = fields.inert = true;
      feedback.textContent = 'Salvando vínculos…';
      try {
        const body = await request(apiFetch, path + '/links', {
          method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data), signal
        });
        if (!body.conversation) throw Error('Não foi possível atualizar a conversa.');
        if (dialog.open) {
          dialog.close();
          onSave(body.conversation);
        }
      } catch (error) {
        if (dialog.open) feedback.textContent = error.message;
      } finally {
        saving = false;
        save.disabled = close.disabled = cancel.disabled = false;
        tabs.inert = fields.inert = false;
      }
    }

    dialog.showModal();
    showTab(kind);
  }

  function messagePagePath(path, cursor, search) {
    const params = new URLSearchParams({limit: '30'});
    if (cursor) params.set('before', cursor);
    if (search) params.set('q', search);
    return path + '?' + params;
  }

  function messageText(value) {
    const paragraph = node('p', 'wa-message-text');
    const text = String(value ?? '');
    let offset = 0;
    for (const match of text.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"']+/giu)) {
      const bare = match[0].toLowerCase().startsWith('www.');
      if (bare && text[match.index - 1] === '@') continue;
      let label = match[0].replace(/[.,;:!?]+$/g, '');
      while (label.endsWith(')') && label.split(')').length > label.split('(').length) label = label.slice(0, -1);
      let url;
      try {
        url = new URL(bare ? 'https://' + label : label);
      } catch {
        continue;
      }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
      const link = node('a', '', label);
      link.href = url.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      paragraph.append(text.slice(offset, match.index), link);
      offset = match.index + label.length;
    }
    paragraph.append(text.slice(offset));
    return paragraph;
  }

  function fileSize(size) {
    if (size >= 1024 * 1024) return number.format(Math.round(size / 1024 / 1024 * 10) / 10) + ' MB';
    if (size >= 1024) return number.format(Math.round(size / 1024)) + ' KB';
    return number.format(size) + ' bytes';
  }

  function readAttachment(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.addEventListener('load', () => {
        const data = String(reader.result).split(',', 2)[1];
        if (data) resolve({name:file.name, mimeType:file.type, data});
        else reject(Error('Não foi possível ler o documento.'));
      });
      reader.addEventListener('error', () => reject(Error('Não foi possível ler o documento.')));
      reader.readAsDataURL(file);
    });
  }

  function attachmentLine(attachment, path) {
    const details = node('div', 'wa-message-attachment');
    details.append(node('strong', '', attachment.name));
    if (Number.isFinite(attachment.size)) details.append(node('span', 'wa-muted', fileSize(attachment.size)));
    if (path) {
      const download = node('a', 'wa-download', 'Baixar documento');
      download.href = base + path;
      download.download = '';
      details.append(download);
    }
    return details;
  }

  function updateTranscript(line, row) {
    const box = line.querySelector('.wa-transcript');
    if (!box) return;
    const status = row.transcriptStatus;
    const label = {
      pending:'Transcrição na fila',
      processing:'Transcrevendo áudio…',
      unavailable:'Transcrição indisponível'
    }[status];
    box.hidden = status !== 'done' && !label;
    box.replaceChildren();
    if (status === 'done') {
      box.append(node('strong', '', 'Transcrição'), messageText(row.transcriptText || 'Nenhuma fala identificada.'));
    } else if (label) {
      box.append(node('span', 'wa-muted', label));
    }
  }

  function messageLine(row, path) {
    const received = row.direction !== 'outbound';
    const line = node('li', received ? 'wa-message wa-inbound' : 'wa-message wa-outbound');
    if (!received) line.append(node('strong', 'wa-agent-author', row.senderName && row.senderName!=='Autoria não identificada' ? 'Enviado por '+row.senderName : row.isApitinho ? 'Enviado por Apitinho' : 'Autoria não identificada'));
    const audioMessage = row.kind === 'audio' || row.kind === 'voice' || row.audioAvailable;
    if (row.audioAvailable) {
      const audio = node('audio', 'wa-audio');
      const feedback = node('p', 'wa-muted');
      feedback.setAttribute('role', 'status');
      audio.src = base + path + '/messages/' + encodeURIComponent(row.id) + '/audio';
      audio.controls = true;
      audio.preload = 'none';
      audio.setAttribute('aria-label', received ? 'Ouvir áudio recebido' : 'Ouvir áudio enviado');
      audio.addEventListener('error', () => {
        feedback.textContent = 'Não foi possível reproduzir este áudio.';
      });
      line.append(audio, feedback);
    } else if (row.attachment) {
      line.append(attachmentLine(row.attachment, path + '/messages/' + encodeURIComponent(row.id) + '/document'));
      if (row.text) line.append(messageText(row.text));
    } else {
      const unavailable = audioMessage ? 'Áudio indisponível' : row.kind === 'document' ? 'Documento indisponível' : '';
      line.append(messageText(row.text || unavailable || media[row.kind] || 'Mensagem sem texto'));
    }
    if (audioMessage) {
      const transcript = node('section', 'wa-transcript');
      transcript.setAttribute('aria-live', 'polite');
      line.append(transcript);
    }
    const meta = node('div', 'wa-message-meta');
    meta.append(timeElement(row.sentAt, true));
    line.append(meta);
    return line;
  }

  function outgoingLine(row) {
    const line = node('li', 'wa-message wa-outbound wa-send-item');
    line.append(node('strong', 'wa-agent-author', row.senderName && row.senderName!=='Autoria não identificada' ? 'Enviado por '+row.senderName : row.isApitinho ? 'Enviado por Apitinho' : 'Autoria não identificada'));
    line.dataset.status = row.status;
    const meta = node('div', 'wa-message-meta');
    meta.append(node('strong', '', sendStates[row.status] || 'Envio sem confirmação'), timeElement(row.createdAt));
    if (row.attachment) line.append(attachmentLine(row.attachment));
    if (row.text || !row.attachment) line.append(messageText(row.text));
    line.append(meta);
    if (row.status === 'unknown') {
      line.append(node('p', 'wa-muted', 'Confira a conversa no celular antes de enviar novamente.'));
    }
    return line;
  }

  function conversationButton(row, selectedId, open, previousAvatar) {
    const el = button('', () => open(row.id), 'wa-conversation');
    el.setAttribute('aria-pressed', String(String(row.id) === String(selectedId)));
    const name = nameOf(row);
    const avatar = previousAvatar || avatarFor(name, row);
    if (previousAvatar) updateAvatar(avatar, name, row);
    const summary = node('span', 'wa-conversation-summary');
    const head = node('span', 'wa-conversation-head');
    const recent = Date.now() - Date.parse(row.lastMessageAt) < 86_400_000;
    head.append(node('strong', '', name), timeElement(row.lastMessageAt, recent));
    const snippet = node('span', 'wa-conversation-snippet', [
      row.lastDirection === 'outbound' ? 'Enviada' : '',
      row.lastText || media[row.lastKind] || (row.lastDirection ? 'Mensagem sem texto' : 'Conversa iniciada')
    ].filter(Boolean).join(' · '));
    summary.append(head, snippet);
    el.append(avatar, summary);
    return el;
  }

  function mount(host, {apiFetch, openContact, openCompany, openDeal, openTask, getIcon = () => '', whatsAppIcon = '', initialThreadId, initialPhone} = {}) {
    const root = node('div', 'wa-workspace');
    const current = () => root.isConnected && root.parentNode === host;
    const connection = node('section', 'wa-panel wa-connection');
    const workspaceHead = node('header', 'wa-workspace-head');
    const title = node('div', 'wa-title');
    const titleIcon = node('span', 'wa-title-icon');
    titleIcon.innerHTML = whatsAppIcon;
    const titleCopy = node('div', 'wa-title-copy');
    titleCopy.append(node('h1', '', 'WhatsApp + CRM Comercial'),
      node('p', '', 'Converse com clientes e acompanhe as oportunidades.'));
    title.append(titleIcon, titleCopy);
    workspaceHead.append(title, connection);
    const connectionHead = node('div', 'wa-panel-head');
    const connectionCopy = node('div');
    const status = node('p', 'wa-status', 'Consultando conexão…');
    status.dataset.state = 'unknown';
    status.setAttribute('role', 'status');
    const connectionTitle = node('h2');
    const accountLabel = document.createTextNode('Conexão do WhatsApp');
    const provider = node('span', 'wa-provider', 'Evolution');
    provider.hidden = true;
    connectionTitle.append(accountLabel, provider);
    connectionCopy.append(connectionTitle, status);
    const connectionActions = node('div', 'wa-actions');
    const pair = button('Gerar QR Code', startPairing, 'wa-button wa-primary');
    pair.hidden = pair.disabled = true;
    const connectionRefresh = button('', () => readConnection());
    const refreshLabel = document.createTextNode('Verificar conexão');
    connectionRefresh.append(refreshLabel);
    prependIcon(connectionRefresh, getIcon('refresh'));
    connectionActions.append(pair, connectionRefresh);
    connectionHead.append(connectionCopy, connectionActions);
    const pairing = node('div', 'wa-pairing');
    connection.append(connectionHead, pairing);

    const layout = node('div', 'wa-layout');
    const inbox = node('section', 'wa-panel wa-inbox');
    const inboxHead = node('div', 'wa-panel-head');
    const update = iconButton('Atualizar conversas', getIcon('refresh'), async () => {
      await Promise.all([loadConversations(), refreshSelectedThread?.()]);
    });
    const inboxActions = node('div', 'wa-actions');
    const newChat = button('Nova conversa', () => {
      createForm.hidden = !createForm.hidden;
      newChat.setAttribute('aria-expanded', String(!createForm.hidden));
      if (!createForm.hidden) phone.focus();
    }, 'wa-button wa-primary');
    prependIcon(newChat, whatsAppIcon);
    newChat.setAttribute('aria-expanded', 'false');
    newChat.disabled = true;
    inboxActions.append(update, newChat);
    const inboxTitle = node('div', 'wa-inbox-title');
    const inboxCount = node('span', 'wa-inbox-count');
    inboxCount.hidden = true;
    inboxTitle.append(node('h2', '', 'Conversas'), inboxCount);
    inboxHead.append(inboxTitle, inboxActions);
    const createForm = node('form', 'wa-new-chat');
    const phoneLabel = node('label', 'wa-composer-label', 'Número com DDI');
    const phone = node('input');
    phone.type = 'tel';
    phone.name = 'phone';
    phone.autocomplete = 'tel';
    phone.placeholder = '+55 11 99999-0000';
    phone.maxLength = 35;
    phone.required = true;
    phoneLabel.append(phone);
    const open = node('button', 'wa-button', 'Abrir conversa');
    open.type = 'submit';
    const newChatFeedback = node('p', 'wa-muted');
    newChatFeedback.setAttribute('role', 'status');
    createForm.append(phoneLabel, open, newChatFeedback);
    createForm.hidden = true;
    const prefill = !initialThreadId && /^\+?[1-9]\d{7,14}$/.test(initialPhone || '');
    if (prefill) {
      phone.value = prettyPhone(initialPhone);
      newChat.setAttribute('aria-expanded', 'true');
      createForm.hidden = false;
      newChatFeedback.textContent = 'Confira o número antes de abrir a conversa.';
    }
    createForm.addEventListener('submit', createConversation);
    const searchLabel = node('label', 'wa-search');
    const search = node('input');
    search.type = 'search';
    search.maxLength = 100;
    search.placeholder = 'Buscar por nome ou número';
    search.setAttribute('aria-label', 'Buscar conversas por nome ou número');
    const searchIcon = node('span', 'wa-search-icon');
    searchIcon.innerHTML = getIcon('search');
    searchLabel.append(searchIcon, search);
    const inboxStatus = node('p', 'wa-muted', 'Buscando conversas…');
    inboxStatus.setAttribute('role', 'status');
    const inboxItems = node('div', 'wa-conversations');
    const moreConversations = button('Carregar mais conversas', () => loadConversations(true));
    moreConversations.hidden = true;
    const views = node('div','wa-views');
    let view = 'all', folderId = '';
    for (const [id,label] of [['all','Histórico'],['inbox','Atendimento'],['campaign','Campanha']]) {
      const tab = button(label, () => {
        if (view === id && !folderId) return;
        folderId=picker.value=''; editFolder.hidden=true;
        view = id;
        for (const el of views.children) el.setAttribute('aria-pressed',String(el === tab));
        resetList();
      });
      tab.setAttribute('aria-pressed',String(view === id));
      views.append(tab);
    }
    const foldersBar=node('div','wa-folders');
    const picker=node('select');
    picker.setAttribute('aria-label','Filtrar por grupo de conversas');
    picker.append(new Option('Todos os grupos',''));
    let folders=[], foldersVersion=0;
    const editFolder=button('Editar',()=>editGroup(folders.find(g=>String(g.id)===folderId)));
    editFolder.hidden=true;
    const createFolder=button('+ Criar grupo',()=>editGroup());
    foldersBar.append(picker,editFolder,createFolder);
    inbox.append(inboxHead, createForm, searchLabel, views,foldersBar, inboxStatus, inboxItems, moreConversations);
    function chooseFolder(){
      folderId=picker.value;view='all';editFolder.hidden=!folderId;
      for(const el of views.children)el.setAttribute('aria-pressed',String(!folderId&&el===views.firstChild));
      search.value=searchTerm='';
      resetList();
    }
    picker.onchange=chooseFolder;
    async function refreshFolders(target){
      try{
        const version=++foldersVersion;
        const incoming=(await request(apiFetch,'/folders',{signal:workspace.signal})).folders;
        if(version!==foldersVersion)return;
        folders=incoming;
        picker.replaceChildren(new Option('Todos os grupos',''),...folders.map(g=>new Option(g.name+' ('+g.members.length+')',g.id)));
        picker.value=target===undefined?folderId:String(target);
        if(target!==undefined)chooseFolder();
      }catch{picker.replaceChildren(new Option('Grupos indisponíveis',''));}
    }
    function editGroup(group){
      const dialog=node('dialog','wa-folder-editor');
      const title=node('h2','',group?'Editar grupo':'Criar grupo');
      const label=node('label','','Nome do grupo');
      const name=node('input');name.maxLength=60;name.placeholder='Ex.: Propostas em aberto';name.value=group?.name||'';
      label.append(name);
      const find=node('input');find.type='search';find.placeholder='Buscar conversa por nome ou número';find.setAttribute('aria-label',find.placeholder);
      const list=node('div','wa-folder-list'), count=node('strong'),error=node('p','wa-folder-error');
      error.setAttribute('role','alert');
      const chosen=new Set(group?.members||[]);
      function total(){count.textContent=chosen.size+' selecionada'+(chosen.size===1?'':'s');}
      total();
      let ticket=0, timer;
      async function load(cursor){
        const n=++ticket;
        if(!cursor)list.replaceChildren();
        try{
          const r=await request(apiFetch,messagePagePath('/conversations',cursor||null,find.value.trim())+'&view=all',{signal:workspace.signal});
          if(n!==ticket||!dialog.open)return;
          list.querySelector('button')?.remove();
          for(const row of r.items){
            const line=node('label'),box=node('input'),id=Number(row.id);
            box.type='checkbox';box.checked=chosen.has(id);
            box.onchange=()=>{if(box.checked)chosen.add(id);else chosen.delete(id);total();};
            const info=node('span','',nameOf(row));info.append(node('small','',prettyPhone(row.phone||'')));
            line.append(box,info);list.append(line);
          }
          if(r.nextCursor)list.append(button('Carregar mais',()=>load(r.nextCursor)));
          if(!list.childElementCount)list.textContent='Nenhuma conversa encontrada.';
        }catch(e){if(n===ticket)error.textContent=e.message;}
      }
      find.oninput=()=>{ticket++;clearTimeout(timer);timer=setTimeout(()=>load(),250);};
      const actions=node('div','wa-folder-actions');
      const save=button('Salvar grupo',()=>submit(false),'wa-button wa-folder-save');
      const remove=button('Excluir grupo',()=>submit(true));
      async function submit(deleting){
        if(!deleting&&!name.value.trim()){name.focus();error.textContent='Informe o nome do grupo.';return;}
        if(deleting&&!confirm('Excluir apenas o grupo? Todas as conversas continuarão no histórico.'))return;
        save.disabled=remove.disabled=true;
        try{
          const result=await request(apiFetch,'/folders',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({id:group?.id,revision:group?.revision,name:name.value.trim(),members:[...chosen],remove:deleting})});
          dialog.close();await refreshFolders(deleting?'':result.id);
        }catch(e){error.textContent=e.message;save.disabled=remove.disabled=false;}
      }
      if(group)actions.append(remove);
      actions.append(button('Cancelar',()=>dialog.close()),save);
      dialog.append(title,node('p','wa-muted','Organize conversas só para você. Ninguém recebe mensagens ou notificações.'),label,find,count,list,error,actions);
      root.append(dialog);dialog.onclose=()=>{clearTimeout(timer);dialog.remove();};dialog.showModal();void load();
    }
    const thread = node('section', 'wa-panel wa-thread');
    const threadContent = node('div', 'wa-thread-content');
    const back = button('Voltar às conversas', closeConversation, 'wa-button wa-back');
    thread.append(back, threadContent);
    const context = node('aside', 'wa-panel wa-context');
    context.setAttribute('aria-label', 'Detalhes da conversa');
    context.hidden = true;
    const contextClose = iconButton('Fechar detalhes', getIcon('close'), () => showContext(false),
      'wa-button wa-icon-button wa-context-close');
    const contextTabs = node('nav', 'wa-context-tabs');
    contextTabs.setAttribute('aria-label', 'Seções da conversa');
    const contextBody = node('div', 'wa-context-body');
    context.append(contextClose, contextTabs, contextBody);
    layout.append(inbox, thread, context);
    const workspace = new AbortController();
    const apitinho = createApitinho(apiFetch, getIcon, workspace.signal);
    const reviewsPanel=node('section','wa-panel wa-reviews');
    reviewsPanel.hidden=true;
    reviewsPanel.setAttribute('aria-label','Revisões de respostas');
    const reviewsStatus=node('p','wa-muted');reviewsStatus.setAttribute('role','status');
    const reviewsList=node('div','wa-reviews-list');
    const reviewReasons={unresolved_identity:'Identidade do WhatsApp não identificada',
      ambiguous_proposal:'Proposta não identificada com segurança',conditional_response:'Resposta precisa de análise'};
    const reviewsButton=button('Revisões pendentes',async()=>{
      reviewsPanel.hidden=!reviewsPanel.hidden;
      if(reviewsPanel.hidden)return;
      reviewsButton.disabled=true;reviewsList.replaceChildren();reviewsStatus.textContent='Carregando revisões…';
      try {
        const data=await request(apiFetch,'/reviews',{signal:workspace.signal});
        if(!Array.isArray(data.items))throw Error('Não foi possível carregar as revisões.');
        reviewsStatus.textContent=data.items.length ? 'Confira a conversa antes de marcar como tratada. Exibindo até 100 revisões.' : 'Nenhuma revisão pendente.';
        for(const item of data.items){
          const card=node('article','wa-review-card');
          card.append(node('strong','',item.name||'Conversa do WhatsApp'),
            node('p','wa-muted',reviewReasons[item.reason]||'Resposta precisa de análise'),
            node('p','',item.text||'Mensagem sem texto'),timeElement(item.sentAt));
          const actions=node('div','wa-actions');
          actions.append(button('Abrir conversa',()=>{reviewsPanel.hidden=true;void openConversation(item.conversationId);}));
          const resolve=button('Marcar como tratada',async()=>{
            resolve.disabled=true;
            try {await request(apiFetch,'/reviews',{method:'POST',headers:{'Content-Type':'application/json'},
              body:JSON.stringify({messageId:item.messageId}),signal:workspace.signal});card.remove();
              if(!reviewsList.childElementCount)reviewsStatus.textContent='Nenhuma revisão pendente nesta lista.';
            } catch(error){reviewsStatus.textContent=error.message;resolve.disabled=false;}
          });
          actions.append(resolve);card.append(actions);reviewsList.append(card);
        }
      } catch(error){if(!workspace.signal.aborted)reviewsStatus.textContent=error.message;}
      finally{reviewsButton.disabled=false;}
    });
    connectionActions.append(reviewsButton);
    reviewsPanel.append(node('h2','','Revisões de respostas'),reviewsStatus,reviewsList);
    const mobileControls = node('details', 'wa-mobile-controls');
    const mobileControlsSummary = node('summary', 'wa-mobile-controls-summary');
    const mobileConnection = node('span', 'wa-mobile-status', 'WhatsApp: consultando');
    const mobileAgent = node('span', 'wa-mobile-status', 'IA: consultando');
    mobileControlsSummary.append(node('strong', '', 'Controles'), mobileConnection, mobileAgent);
    mobileControls.append(mobileControlsSummary, workspaceHead, apitinho.panel);
    root.append(mobileControls, reviewsPanel, layout);
    host.replaceChildren(root);

    let conversations = [];
    let conversationCursor;
    let loadedConversationPages = false;
    let conversationRequest;
    let searchTimer;
    let searchTerm = '';
    let nextInboxRefresh = 0;
    let nextConnectionRefresh = 0;
    let selectedId;
    const mobileChat = window.matchMedia('(max-width: 760px)');
    mobileControls.open = !mobileChat.matches;
    function syncMobileChat() {
      document.body.classList.toggle('m-chat-open', mobileChat.matches && Boolean(selectedId));
    }
    mobileChat.addEventListener('change', () => {
      mobileControls.open = !mobileChat.matches;
      syncMobileChat();
    }, {signal: workspace.signal});
    let threadRequest;
    let refreshSelectedThread;
    let updateSelectedComposer;
    const drafts = new Map();
    let linksRevision = 0;
    let pairUntil = 0;
    let pollTimer;
    let expiryTimer;
    let connectionBusy = false;
    let connectionState;
    let connectionAvailable = false;
    let commercialPaused = false;
    let creatingConversation = false;
    let refreshTimer;
    let refreshing = false;
    let lastActivity = Date.now();
    const idle = () => Date.now() - lastActivity >= idleAfter;
    let initialSelection = !initialThreadId && !prefill;
    let contextToggle;
    void refreshFolders();

    const observer = new MutationObserver(() => {
      if (current()) return;
      observer.disconnect();
      statusObserver.disconnect();
      document.body.classList.remove('m-chat-open');
      workspace.abort();
      conversationRequest?.abort();
      threadRequest?.abort();
      clearTimeout(refreshTimer);
      clearTimeout(searchTimer);
      clearTimeout(pollTimer);
      clearTimeout(expiryTimer);
    });
    observer.observe(host, {childList: true});
    const syncControlStatus = () => {
      mobileConnection.textContent = 'WhatsApp: ' + (status.textContent || 'consultando');
      mobileConnection.dataset.state = status.dataset.state || 'unknown';
      const mode = apitinho.panel.querySelector('.wa-agent-mode');
      mobileAgent.textContent = 'IA: ' + (mode?.textContent || 'consultando');
    };
    const statusObserver = new MutationObserver(syncControlStatus);
    statusObserver.observe(connection, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-state']});
    statusObserver.observe(apitinho.panel, {subtree: true, childList: true, characterData: true});
    syncControlStatus();

    function scheduleRefresh(delay) {
      clearTimeout(refreshTimer);
      if (!current() || document.hidden || refreshing) return;
      refreshTimer = setTimeout(async () => {
        if (!current() || document.hidden) return;
        refreshing = true;
        const now = Date.now();
        void apitinho.refresh(false);
        const work = [refreshSelectedThread?.(false)];
        if (now >= nextInboxRefresh) work.push(loadConversations());
        if (now >= nextConnectionRefresh) work.push(readConnection());
        try {
          await Promise.allSettled(work);
        } finally {
          refreshing = false;
          scheduleRefresh(idle() ? idleRefreshInterval : refreshInterval);
        }
      }, delay);
    }

    // While the inbox is open but unattended, slow down reads only. Pairing and
    // pending sends have separate timers, independent of this screen refresh.
    function recordActivity() {
      const wake = idle();
      lastActivity = Date.now();
      if (wake && !document.hidden) {
        nextInboxRefresh = 0;
        scheduleRefresh(0);
      }
    }
    for (const type of ['pointerdown', 'keydown', 'input', 'wheel']) {
      root.addEventListener(type, recordActivity, {passive:true, signal:workspace.signal});
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        lastActivity = Date.now();
        void apitinho.refresh();
      }
      nextInboxRefresh = nextConnectionRefresh = 0;
      scheduleRefresh(0);
    }, {signal:workspace.signal});
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape' && layout.classList.contains('show-context')) {
        event.preventDefault();
        showContext(false);
      }
    });

    search.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        const value = search.value.trim();
        if (searchTerm === value) return;
        searchTerm = value;
        resetList();
      }, 250);
    });

    function resetList() {
        conversationRequest?.abort();
        conversations = [];
        loadedConversationPages = false;
        conversationCursor = null;
        renderConversations();
        inboxStatus.textContent = 'Buscando conversas…';
        void loadConversations();
    }

    function canSend() {
      return !commercialPaused && connectionAvailable && connectionState === 'connected';
    }

    function updateSendingAvailability() {
      newChat.disabled = phone.disabled = open.disabled = !canSend() || creatingConversation;
      if (prefill && !createForm.hidden && !creatingConversation) {
        newChatFeedback.textContent = commercialPaused ? 'WhatsApp comercial em pausa. O envio está bloqueado.' :
          canSend() ? 'Confira o número antes de abrir a conversa.' : 'Aguardando a conexão do WhatsApp comercial.';
      }
      updateSelectedComposer?.();
    }

    async function createConversation(event) {
      event.preventDefault();
      if (!current() || !canSend() || creatingConversation) return;
      const value = phone.value.trim();
      const digits = value.replace(/\D/g, '');
      if (!/^\+?[0-9 .()-]+$/.test(value) || !/^[1-9]\d{7,14}$/.test(digits)) {
        newChatFeedback.textContent = 'Informe o número com DDI e DDD.';
        return;
      }
      creatingConversation = true;
      updateSendingAvailability();
      newChatFeedback.textContent = 'Abrindo conversa…';
      try {
        const result = await request(apiFetch, '/conversations', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({phone: digits})
        });
        if (!current()) return;
        if (!result.id) throw Error('Não foi possível abrir a conversa.');
        createForm.hidden = true;
        newChat.setAttribute('aria-expanded', 'false');
        phone.value = '';
        newChatFeedback.textContent = '';
        await Promise.all([openConversation(result.id), loadConversations()]);
      } catch (error) {
        if (current()) newChatFeedback.textContent = error.message;
      } finally {
        creatingConversation = false;
        if (current()) updateSendingAvailability();
      }
    }

    function renderPairing(body, commercial) {
      const expires = Math.min(Date.parse(body.qrExpiresAt), pairUntil);
      const validQr = body.state === 'pairing' && typeof body.qr === 'string' && body.qr.length <= 262_168 &&
        /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(body.qr) && expires > Date.now();
      if (!validQr) {
        pairing.replaceChildren(node('p', 'wa-muted', commercial ?
          'Aguardando o QR Code da Evolution…' : 'Aguardando o QR Code da VPS…'));
        return;
      }
      // Keep the same image on screen while polling so the phone can finish scanning it.
      let countdown = pairing.querySelector('.wa-qr-countdown');
      if (!countdown || pairing.querySelector('img')?.src !== body.qr) {
        const img = node('img', 'wa-qr');
        img.alt = 'QR Code de pareamento do WhatsApp';
        img.src = body.qr;
        const copy = node('div', 'wa-qr-copy');
        countdown = node('p', 'wa-muted wa-qr-countdown');
        copy.append(node('strong', '', commercial ? 'Use apenas o WhatsApp comercial de final ' + commercial :
          'Escaneie o QR Code no WhatsApp'),
          node('p', '', 'No celular, abra Aparelhos conectados, toque em Conectar um aparelho e escaneie o código.'),
          countdown);
        pairing.replaceChildren(img, copy);
      }
      function tick() {
        if (!current()) return;
        const remaining = expires - Date.now();
        if (remaining <= 0) {
          pairing.replaceChildren(node('p', 'wa-muted', Date.now() < pairUntil ?
            'Aguardando um novo QR Code…' : 'Pareamento expirado. Gere um novo QR Code para conectar.'));
          if (commercial && !connectionBusy) pair.disabled = false;
          return;
        }
        countdown.textContent = 'QR Code expira em ' + Math.ceil(remaining / 1000) + ' s';
        expiryTimer = setTimeout(tick, Math.min(1000, remaining));
      }
      tick();
    }

    function renderConnection(body) {
      clearTimeout(pollTimer);
      clearTimeout(expiryTimer);
      const evolution = body.provider === 'evolution';
      const commercial = evolution && /^\d{4}$/.test(body.commercialSuffix) ? String(body.commercialSuffix) : '';
      const digits = String(body.connectedPhone || '').replace(/\D/g, '');
      const wrongAccount = body.wrongAccount === true || (commercial && digits && !digits.endsWith(commercial));
      commercialPaused = body.paused === true || body.state === 'paused';
      provider.hidden = !evolution;
      accountLabel.textContent = evolution ? 'WhatsApp comercial' : 'Conexão do WhatsApp';
      refreshLabel.textContent = evolution ? 'Atualizar status' : 'Verificar conexão';
      connectionAvailable = body.available !== false && !wrongAccount && (!evolution || Boolean(commercial));
      const state = connectionAvailable ? body.state : 'error';
      connectionState = state;
      status.dataset.state = state || 'unknown';
      status.textContent = [wrongAccount ? 'Conta incorreta' : states[state] || 'Conexão indisponível',
        commercial ? 'Final ' + commercial : prettyPhone(body.connectedPhone),
        commercialPaused && 'Envios pausados']
        .filter(Boolean).join(' · ');
      updateSendingAvailability();
      const now = Date.now();
      // Pausar a saída comercial mantém o pareamento da Evolution disponível para receber mensagens.
      pair.hidden = !connectionAvailable || state === 'connected' || state === 'paused' ||
        (commercialPaused && !commercial);
      if (pair.hidden) {
        pairUntil = 0;
        pairing.replaceChildren();
        if (wrongAccount) pairing.append(node('p', 'wa-account-warning',
          'Outra conta foi detectada. Envios e pareamento bloqueados. Confira o número com a equipe responsável.'));
        else if (commercialPaused && state === 'connected') pairing.append(node('p', 'wa-muted',
          'Aparelho conectado. Os envios pelo CRM continuam bloqueados.'));
        return;
      }
      if (state === 'pairing' && (body.pairRequestedAt || !pairUntil)) {
        const requested = Date.parse(body.pairRequestedAt || body.updatedAt);
        if (Number.isFinite(requested)) {
          const until = Math.min(requested + pairWindow, now + pairWindow);
          pairUntil = evolution ? until : Math.max(pairUntil, until);
        }
      }
      if (pairUntil > now) {
        renderPairing(body, commercial);
        pollTimer = setTimeout(() => { if (current()) void readConnection(); }, Math.min(2500, pairUntil - now));
      } else {
        pairing.replaceChildren();
        if (pairUntil) pairing.append(node('p', 'wa-muted', 'Pareamento expirado. Gere um novo QR Code para conectar.'));
        else if (commercial) pairing.append(node('p', 'wa-muted',
          'Gere o QR Code e escaneie com o WhatsApp de final ' + commercial + '. Você tem até 2 minutos para conectar.'));
      }
    }

    async function connectionAction(path, options) {
      if (connectionBusy || !current()) return;
      connectionBusy = true;
      connectionRefresh.disabled = pair.disabled = true;
      try {
        const body = await request(apiFetch, path, {...options, signal:workspace.signal});
        if (current()) renderConnection(body);
      } catch (error) {
        if (!current()) return;
        if (options?.method === 'POST') pairUntil = 0;
        clearTimeout(pollTimer);
        clearTimeout(expiryTimer);
        status.dataset.state = 'error';
        status.textContent = error.message;
        connectionState = 'error';
        connectionAvailable = false;
        updateSendingAvailability();
        pairing.replaceChildren();
        if (Date.now() < pairUntil) {
          pollTimer = setTimeout(() => { if (current()) void readConnection(); }, 2800);
        }
      } finally {
        connectionBusy = false;
        if (current()) {
          connectionRefresh.disabled = false;
          pair.disabled = pair.hidden || !connectionAvailable ||
            (provider.hidden ? Date.now() < pairUntil : Boolean(pairing.querySelector('.wa-qr')));
        }
      }
    }

    function readConnection() {
      nextConnectionRefresh = Date.now() + (connectionState === 'connected' ? statusInterval : 15_000);
      return connectionAction('/connection');
    }

    async function startPairing() {
      if (connectionBusy || pair.hidden || pair.disabled || !connectionAvailable || connectionState === 'connected') return;
      clearTimeout(pollTimer);
      pairUntil = Date.now() + pairWindow;
      status.textContent = 'Solicitando QR Code…';
      await connectionAction('/pair', {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'
      });
    }

    function renderConversations() {
      const focused = inboxItems.contains(document.activeElement) ? document.activeElement.dataset.threadId : '';
      const top = inboxItems.scrollTop;
      const items=[];
      const avatars = new Map(Array.from(inboxItems.querySelectorAll('[data-thread-id]'), item =>
        [item.dataset.threadId, item.querySelector('.wa-avatar')]));
      for(const row of conversations){
        const item=conversationButton(row,selectedId,openConversation,avatars.get(String(row.id)));
        item.dataset.threadId=row.id;
        if(String(row.id)===focused)item.dataset.restoreFocus='true';
        items.push(item);
      }
      inboxItems.replaceChildren(...items);
      inboxItems.querySelector('[data-restore-focus]')?.focus({preventScroll:true});
      inboxItems.scrollTop = top;
      moreConversations.hidden = !conversationCursor;
      inboxCount.hidden = conversations.length === 0;
      inboxCount.textContent = number.format(conversations.length) + (conversationCursor ? '+' : '');
    }

    async function loadConversations(append = false) {
      if (conversationRequest && !conversationRequest.signal.aborted) return;
      nextInboxRefresh = Date.now() + 15_000;
      const controller = new AbortController();
      conversationRequest = controller;
      const revision = linksRevision;
      update.disabled = moreConversations.disabled = true;
      try {
        const {items, nextCursor} = await request(apiFetch,
          messagePagePath('/conversations', append ? conversationCursor : null, searchTerm) + '&view=' + view + (folderId?'&folder='+encodeURIComponent(folderId):''),
          {signal:controller.signal});
        if (!current() || controller.signal.aborted || revision !== linksRevision) return;
        if (!Array.isArray(items)) throw Error('As conversas estão indisponíveis.');
        const merged = append || loadedConversationPages ? [...conversations, ...items] : items;
        const result = [...new Map(merged.map(row => [row.id, row])).values()]
          .sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt) || b.id - a.id);
        const previousCursor = conversationCursor;
        if (append || !loadedConversationPages) conversationCursor = nextCursor || null;
        if (append) loadedConversationPages = true;
        if (previousCursor !== conversationCursor || JSON.stringify(result) !== JSON.stringify(conversations)) {
          conversations = result;
          renderConversations();
        }
        inboxStatus.textContent = conversations.length ? '' :
          searchTerm ? 'Nenhuma conversa encontrada.' : 'Nenhuma conversa.';
        if (initialSelection && conversations.length && !selectedId) {
          initialSelection = false;
          if (!mobileChat.matches && root.clientWidth >= 640 && !searchTerm) void openConversation(conversations[0].id, false);
        }
      } catch (error) {
        if (current() && !controller.signal.aborted) inboxStatus.textContent = error.message;
      } finally {
        if (conversationRequest === controller) {
          conversationRequest = undefined;
          update.disabled = moreConversations.disabled = false;
        }
      }
    }

    function closeConversation() {
      const row = inboxItems.querySelector('[aria-pressed="true"]');
      apitinho.select(null);
      threadRequest?.abort();
      selectedId = null;
      syncMobileChat();
      refreshSelectedThread = updateSelectedComposer = undefined;
      layout.removeAttribute('data-thread');
      showContext(false, false);
      layout.classList.remove('has-context');
      context.hidden = true;
      contextTabs.replaceChildren();
      contextBody.replaceChildren();
      row?.setAttribute('aria-pressed', 'false');
      threadContent.replaceChildren(node('p', 'wa-thread-empty', 'Selecione uma conversa.'));
      (row || update).focus();
    }

    function showContext(visible, restoreFocus = true) {
      const wasVisible = layout.classList.contains('show-context');
      layout.classList.toggle('show-context', visible);
      contextToggle?.setAttribute('aria-expanded', String(visible));
      if (visible) contextClose.focus();
      else if (wasVisible && restoreFocus) contextToggle?.focus();
    }

    async function openConversation(id, focus = true) {
      id = String(id);
      if (id === selectedId) return;
      threadRequest?.abort();
      const controller = new AbortController();
      threadRequest = controller;
      selectedId = id;
      syncMobileChat();
      const path = '/conversations/' + encodeURIComponent(id);
      const active = () => current() && !controller.signal.aborted;
      const draft = drafts.get(id) || {text: '', attachment: null, requestId: null, sending: false, feedback: '', lastId: null};
      drafts.set(id, draft);
      layout.dataset.thread = 'open';
      showContext(false, false);
      context.hidden = false;
      layout.classList.add('has-context');
      contextBody.replaceChildren(node('p', 'wa-context-empty', 'Carregando detalhes…'));
      renderConversations();
      const heading = node('h2', '', 'Conversa');
      heading.tabIndex = -1;
      const header = node('div', 'wa-panel-head');
      const chatLabel = node('div', 'wa-chat-identity');
      const chatAvatar = avatarFor('');
      const chatCopy = node('div');
      const contactDetails = node('div');
      chatCopy.append(heading, contactDetails);
      chatLabel.append(chatAvatar, chatCopy);
      const actions = node('div', 'wa-actions');
      const refresh = iconButton('Atualizar mensagens', getIcon('refresh'), () => Promise.all([readConnection(), refreshThread(), apitinho.refresh()]));
      const contact = iconButton('Abrir contato', getIcon('users'), () => openContact?.(conversation?.contactId));
      contact.hidden = true;
      const manageLink = iconButton('Vincular contato ou empresa', getIcon('building'), () => editLinks('contact'));
      manageLink.disabled = true;
      contextToggle = iconButton('Detalhes da conversa', getIcon('panel'), () => showContext(!layout.classList.contains('show-context')),
        'wa-button wa-icon-button wa-context-toggle');
      context.id = 'wa-conversation-context';
      contextToggle.setAttribute('aria-controls', context.id);
      contextToggle.setAttribute('aria-expanded', 'false');
      actions.append(contact, manageLink, refresh, contextToggle);
      header.append(chatLabel, actions);
      apitinho.select(id, header);
      const state = node('p', 'wa-muted', 'Carregando mensagens…');
      state.setAttribute('role', 'status');
      const list = node('ol', 'wa-messages');
      list.setAttribute('aria-label', 'Mensagens da conversa');
      const form = node('form', 'wa-composer');
      const toolbar = node('div', 'wa-compose-toolbar');
      const composerTools = node('div', 'wa-compose-tools');
      const channel = node('div', 'wa-compose-channel');
      const channelIcon = node('span');
      channelIcon.innerHTML = whatsAppIcon;
      channel.append(channelIcon, node('span', '', 'Responder via WhatsApp'));
      const label = node('label', 'wa-composer-label');
      const input = node('textarea');
      input.name = 'whatsapp-message';
      input.required = true;
      input.maxLength = maxMessageLength;
      input.rows = 2;
      input.placeholder = 'Digite sua mensagem';
      input.setAttribute('aria-label', 'Mensagem');
      input.value = draft.text;
      input.addEventListener('input', () => {
        draft.text = input.value;
        changeDraft();
      });
      input.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        if (!send.disabled) form.requestSubmit();
      });
      label.append(input);
      const fileInput = node('input');
      fileInput.type = 'file';
      fileInput.accept = documentExtensions.map(extension => '.' + extension).join(',');
      fileInput.hidden = true;
      const attach = button('📎', () => fileInput.click(), 'wa-button wa-icon-button wa-composer-icon');
      attach.setAttribute('aria-label', 'Anexar documento');
      attach.title = 'Anexar documento de até 2 MB';
      const fileCard = node('div', 'wa-selected-file');
      const fileCaption = node('div', 'wa-selected-file-caption');
      const fileName = node('strong');
      const fileDetails = node('span', 'wa-muted');
      fileCaption.append(fileName, fileDetails);
      const remove = button('Remover anexo', () => {
        draft.attachment = null;
        changeDraft();
        attach.focus();
      });
      fileCard.append(fileCaption, remove);
      fileCard.hidden = true;
      fileInput.addEventListener('change', () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        if (file.size > documentLimit || file.size < 1) {
          draft.feedback = 'Selecione um documento de até 2 MB que não esteja vazio.';
          updateComposer();
          return;
        }
        if (!documentExtensions.includes(file.name.split('.').at(-1)?.toLowerCase()) || !file.name.includes('.')) {
          draft.feedback = 'Selecione um PDF, TXT, CSV, arquivo do Office, JPEG ou PNG.';
          updateComposer();
          return;
        }
        draft.attachment = file;
        changeDraft();
      });
      const emojiBox = node('div', 'wa-emoji');
      const emojiPicker = node('div', 'wa-emoji-picker');
      emojiPicker.id = 'wa-composer-emojis';
      emojiPicker.hidden = true;
      emojiPicker.setAttribute('role', 'group');
      emojiPicker.setAttribute('aria-label', 'Emojis');
      const emojiToggle = button('☺', () => setEmojiOpen(emojiPicker.hidden), 'wa-button wa-icon-button wa-composer-icon');
      emojiToggle.setAttribute('aria-label', 'Inserir emoji');
      emojiToggle.setAttribute('aria-expanded', 'false');
      emojiToggle.setAttribute('aria-controls', emojiPicker.id);
      emojiToggle.title = 'Inserir emoji';
      for (const value of emojis) {
        const choice = button(value, () => {
          const start = input.selectionStart;
          const end = input.selectionEnd;
          if (input.value.length - (end - start) + value.length <= maxMessageLength) {
            input.setRangeText(value, start, end, 'end');
            draft.text = input.value;
            changeDraft();
          }
          setEmojiOpen(false);
          input.focus();
        }, 'wa-emoji-option');
        choice.setAttribute('aria-label', 'Inserir ' + value);
        emojiPicker.append(choice);
      }
      emojiBox.append(emojiToggle, emojiPicker);
      emojiBox.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !emojiPicker.hidden) {
          event.preventDefault();
          setEmojiOpen(false);
          emojiToggle.focus();
        }
      });
      document.addEventListener('pointerdown', event => {
        if (!emojiBox.contains(event.target)) setEmojiOpen(false);
      }, {signal:controller.signal});
      composerTools.append(attach, emojiBox, fileInput);
      toolbar.append(composerTools, channel);
      const composeActions = node('div', 'wa-compose-row');
      const feedback = node('p', 'wa-muted');
      feedback.setAttribute('role', 'status');
      const send = node('button', 'wa-button wa-primary wa-icon-button');
      send.innerHTML = getIcon('send');
      send.setAttribute('aria-label', 'Enviar mensagem');
      send.title = 'Enviar mensagem';
      send.type = 'submit';
      composeActions.append(label, send);
      form.append(toolbar, fileCard, composeActions, feedback);
      form.hidden = true;
      let cursor;
      let conversation;
      let loadingMessages = false;
      let loadedMessagePages = false;
      let outboxTimer;
      let outboxVersion = 0;
      let nextOutboxRefresh = 0;
      let sentItems = [];
      let refreshingThread = false;
      const messages = new Map();
      const bubbles = new Map();
      let contextSection = 'Comercial';
      let contextSignature;
      let noteRequest;
      let noteKey;
      let notes;
      const sections = [['Comercial','briefcase'], ['Dados','users'], ['Histórico','history'], ['Anotações','edit']];
      const tabs = sections.map(([name, graphic]) => {
        const tab = button(name, () => {
          contextSection = name;
          renderContext();
          if (name === 'Anotações') void loadNotes();
        });
        const emblem = node('span');
        emblem.innerHTML = getIcon(graphic);
        tab.prepend(emblem);
        return tab;
      });
      contextTabs.replaceChildren(...tabs);
      const older = button('Carregar mensagens anteriores', () => loadMessages(true));
      older.hidden = true;
      threadContent.replaceChildren(header, older, state, list, form);
      if (focus) heading.focus();
      refreshSelectedThread = refreshThread;
      updateSelectedComposer = updateComposer;
      controller.signal.addEventListener('abort', () => clearTimeout(outboxTimer), {once: true});

      function profile() {
        const name = nameOf(conversation);
        const row = node('div', 'wa-context-profile');
        const copy = node('div');
        copy.append(node('h3', '', name));
        if (conversation.phone) copy.append(node('p', 'wa-muted', prettyPhone(conversation.phone)));
        row.append(avatarFor(name, conversation), copy);
        if (conversation.contactId && openContact) {
          row.append(iconButton('Editar contato', getIcon('edit'), () => openContact(conversation.contactId)));
        }
        return row;
      }

      function addField(grid, caption, value, action) {
        const row = node('div', 'wa-context-field');
        const detail = node('dd');
        if (action) detail.append(button(value, action, 'wa-context-link'));
        else detail.textContent = value || '—';
        row.append(node('dt', 'wa-context-caption', caption), detail);
        grid.append(row);
      }

      function historyEvents(limit) {
        const box = node('div', 'wa-context-history');
        const entries = Array.from(messages.values()).sort((a,b) => Date.parse(b.sentAt)-Date.parse(a.sentAt)).slice(0,limit);
        if (!entries.length) box.append(node('p', 'wa-context-empty', 'Ainda não há mensagens.'));
        for (const row of entries) {
          const event = node('article', 'wa-context-event');
          event.append(node('strong', '', row.direction === 'outbound' ? 'Mensagem enviada' : 'Mensagem recebida'),
            node('p', '', (row.text || media[row.kind] || 'Mensagem sem texto').slice(0,160)), timeElement(row.sentAt));
          box.append(event);
        }
        return box;
      }

      function renderContext() {
        for (const [index, tab] of tabs.entries()) {
          tab.setAttribute('aria-pressed', String(sections[index][0] === contextSection));
        }
        if (!conversation) return;
        const signature = JSON.stringify([contextSection, conversation, [...messages.keys()].slice(-15), notes]);
        if (contextSignature === signature) return;
        contextSignature = signature;
        const {dealId, dealName, dealStage, dealAmount, nextTask, nextAction, followUpOn, companyId, companyName,
          contactId, contactName, phone} = conversation;
        const grid = node('dl', 'wa-context-grid');
        const body = [profile()];
        if (contextSection === 'Comercial') {
          addField(grid, 'Contato', contactName || (contactId ? nameOf(conversation) : ''), contactId && openContact && (() => openContact(contactId)));
          addField(grid, 'Empresa', companyName, companyName && companyId && openCompany && (() => openCompany(companyId)));
          addField(grid, 'Origem do lead', conversation.originLabel || 'Mensagem no WhatsApp');
          if (conversation.channelLabel && conversation.channelLabel!==conversation.originLabel) addField(grid, 'Canal', conversation.channelLabel);
          if (conversation.campaign) addField(grid, 'Campanha', conversation.campaign);
          addField(grid, 'Etapa do funil', dealStage);
          addField(grid, 'Valor potencial', dealAmount == null ? '' : currency.format(Number(dealAmount)));
          addField(grid, 'Oportunidade', dealName, dealName && dealId && openDeal && (() => openDeal(dealId)));
          body.push(grid);
          const actions = node('div', 'wa-context-actions');
          actions.append(button('Gerenciar vínculos', () => editLinks('contact')));
          if (dealId && openDeal) actions.append(button('Abrir negócio', () => openDeal(dealId), 'wa-button wa-primary'));
          if (nextTask?.id && openTask) actions.append(button('Abrir tarefa', () => openTask(nextTask.id)));
          if (actions.childElementCount) body.push(actions);
          if (nextTask || nextAction) {
            const card = node('section', 'wa-context-card');
            card.append(node('h3', 'wa-context-title', 'Próxima ação'),
              node('strong', '', nextTask?.title || nextAction));
            const due = String(nextTask?.dueOn || followUpOn || '');
            if (/^\d{4}-\d{2}-\d{2}/.test(due)) card.append(node('p', 'wa-muted', due.slice(0,10).split('-').reverse().join('/')));
            if (nextTask?.responsible) card.append(node('p', 'wa-muted', nextTask.responsible));
            body.push(card);
          }
          const history = node('section', 'wa-context-card');
          history.append(node('h3', 'wa-context-title', 'Atividade recente'), historyEvents(3));
          body.push(history);
        } else if (contextSection === 'Dados') {
          addField(grid, 'Telefone', prettyPhone(phone));
          addField(grid, 'Empresa', companyName, companyName && companyId && openCompany && (() => openCompany(companyId)));
          addField(grid, 'Canal da conversa', 'WhatsApp');
          addField(grid, 'Última mensagem', formatDate(conversation.lastMessageAt));
          body.push(grid);
          const actions = node('div', 'wa-context-actions');
          actions.append(button('Gerenciar vínculos', () => editLinks('company')));
          body.push(actions);
        } else if (contextSection === 'Histórico') {
          body.push(historyEvents(15));
        } else if (!contactId && !companyId) {
          body.push(node('p', 'wa-context-empty', 'Vincule um contato ou empresa para consultar anotações.'));
        } else if (!Array.isArray(notes) || !notes.length) {
          body.push(node('p', 'wa-context-empty', Array.isArray(notes) ? 'Nenhuma anotação.' : notes || 'Carregando anotações…'));
        } else {
          const history = node('div', 'wa-context-history');
          for (const note of notes) {
            const event = node('article', 'wa-context-event');
            event.append(node('strong', '', note.created_by || 'Anotação'),
              node('p', '', note.note), timeElement(note.created_at));
            history.append(event);
          }
          body.push(history);
        }
        contextBody.replaceChildren(...body);
      }

      function editLinks(initialKind) {
        if (!active() || !conversation) return;
        openLinkDialog({
          host:root, apiFetch, path, conversation, showIcon:getIcon, signal:controller.signal, initialKind,
          onSave: result => {
            linksRevision++;
            updateConversation(result);
            renderContext();
            conversations = conversations.map(row => String(row.id) === id ? {...row,...result} : row);
            renderConversations();
            nextInboxRefresh = 0;
            void loadConversations();
            manageLink.focus({preventScroll:true});
          }
        });
      }

      function updateConversation(result) {
        conversation = result;
        const title = nameOf(result);
        if (heading.textContent !== title) heading.textContent = title;
        updateAvatar(chatAvatar, title, result);
        const details = [result.phone && result.name ? prettyPhone(result.phone) : '',
          result.contactId || result.companyId ? '' : 'Sem contato ou empresa vinculados'].filter(Boolean).join(' · ');
        if (contactDetails.textContent !== details) {
          contactDetails.replaceChildren(node('p', 'wa-muted', details));
        }
        contact.hidden = !result.contactId || !openContact;
        manageLink.disabled = false;
        const key = result.contactId ? 'contacts/' + result.contactId :
          result.companyId ? 'companies/' + result.companyId : '';
        if (noteKey !== key) {
          noteKey = key;
          notes = undefined;
          noteRequest = undefined;
          if (contextSection === 'Anotações') void loadNotes();
        }
        updateComposer();
      }

      async function loadNotes() {
        if (!conversation || noteRequest || Array.isArray(notes)) return;
        const {contactId, companyId} = conversation;
        if (!contactId && !companyId) return;
        const key = contactId ? 'contacts/' + contactId : 'companies/' + companyId;
        noteRequest = key;
        try {
          const response = await apiFetch('/api/commercial-workspace/' + key, {
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)])
          });
          if (!response.ok) throw Error();
          const body = await response.json();
          if (active() && noteKey === key) notes = Array.isArray(body.notes) ? body.notes : [];
        } catch {
          if (active() && noteKey === key) notes = 'Não foi possível carregar as anotações.';
        } finally {
          if (noteRequest === key) noteRequest = undefined;
          if (active() && contextSection === 'Anotações') renderContext();
        }
      }

      function changeDraft() {
        draft.requestId = null;
        draft.feedback = '';
        draft.lastId = null;
        updateComposer();
      }

      function setEmojiOpen(open) {
        emojiPicker.hidden = !open;
        emojiToggle.setAttribute('aria-expanded', String(open));
        if (open) emojiPicker.firstElementChild?.focus();
      }

      function updateComposer() {
        const connected = canSend();
        const enabled = connected && conversation && conversation.canSend !== false;
        form.hidden = !conversation;
        if (input.value !== draft.text) input.value = draft.text;
        input.disabled = attach.disabled = emojiToggle.disabled = remove.disabled = draft.sending || !enabled;
        if (emojiToggle.disabled) setEmojiOpen(false);
        input.required = !draft.attachment;
        send.disabled = input.disabled || (!input.value.trim() && !draft.attachment);
        fileCard.hidden = !draft.attachment;
        if (draft.attachment) {
          fileName.textContent = draft.attachment.name;
          fileDetails.textContent = fileSize(draft.attachment.size);
        }
        feedback.textContent = draft.sending ? 'Registrando envio…' : draft.feedback ||
          (commercialPaused ? 'WhatsApp comercial em pausa. O envio está bloqueado.' :
            !connected ? 'Conecte o WhatsApp para responder.' :
            conversation?.canSend === false ? 'Essa conversa pertence a outro número conectado anteriormente.' : '');
      }

      function renderMessages({append = false, scrollToEnd = false} = {}) {
        const oldHeight = list.scrollHeight;
        const oldTop = list.scrollTop;
        const atEnd = oldHeight - oldTop - list.clientHeight < 45;
        const providerIds = new Set(Array.from(messages.values(), row => row.providerId).filter(Boolean));
        const timeline = Array.from(messages.values(), row => ({
          key:'message-' + row.id, time:row.sentAt, row
        }));
        for (const row of sentItems) {
          if (row.providerId && providerIds.has(row.providerId)) continue;
          timeline.push({key:'outbox-' + row.id, time:row.createdAt, row, pending:true});
        }
        timeline.sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || a.row.id - b.row.id);
        let lastDay = '';
        const groupedTimeline = timeline.flatMap(item => {
          const day = Number.isFinite(Date.parse(item.time)) ? dayLabel.format(new Date(item.time)) : '';
          if (!day || day === lastDay) return [item];
          lastDay = day;
          return [{key:'day-' + day, day}, item];
        });
        const visible = new Set(groupedTimeline.map(item => item.key));
        for (const [key, {element}] of bubbles) {
          if (visible.has(key)) continue;
          element.remove();
          bubbles.delete(key);
        }
        let next = list.firstElementChild;
        for (const {key, row, pending, day} of groupedTimeline) {
          const {transcriptStatus, transcriptText, ...content} = row || {};
          const signature = day || JSON.stringify(content);
          const transcript = JSON.stringify([transcriptStatus, transcriptText]);
          let bubble = bubbles.get(key);
          if (!bubble || bubble.signature !== signature) {
            const element = day ? node('li', 'wa-date-divider', day) : pending ? outgoingLine(row) : messageLine(row, path);
            if (bubble?.element === next) next = next.nextElementSibling;
            bubble?.element.remove();
            bubble = {element, signature};
            bubbles.set(key, bubble);
          }
          if (row && !pending && transcript !== bubble.transcript) {
            bubble.transcript = transcript;
            updateTranscript(bubble.element, row);
          }
          if (bubble.element === next) next = next.nextElementSibling;
          else list.insertBefore(bubble.element, next);
        }
        if (append) list.scrollTop = oldTop + list.scrollHeight - oldHeight;
        else if (atEnd || scrollToEnd) list.scrollTop = list.scrollHeight;
      }

      async function loadOutbox() {
        const version = ++outboxVersion;
        try {
          const {items} = await request(apiFetch, path + '/outbox', {signal: controller.signal});
          if (!active() || version !== outboxVersion || !Array.isArray(items)) return;
          const latest = items.find(row => row.id === draft.lastId);
          if (latest) draft.feedback = sendStates[latest.status] || '';
          else if (sentItems.some(row => row.id === draft.lastId)) draft.feedback = '';
          sentItems = items;
          nextOutboxRefresh = Date.now() + idleRefreshInterval;
          updateComposer();
        } catch {
          // Keep pending sends visible until a successful refresh confirms their status.
        }
      }

      function hasPendingSend() {
        return sentItems.some(row => ['queued', 'sending'].includes(row.status));
      }

      function pollOutbox() {
        clearTimeout(outboxTimer);
        if (active() && !document.hidden && hasPendingSend()) {
          outboxTimer = setTimeout(() => { if (!document.hidden) void refreshThread(); }, 1600);
        }
      }

      async function refreshThread(forceOutbox = true) {
        if (refreshingThread || !active()) return;
        refreshingThread = true;
        clearTimeout(outboxTimer);
        try {
          if (forceOutbox || hasPendingSend() || Date.now() >= nextOutboxRefresh) await loadOutbox();
          await loadMessages(false);
        } finally {
          refreshingThread = false;
          if (active()) renderMessages();
          pollOutbox();
        }
      }

      form.addEventListener('submit', async event => {
        event.preventDefault();
        const text = input.value.trim();
        const file = draft.attachment;
        if (!active() || send.disabled || (!text && !file) || text.length > maxMessageLength) return;
        draft.requestId ||= crypto.randomUUID();
        draft.sending = true;
        updateComposer();
        try {
          const attachment = file ? await readAttachment(file) : undefined;
          const item = await request(apiFetch, path + '/messages', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({text, requestId: draft.requestId, attachment}),
            timeoutMs: file ? 45_000 : 15_000
          });
          draft.text = '';
          draft.attachment = null;
          draft.requestId = null;
          draft.feedback = sendStates[item.status] || 'Envio registrado.';
          draft.lastId = item.id;
          if (active() && apitinho.isTestChat()) void apitinho.refresh();
          if (active()) {
            input.value = '';
            if (item.id != null) {
              outboxVersion++;
              sentItems = [item, ...sentItems.filter(row => row.id !== item.id)];
              renderMessages({scrollToEnd:true});
            }
            void refreshThread();
            pollOutbox();
          }
        } catch (error) {
          draft.feedback = error.message + (file ? ' O documento continua no rascunho.' : ' O texto continua no rascunho.');
          if (active()) {
            void readConnection();
            void refreshThread();
          }
        } finally {
          draft.sending = false;
          if (current() && selectedId === id) {
            updateSelectedComposer?.();
            if (!active()) void refreshSelectedThread?.();
          }
          if (active()) input.focus();
        }
      });

      async function loadMessages(append) {
        if (loadingMessages) return;
        loadingMessages = true;
        const revision = linksRevision;
        older.disabled = true;
        refresh.disabled = true;
        try {
          const {conversation: result, items, nextCursor} = await request(apiFetch,
            messagePagePath(path, append ? cursor : null),
            {signal: controller.signal});
          if (!active()) return;
          if (!result || !Array.isArray(items)) throw Error('A conversa está indisponível.');
          if (!append && revision === linksRevision) updateConversation(result);
          if (!append && nextCursor && messages.size && !items.some(row => messages.has(row.id))) {
            // After a long pause the newest page may sit entirely after the stored one.
            // Restart pagination so intermediate messages remain reachable.
            messages.clear();
            loadedMessagePages = false;
          }
          for (const row of items) messages.set(row.id, row);
          if (append || !loadedMessagePages) cursor = nextCursor || null;
          if (append) loadedMessagePages = true;
          older.hidden = !cursor;
          state.textContent = messages.size || sentItems.length ? '' : 'Nenhuma mensagem nesta conversa.';
          renderMessages({append});
          renderContext();
        } catch (error) {
          if (current() && !controller.signal.aborted) state.textContent = error.message;
        } finally {
          loadingMessages = false;
          older.disabled = false;
          refresh.disabled = false;
        }
      }
      await refreshThread();
    }

    threadContent.append(node('p', 'wa-thread-empty', 'Selecione uma conversa.'));
    void apitinho.refresh();
    void Promise.all([readConnection(), loadConversations(), initialThreadId && openConversation(initialThreadId, false)]);
    scheduleRefresh(refreshInterval);
  }

  function mountProfile(host, {apiFetch, kind, id, openWhatsApp} = {}) {
    const panel = node('section', 'wa-panel wa-profile');
    const output = node('div', 'wa-profile-content');
    const status = node('p', 'wa-muted', 'Buscando histórico…');
    status.setAttribute('role', 'status');
    output.append(status);
    panel.append(node('h2', '', 'Atividade no WhatsApp'), output);
    host.querySelector(':scope > .wa-profile')?.remove();
    host.append(panel);
    const params = new URLSearchParams({kind, id});
    void request(apiFetch, '/profile?' + params).then(data => {
      if (!panel.isConnected) return;
      if (!Array.isArray(data.items)) throw Error('O histórico está indisponível.');
      if (!data.items.length) {
        status.textContent = 'Nenhuma conversa de WhatsApp vinculada.';
        return;
      }
      const metrics = node('dl', 'wa-profile-metrics');
      for (const [label, value] of [['Recebidas', number.format(data.received)], ['Enviadas', number.format(data.sent)],
        ['Última mensagem', formatDate(data.lastMessageAt)]]) {
        const metric = node('div');
        metric.append(node('dt', '', label), node('dd', '', value));
        metrics.append(metric);
      }
      output.replaceChildren(metrics);
      if (openWhatsApp) {
        const list = node('div', 'wa-profile-links');
        for (const item of data.items) list.append(button('Abrir conversa com ' + nameOf(item), () => openWhatsApp(item.id)));
        output.append(list);
      }
    }).catch(error => {
      if (panel.isConnected) status.textContent = error.message;
    });
  }

  return {mount, mountProfile};
})();
