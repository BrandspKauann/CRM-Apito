const RecordDialog = (() => {
  const eventDate = new Intl.DateTimeFormat('pt-BR', {dateStyle:'medium', timeZone:'America/Sao_Paulo'});
  const eventTime = new Intl.DateTimeFormat('pt-BR', {hour:'2-digit', minute:'2-digit', hourCycle:'h23', timeZone:'America/Sao_Paulo'});
  const titles = {deals:'Histórico do lead', contacts:'Histórico do contato', companies:'Histórico da empresa'};

  function mountActivity(host, {table, id, apiFetch, updateOrigin}) {
    const section = document.createElement('div');
    section.innerHTML = '<div class="record-section-title"><h3>'+titles[table]+'</h3>'+
      '<button type="button" data-history-expand hidden>Ver histórico completo</button></div>'+
      '<ol class="record-timeline"></ol><p class="record-history-message" role="status"></p>'+
      '<button type="button" data-history-more hidden>Carregar mais</button>'+
      '<button type="button" data-history-retry hidden>Tentar novamente</button>';
    host.replaceChildren(section);
    host.hidden = false;
    const expand = section.querySelector('[data-history-expand]');
    const more = section.querySelector('[data-history-more]');
    const retry = section.querySelector('[data-history-retry]');
    const list = section.querySelector('ol');
    const feedback = section.querySelector('[role=status]');
    const endpoint = '/api/record-activity/'+table+'/'+id;
    let items = [], next = null, expanded = false, failed = false, loading = false, request = 0;

    function render() {
      list.replaceChildren();
      for (const item of expanded ? items : items.slice(0,2)) {
        const timestamp = new Date(item.occurredAt);
        const validTime = Number.isFinite(+timestamp);
        const entry = document.createElement('li');
        entry.className = 'record-timeline-row';
        const time = document.createElement('time');
        if (validTime) {
          time.dateTime = timestamp.toISOString();
          time.textContent = eventDate.format(timestamp)+' · '+eventTime.format(timestamp).replace(':','h');
        }
        const body = document.createElement('span');
        body.textContent = item.text;
        entry.append(time, body);
        list.append(entry);
      }
      expand.hidden = items.length <= 2 && !next;
      expand.textContent = expanded ? 'Ver resumo' : 'Ver histórico completo';
      expand.setAttribute('aria-expanded', String(expanded));
      expand.disabled = loading;
      more.hidden = !expanded || !next;
      more.disabled = loading;
      retry.hidden = !failed;
      feedback.textContent = loading ? 'Carregando histórico…' : failed ? 'Não foi possível carregar o histórico.' :
        items.length ? '' : 'Nenhuma movimentação registrada.';
    }

    async function load(append = false) {
      const sequence = ++request;
      loading = true;
      failed = false;
      render();
      try {
        const response = await apiFetch(endpoint+(append ? '?before='+encodeURIComponent(next) : ''));
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!section.isConnected || sequence !== request) return;
        if (!Array.isArray(data.items)) throw Error();
        items = append ? [...items, ...data.items] : data.items;
        next = typeof data.next === 'string' ? data.next : null;
        if (!append) updateOrigin?.(data);
      } catch {
        if (!section.isConnected || sequence !== request) return;
        failed = true;
      } finally {
        if (section.isConnected && sequence === request) {
          loading = false;
          render();
        }
      }
    }

    expand.onclick = () => { expanded = !expanded; render(); };
    more.onclick = () => void load(true);
    retry.onclick = () => void load();
    void load();
    return () => void load();
  }

  function mountTask(host, {toggle, apiFetch, links, responsible, initial, afterSave}) {
    const editor = document.getElementById('record-task-form');
    const pane = document.createElement('div');
    const separateForm = ' form="record-task-form"';
    pane.className = 'record-task-editor';
    pane.hidden = true;
    pane.innerHTML = '<div class="record-task-fields">'+
      '<label>Título da tarefa<input name="title" maxlength="200" required'+separateForm+'></label>'+
      '<label>Tipo<select name="kind"'+separateForm+'><option value="followup">Retorno</option>'+
      '<option value="meeting">Reunião</option><option value="task">Tarefa</option></select></label>'+
      '<label>Responsável<input name="responsible" maxlength="140" required'+separateForm+'></label>'+
      '<label>Prazo<input type="date" name="due_on" required'+separateForm+'></label>'+
      '<label class="record-full">Observações da tarefa<textarea name="notes" maxlength="2000" rows="2"'+separateForm+'></textarea></label></div>'+
      '<div class="record-task-actions"><button type="button" data-task-cancel>Cancelar tarefa</button>'+
      '<button type="submit"'+separateForm+'>Salvar tarefa</button></div>';
    const feedback = document.createElement('p');
    feedback.className = 'record-task-feedback';
    feedback.setAttribute('role','status');
    host.replaceChildren(pane, feedback);
    toggle.setAttribute('aria-expanded', 'false');
    const submit = pane.querySelector('[type=submit]');
    function close() {
      pane.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      toggle.focus({preventScroll:true});
    }
    toggle.onclick = () => {
      if (!pane.hidden) { close(); return; }
      const prefs = initial();
      editor.reset();
      editor.elements.responsible.value = responsible;
      editor.elements.kind.value = prefs.kind;
      editor.elements.title.value = prefs.title;
      editor.elements.due_on.value = prefs.due_on;
      pane.hidden = false;
      feedback.textContent = '';
      toggle.setAttribute('aria-expanded','true');
      editor.elements.title.focus();
    };
    const cancel = pane.querySelector('[data-task-cancel]');
    cancel.onclick = close;
    editor.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled || pane.hidden) return;
      submit.disabled = cancel.disabled = toggle.disabled = true;
      pane.dataset.saving = 'true';
      feedback.textContent = 'Salvando tarefa…';
      try {
        const response = await apiFetch('/api/commercial-workspace/tasks', {
          method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({...Object.fromEntries(new FormData(editor)),...links}),
        });
        const result = await response.json().catch(() => null);
        if (!response.ok) throw Error(result?.error || 'Não foi possível salvar a tarefa.');
        if (!pane.isConnected) return;
        feedback.textContent = 'Tarefa adicionada ao histórico.';
        toggle.disabled = false;
        close();
        afterSave?.();
      } catch (error) {
        if (pane.isConnected) feedback.textContent = error.message;
      } finally {
        delete pane.dataset.saving;
        submit.disabled = cancel.disabled = toggle.disabled = false;
      }
    };
  }

  return {mountActivity,mountTask};
})();
