window.WhatsAppCRM = (() => {
  const base = '/api/whatsapp';
  const pairWindow = 120_000;
  const maxMessageLength = 4000;
  const refreshInterval = 5_000;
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

  function messagePagePath(path, cursor, search) {
    const params = new URLSearchParams({limit: '30'});
    if (cursor) params.set('before', cursor);
    if (search) params.set('q', search);
    return path + '?' + params;
  }

  function messageLine(row, path) {
    const received = row.direction !== 'outbound';
    const line = node('li', received ? 'wa-message wa-inbound' : 'wa-message wa-outbound');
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
    } else {
      const isAudio = row.kind === 'audio' || row.kind === 'voice';
      line.append(node('p', 'wa-message-text', row.text ||
        (isAudio ? 'Áudio indisponível' : media[row.kind] || 'Mensagem sem texto')));
    }
    const meta = node('div', 'wa-message-meta');
    meta.append(timeElement(row.sentAt));
    line.append(meta);
    return line;
  }

  function outgoingLine(row) {
    const line = node('li', 'wa-message wa-outbound wa-send-item');
    line.dataset.status = row.status;
    const meta = node('div', 'wa-message-meta');
    meta.append(node('strong', '', sendStates[row.status] || 'Envio sem confirmação'), timeElement(row.createdAt));
    line.append(node('p', 'wa-message-text', row.text), meta);
    if (row.status === 'unknown') {
      line.append(node('p', 'wa-muted', 'Confira a conversa no celular antes de enviar novamente.'));
    }
    return line;
  }

  function conversationButton(row, selectedId, open) {
    const el = button('', () => open(row.id), 'wa-conversation');
    el.setAttribute('aria-pressed', String(String(row.id) === String(selectedId)));
    const name = nameOf(row);
    const initials = name.match(/\p{L}+/gu)?.slice(0, 2).map(word => word[0]).join('').toUpperCase() || '#';
    const avatar = node('span', 'wa-avatar', initials);
    avatar.setAttribute('aria-hidden', 'true');
    const summary = node('span', 'wa-conversation-summary');
    const head = node('span', 'wa-conversation-head');
    head.append(node('strong', '', name), timeElement(row.lastMessageAt));
    const snippet = node('span', 'wa-conversation-snippet', [
      row.lastDirection === 'outbound' ? 'Você' : '',
      row.lastText || media[row.lastKind] || (row.lastDirection ? 'Mensagem sem texto' : 'Conversa iniciada')
    ].filter(Boolean).join(' · '));
    summary.append(head, snippet);
    el.append(avatar, summary);
    return el;
  }

  function mount(host, {apiFetch, openContact, openDeal, initialThreadId} = {}) {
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
    const searchLabel = node('label', 'wa-search');
    const search = node('input');
    search.type = 'search';
    search.maxLength = 100;
    search.placeholder = 'Buscar por nome ou número';
    search.setAttribute('aria-label', 'Buscar conversas por nome ou número');
    searchLabel.append(search);
    const inboxStatus = node('p', 'wa-muted', 'Buscando conversas…');
    inboxStatus.setAttribute('role', 'status');
    const inboxItems = node('div', 'wa-conversations');
    const moreConversations = button('Carregar mais conversas', () => loadConversations(true));
    moreConversations.hidden = true;
    inbox.append(inboxHead, createForm, searchLabel, inboxStatus, inboxItems, moreConversations);
    const thread = node('section', 'wa-panel wa-thread');
    const threadContent = node('div', 'wa-thread-content');
    const back = button('Voltar às conversas', closeConversation, 'wa-button wa-back');
    thread.append(back, threadContent);
    layout.append(inbox, thread);
    root.append(connection, layout);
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
    let refreshTimer;
    let refreshing = false;

    const workspace = new AbortController();
    const observer = new MutationObserver(() => {
      if (current()) return;
      observer.disconnect();
      workspace.abort();
      conversationRequest?.abort();
      threadRequest?.abort();
      clearTimeout(refreshTimer);
      clearTimeout(searchTimer);
      clearTimeout(pollTimer);
      clearTimeout(expiryTimer);
    });
    observer.observe(host, {childList: true});

    function scheduleRefresh(delay) {
      clearTimeout(refreshTimer);
      if (!current() || document.hidden || refreshing) return;
      refreshTimer = setTimeout(async () => {
        if (!current() || document.hidden) return;
        refreshing = true;
        const now = Date.now();
        const work = [refreshSelectedThread?.()];
        if (now >= nextInboxRefresh) work.push(loadConversations());
        if (now >= nextConnectionRefresh) work.push(readConnection());
        try {
          await Promise.allSettled(work);
        } finally {
          refreshing = false;
          scheduleRefresh(refreshInterval);
        }
      }, delay);
    }

    document.addEventListener('visibilitychange', () => {
      nextInboxRefresh = nextConnectionRefresh = 0;
      scheduleRefresh(0);
    }, {signal:workspace.signal});

    search.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        const value = search.value.trim();
        if (searchTerm === value) return;
        searchTerm = value;
        conversationRequest?.abort();
        conversations = [];
        loadedConversationPages = false;
        conversationCursor = null;
        renderConversations();
        inboxStatus.textContent = 'Buscando conversas…';
        void loadConversations();
      }, 250);
    });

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
          pair.disabled = !connectionAvailable || connectionState === 'connected' || Date.now() < pairUntil;
        }
      }
    }

    function readConnection() {
      nextConnectionRefresh = Date.now() + 15_000;
      return connectionAction('/connection');
    }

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
      const focused = inboxItems.contains(document.activeElement) ? document.activeElement.dataset.threadId : '';
      const top = inboxItems.scrollTop;
      inboxItems.replaceChildren(...conversations.map(row => {
        const item = conversationButton(row, selectedId, openConversation);
        item.dataset.threadId = row.id;
        if (String(row.id) === focused) item.dataset.restoreFocus = 'true';
        return item;
      }));
      inboxItems.querySelector('[data-restore-focus]')?.focus({preventScroll:true});
      inboxItems.scrollTop = top;
      moreConversations.hidden = !conversationCursor;
    }

    async function loadConversations(append = false) {
      if (conversationRequest && !conversationRequest.signal.aborted) return;
      nextInboxRefresh = Date.now() + 10_000;
      const controller = new AbortController();
      conversationRequest = controller;
      update.disabled = moreConversations.disabled = true;
      try {
        const {items, nextCursor} = await request(apiFetch,
          messagePagePath('/conversations', append ? conversationCursor : null, searchTerm),
          {signal:controller.signal});
        if (!current() || controller.signal.aborted) return;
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
      threadRequest?.abort();
      selectedId = null;
      refreshSelectedThread = updateSelectedComposer = undefined;
      layout.removeAttribute('data-thread');
      row?.setAttribute('aria-pressed', 'false');
      threadContent.replaceChildren(node('p', 'wa-thread-empty', 'Selecione uma conversa.'));
      (row || update).focus();
    }

    async function openConversation(id, focus = true) {
      id = String(id);
      if (id === selectedId) return;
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
      const refresh = button('Atualizar mensagens', () => Promise.all([readConnection(), refreshThread()]));
      const contact = button('Abrir contato', () => openContact?.(conversation?.contactId));
      const deal = button('Abrir oportunidade', () => openDeal?.(conversation?.dealId));
      contact.hidden = true;
      deal.hidden = true;
      actions.append(contact, deal, refresh);
      header.append(chatLabel, actions);
      const state = node('p', 'wa-muted', 'Carregando mensagens…');
      state.setAttribute('role', 'status');
      const list = node('ol', 'wa-messages');
      list.setAttribute('aria-label', 'Mensagens da conversa');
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
      input.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        if (!send.disabled) form.requestSubmit();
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
      let loadedMessagePages = false;
      let outboxTimer;
      let outboxVersion = 0;
      let sentItems = [];
      let refreshingThread = false;
      const messages = new Map();
      const bubbles = new Map();
      const older = button('Carregar mensagens anteriores', () => loadMessages(true));
      older.hidden = true;
      threadContent.replaceChildren(header, older, state, list, form);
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
        const visible = new Set(timeline.map(item => item.key));
        for (const [key, {element}] of bubbles) {
          if (visible.has(key)) continue;
          element.remove();
          bubbles.delete(key);
        }
        let next = list.firstElementChild;
        for (const {key, row, pending} of timeline) {
          const signature = JSON.stringify(row);
          let bubble = bubbles.get(key);
          if (!bubble || bubble.signature !== signature) {
            const element = pending ? outgoingLine(row) : messageLine(row, path);
            if (bubble?.element === next) next = next.nextElementSibling;
            bubble?.element.remove();
            bubble = {element, signature};
            bubbles.set(key, bubble);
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
          updateComposer();
        } catch {
          // Keep pending sends visible until a successful refresh confirms their status.
        }
      }

      function pollOutbox() {
        clearTimeout(outboxTimer);
        if (active() && !document.hidden && sentItems.some(row => ['queued', 'sending'].includes(row.status))) {
          outboxTimer = setTimeout(() => void refreshThread(), 1600);
        }
      }

      async function refreshThread() {
        if (refreshingThread || !active()) return;
        refreshingThread = true;
        clearTimeout(outboxTimer);
        try {
          await loadOutbox();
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
            if (item.id != null) {
              outboxVersion++;
              sentItems = [item, ...sentItems.filter(row => row.id !== item.id)];
              renderMessages({scrollToEnd:true});
            }
            void refreshThread();
            pollOutbox();
          }
        } catch (error) {
          draft.feedback = error.message + ' O texto continua no rascunho.';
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
            const title = nameOf(conversation);
            if (heading.textContent !== title) heading.textContent = title;
            const details = [conversation.phone && conversation.name ? prettyPhone(conversation.phone) : '',
              conversation.contactId ? '' : 'Sem contato vinculado'].filter(Boolean).join(' · ');
            if (contactDetails.textContent !== details) {
              contactDetails.replaceChildren(node('p', 'wa-muted', details));
            }
            contact.hidden = !conversation.contactId || !openContact;
            deal.hidden = !conversation.dealId || !openDeal;
            updateComposer();
          }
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
