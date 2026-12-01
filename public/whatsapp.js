window.WhatsAppCRM = (() => {
  const base = '/api/whatsapp';
  const pairWindow = 120_000;
  const maxMessageLength = 4000;
  const outboxPollWindow = 30_000;
  const dateTime = new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo'
  });
  const clock = new Intl.DateTimeFormat('pt-BR', {timeStyle: 'short', timeZone: 'America/Sao_Paulo'});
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

  function timeElement(value) {
    const el = node('time', '', formatDate(value));
    if (Number.isFinite(Date.parse(value))) el.dateTime = new Date(value).toISOString();
    return el;
  }

  async function request(apiFetch, path, options) {
    const timeout = AbortSignal.timeout(15_000);
    const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const response = await apiFetch(base + path, {cache: 'no-store', ...options, signal});
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(typeof body.error === 'string' ? body.error : 'Não foi possível concluir a consulta ao WhatsApp.');
    return body;
  }

  function messagePagePath(path, cursor) {
    const params = new URLSearchParams({limit: '30'});
    if (cursor) params.set('before', cursor);
    return path + '?' + params;
  }

  function messageLine(row) {
    const received = row.direction !== 'outbound';
    const line = node('li', received ? 'wa-message wa-inbound' : 'wa-message wa-outbound');
    const meta = node('div', 'wa-message-meta');
    meta.append(node('strong', '', received ? 'Recebida' : 'Enviada'), timeElement(row.sentAt));
    line.append(meta, node('p', 'wa-message-text', row.text || media[row.kind] || 'Mensagem sem texto'));
    return line;
  }

  function outgoingLine(row) {
    const line = node('li', 'wa-message wa-outbound wa-send-item');
    line.dataset.status = row.status;
    const meta = node('div', 'wa-message-meta');
    meta.append(node('strong', '', sendStates[row.status] || 'Envio sem confirmação'), timeElement(row.createdAt));
    line.append(meta, node('p', 'wa-message-text', row.text));
    if (row.status === 'unknown') {
      line.append(node('p', 'wa-muted', 'Confira a conversa no celular antes de enviar novamente.'));
    }
    return line;
  }

  function conversationButton(row, selectedId, open) {
    const el = button('', () => open(row.id), 'wa-conversation');
    el.setAttribute('aria-pressed', String(String(row.id) === String(selectedId)));
    const head = node('span', 'wa-conversation-head');
    head.append(node('strong', '', nameOf(row)), timeElement(row.lastMessageAt));
    const snippet = node('span', 'wa-conversation-snippet', [
      row.lastDirection === 'outbound' ? 'Enviada' : '', row.lastText || 'Mensagem sem texto'
    ].filter(Boolean).join(' · '));
    el.append(head, snippet);
    if (row.name && row.phone) el.append(node('span', 'wa-muted', prettyPhone(row.phone)));
    return el;
  }

  function mount(host, {apiFetch, openContact, initialThreadId} = {}) {
    const root = node('div', 'wa-workspace');
    const current = () => root.isConnected && root.parentNode === host;
    const connection = node('section', 'wa-panel wa-connection');
    const connectionHead = node('div', 'wa-panel-head');
    const connectionCopy = node('div');
    const status = node('p', 'wa-status', 'Consultando conexão…');
    status.dataset.state = 'unknown';
    status.setAttribute('role', 'status');
    connectionCopy.append(node('h2', '', 'Conexão do WhatsApp'), status);
    const connectionActions = node('div', 'wa-actions');
    const pair = button('Gerar QR Code', startPairing, 'wa-button wa-primary');
    pair.disabled = true;
    const connectionRefresh = button('Verificar conexão', () => readConnection());
    connectionActions.append(pair, connectionRefresh);
    connectionHead.append(connectionCopy, connectionActions);
    const pairing = node('div', 'wa-pairing');
    connection.append(connectionHead, pairing);

    const layout = node('div', 'wa-layout');
    const inbox = node('section', 'wa-panel wa-inbox');
    const inboxHead = node('div', 'wa-panel-head');
    const update = button('Atualizar conversas', async () => {
      await Promise.all([loadConversations(), refreshSelectedThread?.()]);
    });
    const inboxActions = node('div', 'wa-actions');
    const newChat = button('Nova conversa', () => {
      createForm.hidden = !createForm.hidden;
      newChat.setAttribute('aria-expanded', String(!createForm.hidden));
      if (!createForm.hidden) phone.focus();
    }, 'wa-button wa-primary');
    newChat.setAttribute('aria-expanded', 'false');
    newChat.disabled = true;
    inboxActions.append(update, newChat);
    inboxHead.append(node('h2', '', 'Conversas'), inboxActions);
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
    createForm.addEventListener('submit', createConversation);
    const inboxStatus = node('p', 'wa-muted', 'Buscando conversas…');
    inboxStatus.setAttribute('role', 'status');
    const inboxItems = node('div', 'wa-conversations');
    const moreConversations = button('Carregar mais conversas', () => loadConversations(true));
    moreConversations.hidden = true;
    inbox.append(inboxHead, createForm, inboxStatus, inboxItems, moreConversations);
    const thread = node('section', 'wa-panel wa-thread');
    const threadContent = node('div', 'wa-thread-content');
    const back = button('Voltar às conversas', closeConversation, 'wa-button wa-back');
    thread.append(back, threadContent);
    layout.append(inbox, thread);
    root.append(connection, layout);
    host.replaceChildren(root);

    let conversations = [];
    let conversationCursor;
    let selectedId;
    let threadRequest;
    let refreshSelectedThread;
    let updateSelectedComposer;
    const drafts = new Map();
    let pairUntil = 0;
    let pollTimer;
    let expiryTimer;
    let connectionBusy = false;
    let connectionState;
    let connectionAvailable = false;
    let creatingConversation = false;

    function canSend() {
      return connectionAvailable && connectionState === 'connected';
    }

    function updateSendingAvailability() {
      newChat.disabled = phone.disabled = open.disabled = !canSend() || creatingConversation;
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

    function renderConnection(body) {
      clearTimeout(pollTimer);
      clearTimeout(expiryTimer);
      pairing.replaceChildren();
      connectionAvailable = body.available !== false;
      const state = connectionAvailable ? body.state : 'error';
      connectionState = state;
      status.dataset.state = state || 'unknown';
      status.textContent = [states[state] || 'Conexão indisponível', prettyPhone(body.connectedPhone)]
        .filter(Boolean).join(' · ');
      updateSendingAvailability();
      const now = Date.now();
      if (state === 'connected' || !connectionAvailable) pairUntil = 0;
      if (state === 'pairing' && (body.pairRequestedAt || !pairUntil)) {
        const requested = Date.parse(body.pairRequestedAt || body.updatedAt);
        if (Number.isFinite(requested)) pairUntil = Math.max(pairUntil, Math.min(requested + pairWindow, now + pairWindow));
      }
      if (state !== 'connected' && pairUntil > now) {
        const expiry = Date.parse(body.qrExpiresAt);
        const validQr = typeof body.qr === 'string' && body.qr.length < 200_000 &&
          /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(body.qr) && expiry > now;
        if (validQr) {
          const img = node('img', 'wa-qr');
          img.alt = 'QR Code de pareamento do WhatsApp';
          img.src = body.qr;
          const copy = node('div', 'wa-qr-copy');
          copy.append(node('strong', '', 'Escaneie o QR Code no WhatsApp'),
            node('p', '', 'No celular, abra Aparelhos conectados e toque em Conectar um aparelho.'),
            node('p', 'wa-muted', 'QR Code válido até ' + clock.format(new Date(expiry)) + '.'));
          pairing.append(img, copy);
          expiryTimer = setTimeout(() => {
            if (current()) pairing.replaceChildren(node('p', 'wa-muted', 'Aguardando um novo QR Code…'));
          }, Math.min(expiry, pairUntil) - now);
        } else {
          pairing.append(node('p', 'wa-muted', 'Aguardando o QR Code da VPS…'));
        }
        pollTimer = setTimeout(() => { if (current()) void readConnection(); }, Math.min(2500, pairUntil - now));
      } else if (pairUntil && state !== 'connected') {
        pairing.append(node('p', 'wa-muted', 'Pareamento expirado. Gere um novo QR Code para conectar.'));
      }
      pair.hidden = state === 'connected';
    }

    async function connectionAction(path, options) {
      if (connectionBusy || !current()) return;
      connectionBusy = true;
      connectionRefresh.disabled = pair.disabled = true;
      try {
        const body = await request(apiFetch, path, options);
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
          pair.disabled = !connectionAvailable || connectionState === 'connected' || Date.now() < pairUntil;
        }
      }
    }

    function readConnection() { return connectionAction('/connection'); }

    async function startPairing() {
      if (connectionBusy || !connectionAvailable || Date.now() < pairUntil) return;
      clearTimeout(pollTimer);
      pairUntil = Date.now() + pairWindow;
      status.textContent = 'Solicitando QR Code…';
      await connectionAction('/pair', {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'
      });
    }

    function renderConversations() {
      inboxItems.replaceChildren(...conversations.map(row => conversationButton(row, selectedId, openConversation)));
      moreConversations.hidden = !conversationCursor;
    }

    async function loadConversations(append = false) {
      if (update.disabled) return;
      update.disabled = moreConversations.disabled = true;
      try {
        const {items, nextCursor} = await request(apiFetch,
          messagePagePath('/conversations', append ? conversationCursor : null));
        if (!current()) return;
        if (!Array.isArray(items)) throw Error('As conversas estão indisponíveis.');
        const merged = append ? [...conversations, ...items] : items;
        conversations = [...new Map(merged.map(row => [row.id, row])).values()];
        conversationCursor = nextCursor || null;
        renderConversations();
        inboxStatus.textContent = conversations.length ? '' : 'Nenhuma conversa.';
      } catch (error) {
        if (current()) inboxStatus.textContent = error.message;
      } finally {
        update.disabled = moreConversations.disabled = false;
      }
    }

    function closeConversation() {
      const row = inboxItems.querySelector('[aria-pressed="true"]');
      threadRequest?.abort();
      selectedId = null;
      refreshSelectedThread = updateSelectedComposer = undefined;
      layout.removeAttribute('data-thread');
      row?.setAttribute('aria-pressed', 'false');
      threadContent.replaceChildren(node('p', 'wa-thread-empty', 'Selecione uma conversa.'));
      (row || update).focus();
    }

    async function openConversation(id, focus = true) {
      threadRequest?.abort();
      const controller = new AbortController();
      threadRequest = controller;
      selectedId = id;
      const path = '/conversations/' + encodeURIComponent(id);
      const active = () => current() && !controller.signal.aborted;
      const draft = drafts.get(id) || {text: '', requestId: null, sending: false, feedback: '', lastId: null};
      drafts.set(id, draft);
      layout.dataset.thread = 'open';
      renderConversations();
      const heading = node('h2', '', 'Conversa');
      heading.tabIndex = -1;
      const header = node('div', 'wa-panel-head');
      const chatLabel = node('div');
      const contactDetails = node('div');
      chatLabel.append(heading, contactDetails);
      const actions = node('div', 'wa-actions');
      const refresh = button('Atualizar mensagens', () => refreshThread());
      const contact = button('Abrir contato', () => openContact?.(conversation?.contactId));
      contact.hidden = true;
      actions.append(contact);
      actions.append(refresh);
      header.append(chatLabel, actions);
      const state = node('p', 'wa-muted', 'Carregando mensagens…');
      state.setAttribute('role', 'status');
      const list = node('ol', 'wa-messages');
      const outbox = node('section', 'wa-outbox');
      const outgoing = node('ol', 'wa-messages wa-outgoing');
      outbox.append(node('h3', '', 'Envios recentes'), outgoing);
      outbox.hidden = true;
      const form = node('form', 'wa-composer');
      const label = node('label', 'wa-composer-label', 'Mensagem');
      const input = node('textarea');
      input.name = 'whatsapp-message';
      input.required = true;
      input.maxLength = maxMessageLength;
      input.rows = 2;
      input.placeholder = 'Digite sua mensagem';
      input.value = draft.text;
      input.addEventListener('input', () => {
        draft.text = input.value;
        draft.requestId = null;
        draft.feedback = '';
        draft.lastId = null;
        updateComposer();
      });
      label.append(input);
      const composeActions = node('div', 'wa-composer-actions');
      const feedback = node('p', 'wa-muted');
      feedback.setAttribute('role', 'status');
      const send = node('button', 'wa-button wa-primary', 'Enviar mensagem');
      send.type = 'submit';
      composeActions.append(feedback, send);
      form.append(label, composeActions);
      form.hidden = true;
      let cursor;
      let conversation;
      let loadingMessages = false;
      let outboxTimer;
      let outboxVersion = 0;
      let pollUntil = 0;
      let sentItems = [];
      const older = button('Carregar mensagens anteriores', () => loadMessages(true));
      older.hidden = true;
      threadContent.replaceChildren(header, older, state, list, outbox, form);
      if (focus) heading.focus();
      refreshSelectedThread = refreshThread;
      updateSelectedComposer = updateComposer;
      controller.signal.addEventListener('abort', () => clearTimeout(outboxTimer), {once: true});

      function updateComposer() {
        const connected = canSend();
        const enabled = connected && conversation && conversation.canSend !== false;
        form.hidden = !conversation;
        if (input.value !== draft.text) input.value = draft.text;
        input.disabled = draft.sending || !enabled;
        send.disabled = input.disabled || !input.value.trim();
        feedback.textContent = draft.sending ? 'Registrando envio…' : draft.feedback ||
          (!connected ? 'Conecte o WhatsApp para responder.' :
            conversation?.canSend === false ? 'Essa conversa pertence a outro número conectado anteriormente.' : '');
      }

      function renderOutbox(items) {
        sentItems = items;
        const rows = [...items].reverse().map(outgoingLine);
        outgoing.replaceChildren(...rows);
        outbox.hidden = rows.length === 0;
      }

      async function loadOutbox() {
        const version = ++outboxVersion;
        try {
          const {items} = await request(apiFetch, path + '/outbox', {signal: controller.signal});
          if (!active() || version !== outboxVersion || !Array.isArray(items)) return;
          const changed = JSON.stringify(sentItems) !== JSON.stringify(items);
          if (!changed) return;
          const historyChanged = sentItems.some(row => {
            if (!['queued', 'sending', 'accepted'].includes(row.status)) return false;
            const currentRow = items.find(item => item.id === row.id);
            return !currentRow || (currentRow.status === 'accepted' && row.status !== 'accepted');
          });
          const latest = items.find(row => row.id === draft.lastId);
          if (latest) draft.feedback = sendStates[latest.status] || '';
          else if (sentItems.some(row => row.id === draft.lastId)) draft.feedback = '';
          updateComposer();
          renderOutbox(items);
          if (historyChanged) {
            await Promise.all([loadMessages(false), loadConversations()]);
          }
        } catch {
          // Preserve known statuses when a refresh is interrupted or temporarily unavailable.
        }
      }

      async function pollOutbox() {
        clearTimeout(outboxTimer);
        if (!active()) return;
        await loadOutbox();
        if (active() && Date.now() < pollUntil) {
          outboxTimer = setTimeout(() => void pollOutbox(), 1800);
        }
      }

      async function refreshThread() {
        await Promise.all([readConnection(), loadMessages(false), loadOutbox()]);
      }

      form.addEventListener('submit', async event => {
        event.preventDefault();
        const text = input.value.trim();
        if (!active() || send.disabled || !text || text.length > maxMessageLength) return;
        draft.requestId ||= crypto.randomUUID();
        draft.sending = true;
        updateComposer();
        try {
          const item = await request(apiFetch, path + '/messages', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({text, requestId: draft.requestId})
          });
          draft.text = '';
          draft.requestId = null;
          draft.feedback = sendStates[item.status] || 'Envio registrado.';
          draft.lastId = item.id;
          if (active()) {
            input.value = '';
            if (item.id != null) renderOutbox([item, ...sentItems.filter(row => row.id !== item.id)]);
            pollUntil = Date.now() + outboxPollWindow;
            void pollOutbox();
            if (item.status === 'accepted') void loadMessages(false);
          }
        } catch (error) {
          draft.feedback = error.message + ' O texto continua no rascunho.';
          if (active()) {
            void readConnection();
            pollUntil = Date.now() + outboxPollWindow;
            void pollOutbox();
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
        older.disabled = true;
        refresh.disabled = true;
        try {
          const {conversation: result, items, nextCursor} = await request(apiFetch,
            messagePagePath(path, append ? cursor : null),
            {signal: controller.signal});
          if (!active()) return;
          if (!result || !Array.isArray(items)) throw Error('A conversa está indisponível.');
          if (!append) {
            conversation = result;
            heading.textContent = nameOf(conversation);
            contactDetails.replaceChildren();
            if (conversation.phone && conversation.name) contactDetails.append(node('p', 'wa-muted', prettyPhone(conversation.phone)));
            if (!conversation.contactId) contactDetails.append(node('p', 'wa-muted', 'Sem contato vinculado'));
            contact.hidden = !conversation.contactId || !openContact;
            updateComposer();
          }
          const rows = items.slice().reverse().map(messageLine);
          if (append) {
            const oldHeight = list.scrollHeight;
            const oldTop = list.scrollTop;
            list.prepend(...rows);
            list.scrollTop = oldTop + list.scrollHeight - oldHeight;
          } else list.replaceChildren(...rows);
          cursor = nextCursor || null;
          older.hidden = !cursor;
          state.textContent = list.childElementCount ? '' : 'Nenhuma mensagem nesta conversa.';
          if (!append && list.lastElementChild) list.scrollTop = list.scrollHeight;
        } catch (error) {
          if (current() && !controller.signal.aborted) state.textContent = error.message;
        } finally {
          loadingMessages = false;
          older.disabled = false;
          refresh.disabled = false;
        }
      }
      await Promise.all([loadMessages(false), loadOutbox()]);
      if (active() && sentItems.some(row => row.status === 'queued' || row.status === 'sending')) {
        pollUntil = Date.now() + outboxPollWindow;
        outboxTimer = setTimeout(() => void pollOutbox(), 1800);
      }
    }

    threadContent.append(node('p', 'wa-thread-empty', 'Selecione uma conversa.'));
    void Promise.all([readConnection(), loadConversations(), initialThreadId && openConversation(initialThreadId, false)]);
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
