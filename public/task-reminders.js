window.TaskReminders = (() => {
  const base = '/api/task-reminders';
  const bell = document.getElementById('topbar-tasks');
  const panel = document.getElementById('task-reminders-panel');
  const counter = document.getElementById('task-reminder-count');
  const itemsHost = document.getElementById('task-reminder-items');
  const status = document.getElementById('task-reminder-status');
  const soundButton = document.getElementById('task-reminder-sound');
  const desktopButton = document.getElementById('task-reminder-desktop');
  const toast = document.getElementById('task-reminder-toast');
  const toastText = document.getElementById('task-reminder-toast-text');
  const pushOwnerKey = 'crm-apito:reminder-push';
  const desktopSupported = 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
  const soundType = window.AudioContext || window.webkitAudioContext;
  const formatTime = new Intl.DateTimeFormat('pt-BR', {dateStyle:'short', timeStyle:'short', timeZone:'America/Sao_Paulo'});
  let active;
  let pageTitle = document.title;
  let titleTimer;
  let titleEmphasis = true;
  let toastTimer;
  let toastItem;
  let audio;

  function getSaved(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  }
  function save(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch { /* The controls also work without local storage. */ }
  }
  function title() {
    const count = active?.unreadCount ?? 0;
    document.title = document.hidden && count && titleEmphasis
      ? '🔔 '+count+(count === 1 ? ' tarefa pendente · ' : ' tarefas pendentes · ')+pageTitle
      : pageTitle;
  }
  function setTitle(value) { pageTitle = value; title(); }
  function stopFlashingTitle() {
    clearInterval(titleTimer);
    titleEmphasis = true;
    title();
  }
  function flashTitle() {
    stopFlashingTitle();
    if (!document.hidden || !active?.unreadCount || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    titleTimer = setInterval(() => {
      if (!document.hidden || !active?.unreadCount) { stopFlashingTitle(); return; }
      titleEmphasis = !titleEmphasis;
      title();
    }, 1100);
  }
  function closeToast() {
    clearTimeout(toastTimer);
    toastItem = undefined;
    toast.hidden = true;
    toastText.textContent = '';
  }
  function renderControls() {
    bell.disabled = !active;
    soundButton.disabled = !active || !soundType;
    soundButton.textContent = active?.sound ? 'Desativar som' : 'Ativar som';
    soundButton.setAttribute('aria-pressed', String(Boolean(active?.sound)));
    desktopButton.disabled = !desktopSupported || !active?.publicKey || active.desktopBusy;
    desktopButton.textContent = active?.desktop ? 'Desativar avisos no computador' : 'Ativar avisos no computador';
    desktopButton.setAttribute('aria-pressed', String(Boolean(active?.desktop)));
    desktopButton.title = !desktopSupported ? 'Este navegador não oferece notificações em segundo plano.' :
      active?.publicKey ? '' : 'Os avisos no computador estão indisponíveis.';
  }
  function itemKey(item) { return item.id + '/' + item.remind_at; }
  function render() {
    const count = active?.unreadCount ?? 0;
    counter.textContent = count > 99 ? '99+' : String(count);
    counter.hidden = !count;
    bell.setAttribute('aria-label', count ? 'Lembretes de tarefas, '+count+' não lido'+(count === 1 ? '' : 's') : 'Lembretes de tarefas');
    const items = (active?.items ?? []).filter(item => !item.read);
    itemsHost.replaceChildren(...items.map(item => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'task-reminder-item';
      const caption = document.createElement('strong');
      caption.textContent = item.title;
      const detail = document.createElement('small');
      detail.textContent = formatTime.format(new Date(item.remind_at));
      button.append(caption, detail);
      button.addEventListener('click', () => open(item));
      return button;
    }));
    if (!items.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Nenhum lembrete novo.';
      itemsHost.append(empty);
    }
    renderControls();
    title();
  }
  function toggle(open) {
    panel.hidden = !open;
    bell.setAttribute('aria-expanded', String(open));
    if (open) void refresh();
  }
  function beep() {
    if (!audio || audio.state !== 'running') return;
    const oscillator = audio.createOscillator();
    const volume = audio.createGain();
    const at = audio.currentTime;
    oscillator.frequency.setValueAtTime(740,at);
    oscillator.frequency.setValueAtTime(880,at+.11);
    volume.gain.setValueAtTime(.001,at);
    volume.gain.exponentialRampToValueAtTime(.09,at+.026);
    volume.gain.exponentialRampToValueAtTime(.001,at+.24);
    oscillator.connect(volume);
    volume.connect(audio.destination);
    oscillator.start(at);
    oscillator.stop(at+.25);
    oscillator.onended = () => { oscillator.disconnect(); volume.disconnect(); };
  }
  function announce(session, items) {
    if (!items.length) return;
    const key = 'crm-apito:reminder-seen:' + session.username;
    const seen = new Set([...session.seen,...getSaved(key, [])]);
    const fresh = items.filter(item => !seen.has(itemKey(item)));
    if (!fresh.length) return;
    for (const item of fresh) seen.add(itemKey(item));
    session.seen = new Set([...seen].slice(-200));
    save(key, [...session.seen]);
    if (session.sound) beep();
    else { session.waitingSound = true; status.textContent = 'Clique em Ativar som para ouvir os lembretes.'; }
    if (document.hidden) { flashTitle(); return; }
    toastItem = fresh[0];
    toastText.textContent = fresh.length === 1 ? toastItem.title : toastItem.title + ' · +' + (fresh.length-1) + ' lembrete(s)';
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(closeToast, 10000);
  }
  async function refresh() {
    const session = active;
    if (!session || session.pending) return;
    session.pending = true;
    try {
      const response = await session.apiFetch(base, {cache:'no-store', signal:session.controller.signal});
      if (!response.ok || session !== active) return;
      const payload = await response.json();
      if (session !== active) return;
      if (String(payload.user) !== session.username) {
        stop();
        return;
      }
      session.publicKey = payload.publicKey;
      session.items = payload.items;
      session.unreadCount = payload.unreadCount;
      session.items.filter(item => item.read).forEach(item => session.reading.delete(itemKey(item)));
      const pending = session.items.filter(item => !item.read && !session.reading.has(itemKey(item)));
      session.unreadCount = Math.max(pending.length, session.unreadCount - session.items.filter(item =>
        !item.read && session.reading.has(itemKey(item))).length);
      session.items = pending;
      render();
      announce(session, pending);
    } catch { /* A later refresh resumes reminders after a connection failure. */ }
    finally { session.pending = false; }
  }
  async function mutate(session, path, method, body) {
    const headers = {'Content-Type':'application/json'};
    if (path === '/subscription') headers['X-CRM-Reminder-User'] = encodeURIComponent(session.username);
    const response = await session.apiFetch(base+path, {
      method, headers, body:JSON.stringify(body),
      signal:session.controller.signal
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw Error(error?.error || 'Não foi possível salvar a preferência. Tente novamente.');
    }
  }
  function open(item) {
    const session = active;
    if (!session) return;
    const key = itemKey(item);
    if (!session.reading.has(key)) {
      session.reading.add(key);
      session.items = session.items.filter(row => itemKey(row) !== key);
      session.unreadCount = Math.max(0, session.unreadCount - 1);
      render();
      void mutate(session, '/read', 'POST', {id:item.id, remind_at:item.remind_at})
        .catch(() => { session.reading.delete(key); void refresh(); });
    }
    closeToast();
    toggle(false);
    session.openTask(item.id);
  }
  async function loadPushState(session) {
    if (!desktopSupported) return;
    const stored = getSaved(pushOwnerKey, null);
    if (stored?.user !== session.username || Notification.permission !== 'granted') return;
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    if (session !== active) return;
    if (subscription?.endpoint !== stored.endpoint) return;
    await mutate(session, '/subscription', 'PUT', subscription.toJSON());
    if (session === active) {
      session.desktop = true;
      renderControls();
    }
  }
  async function disableDesktop(session) {
    if (!desktopSupported) return;
    const stored = getSaved(pushOwnerKey, null);
    if (stored?.user !== session.username) return;
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    if (session !== active) return;
    try {
      await mutate(session, '/subscription', 'DELETE', {endpoint:stored.endpoint});
    } finally {
      if (session === active && getSaved(pushOwnerKey, null)?.endpoint === stored.endpoint) {
        save(pushOwnerKey, null);
        session.desktop = false;
        if (subscription?.endpoint === stored.endpoint) await subscription.unsubscribe().catch(() => {});
        try {
          const notifications = await registration?.getNotifications();
          notifications?.forEach(notification => notification.close());
        } catch { /* Subscription removal remains effective. */ }
      }
    }
  }
  async function changeDesktop() {
    const session = active;
    if (!session || !desktopSupported || !session.publicKey || session.desktopBusy) return;
    session.desktopBusy = true;
    status.textContent = '';
    renderControls();
    try {
      if (session.desktop) {
        await disableDesktop(session);
        if (session === active) status.textContent = 'Avisos no computador desativados.';
        return;
      }
      const permission = await Notification.requestPermission();
      if (session !== active) return;
      if (permission !== 'granted') {
        status.textContent = permission === 'denied'
          ? 'Permita notificações deste site nas configurações do navegador.'
          : 'Permita as notificações para receber avisos com a guia fechada.';
        return;
      }
      await navigator.serviceWorker.register('/task-reminders-sw.js', {scope:'/'});
      const registration = await navigator.serviceWorker.ready;
      if (session !== active) return;
      const previous = await registration.pushManager.getSubscription();
      if (session !== active) return;
      const stored = getSaved(pushOwnerKey, null);
      if (previous && stored?.user !== session.username) await previous.unsubscribe();
      if (session !== active) return;
      const subscription = await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({
        userVisibleOnly:true, applicationServerKey:session.publicKey
      });
      if (session !== active) return;
      await mutate(session, '/subscription', 'PUT', subscription.toJSON());
      if (session !== active) return;
      save(pushOwnerKey, {user:session.username,endpoint:subscription.endpoint});
      session.desktop = true;
      status.textContent = 'Avisos no computador ativados.';
    } catch (error) {
      if (session === active) status.textContent = error.message || 'Não foi possível ativar os avisos no computador.';
    } finally {
      if (session === active) { session.desktopBusy = false; renderControls(); }
    }
  }
  function stop() {
    if (active) {
      void clearDesktopNotifications(active.username);
      clearInterval(active.timer);
      active.controller.abort();
      active = undefined;
    }
    if (audio) { void audio.close().catch(() => {}); audio = undefined; }
    status.textContent = '';
    toggle(false);
    closeToast();
    stopFlashingTitle();
    render();
  }
  function start({username, apiFetch, openTask, openTasks}) {
    stop();
    const session = {username:String(username), apiFetch, openTask, openTasks,
      controller:new AbortController(), items:[], unreadCount:0, reading:new Set(), seen:new Set(),
      timer:setInterval(refresh, 20000)};
    session.sound = false;
    session.soundPreferred = getSaved('crm-apito:sound:'+session.username, true);
    active = session;
    render();
    void loadPushState(session).catch(() => {});
    void refresh();
  }
  async function clearDesktopNotifications(username) {
    if (!desktopSupported) return;
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(username));
      const recipient = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('');
      const registration = await navigator.serviceWorker.getRegistration('/');
      const notifications = await registration?.getNotifications();
      notifications?.filter(notification => notification.data?.recipient === recipient).forEach(notification => notification.close());
    } catch { /* The subscription is tied to the authenticated session. */ }
  }
  function taskFields(formId) {
    const form = formId ? ' form="'+formId+'"' : '';
    return '<label>Responsável no CRM<select name="assignee_username"'+form+'></select></label>'+
      '<label data-task-external-label hidden>Nome do responsável<input maxlength="140" data-task-external'+form+'></label>'+
      '<input type="hidden" name="responsible"'+form+'>'+
      '<label data-task-time-label>Hora do lembrete<input type="time" name="reminder_time"'+form+'>'+
      '<small class="task-reminder-field-help">Horário de Brasília. Apague a hora para salvar sem lembrete.</small></label>';
  }
  function mountTaskFields(host, {apiFetch, row={}, fallbackUser}) {
    const session = active;
    const select = host.querySelector('select[name=assignee_username]');
    const external = host.querySelector('[data-task-external]');
    const externalLabel = host.querySelector('[data-task-external-label]');
    const responsible = host.querySelector('input[name=responsible]');
    const reminder = host.querySelector('input[name=reminder_time]');
    const reminderLabel = host.querySelector('[data-task-time-label]');
    if (!select) return;
    const username = session?.username ?? fallbackUser ?? '';
    const selected = row.id ? row.assignee_username ?? '' : username;
    const fallbackOptions = new Map();
    if (username) fallbackOptions.set(username, {username,name:username});
    if (selected && !fallbackOptions.has(selected)) fallbackOptions.set(selected, {username:selected,name:row.responsible});
    let people = fallbackOptions;
    let reminderTime = row.id ? row.reminder_time?.slice(0,5) ?? '' : '09:00';
    external.value = row.assignee_username ? '' : row.responsible ?? '';
    function renderOptions(value) {
      select.replaceChildren(...[...people.values()].map(person =>
        new Option(person.name && person.name !== person.username ? person.name+' ('+person.username+')' : person.username,
          person.username)), new Option('Outra pessoa (sem lembrete)', ''));
      select.value = value;
    }
    function sync() {
      const person = people.get(select.value);
      externalLabel.hidden = Boolean(person);
      external.required = !person;
      reminderLabel.hidden = !person;
      reminder.value = person ? reminderTime : '';
      responsible.value = (person?.name || person?.username || external.value).slice(0,140);
    }
    renderOptions(selected);
    sync();
    external.oninput = () => { responsible.value = external.value; };
    select.onchange = sync;
    reminder.oninput = () => { reminderTime = reminder.value; };
    if (!session) return;
    session.assignees ??= apiFetch(base+'/assignees', {cache:'no-store', signal:session.controller.signal})
      .then(async response => {
        if (!response.ok) throw Error('Não foi possível carregar os responsáveis.');
        const result = await response.json();
        return String(result.user) === session.username ? result.items : [];
      }).catch(() => { session.assignees = undefined; return []; });
    void session.assignees.then(choices => {
      if (session !== active || !select.isConnected || !choices.length) return;
      const value = select.value;
      people = new Map([...fallbackOptions,...choices.map(person => [person.username,person])]);
      renderOptions(value);
      sync();
    });
  }
  bell.addEventListener('click', () => toggle(panel.hidden));
  document.addEventListener('click', event => {
    if (!panel.hidden && !panel.contains(event.target) && !bell.contains(event.target)) toggle(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); toggle(false); bell.focus(); }
  });
  document.getElementById('task-reminder-all').addEventListener('click', () => {
    toggle(false);
    active?.openTasks();
  });
  document.getElementById('task-reminder-open').addEventListener('click', () => { if (toastItem) open(toastItem); });
  document.getElementById('task-reminder-dismiss').addEventListener('click', closeToast);
  soundButton.addEventListener('click', async () => {
    const session = active;
    if (!session || !soundType) return;
    if (session.sound) {
      session.sound = false;
      session.soundPreferred = false;
      save('crm-apito:sound:'+session.username,false);
      status.textContent = 'Som desativado nesta sessão.';
    } else {
      try {
        audio ??= new soundType();
        await audio.resume();
        if (session !== active) return;
        session.sound = true;
        session.soundPreferred = true;
        save('crm-apito:sound:'+session.username,true);
        beep();
        session.waitingSound = false;
        status.textContent = 'Som ativado nesta sessão.';
      } catch { status.textContent = 'O navegador não liberou o som.'; }
    }
    renderControls();
  });
  async function unlockAudio() {
    const session=active;
    if (!session || !soundType || !session.soundPreferred || session.sound) return;
    try {
      audio ??= new soundType();
      await audio.resume();
      if (session!==active || audio.state!=='running') return;
      session.sound=true;
      if (session.waitingSound) { beep(); session.waitingSound=false; }
      renderControls();
    } catch { /* O botão Ativar som continua disponível. */ }
  }
  document.addEventListener('pointerdown',unlockAudio);
  document.addEventListener('keydown',unlockAudio);
  desktopButton.addEventListener('click', () => void changeDesktop());
  document.addEventListener('visibilitychange', () => {
    stopFlashingTitle();
      if (!document.hidden) void refresh(); else flashTitle();
  });
  window.addEventListener('focus', () => void refresh());
  return {start, stop, setTitle, refresh, taskFields, mountTaskFields};
})();
