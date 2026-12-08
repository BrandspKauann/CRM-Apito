const KommoImport = (() => {
  const endpoint = '/api/integrations/kommo/sync';
  const storageKey = 'kommo-import-in-progress';
  const streamLabels = {
    account: 'Conta', contacts: 'Contatos', companies: 'Empresas', leads: 'Negócios', tasks: 'Tarefas',
    events: 'Eventos', users: 'Usuários', pipelines: 'Funis', catalogs: 'Catálogos', elements: 'Itens',
    notes: 'Notas', links: 'Vínculos', tags: 'Etiquetas', custom_fields: 'Campos personalizados',
    statuses: 'Etapas', roles: 'Perfis', groups: 'Grupos', sources: 'Origens', customers: 'Clientes',
    loss_reasons: 'Motivos de perda', files: 'Arquivos', talks: 'Conversas', segments: 'Segmentos'
  };
  const streamStates = { pending: 'Aguardando', running: 'Em andamento', retrying: 'Aguardando nova tentativa',
    blocked: 'Acesso bloqueado', error: 'Falha', complete: 'Concluído' };
  const number = new Intl.NumberFormat('pt-BR');
  const spaceNumber = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
  function formatSpace(bytes) {
    const gib = 1024 ** 3;
    return bytes >= gib ? spaceNumber.format(bytes / gib) + ' GiB' : spaceNumber.format(bytes / (1024 ** 2)) + ' MiB';
  }
  let snapshot, active = false, generation = 0, notice = '';

  function remember(enabled) {
    try {
      if (enabled) sessionStorage.setItem(storageKey, '1');
      else sessionStorage.removeItem(storageKey);
    } catch { /* A aba ainda pode executar a importação sem armazenamento local. */ }
  }
  function render() {
    const panel = document.querySelector('#kommo-import-panel');
    const button = panel?.querySelector('[data-import-action]');
    if (!button) return;
    const streams = snapshot?.streams || [];
    const state = snapshot?.status;
    const total = streams.reduce((sum, stream) => sum + Number(stream.rows_seen || 0), 0);
    const completed = streams.filter(stream => stream.status === 'complete').length;
    const summary = panel.querySelector('[data-import-summary]');
    const statuses = { idle: 'Pronto para importar.', running: active ? 'Importação em andamento.' : 'Importação disponível para continuar.',
      partial: 'Importação parcial. Consulte as pendências por recurso.', complete: 'Importação concluída.',
      paused: snapshot?.pauseReason === 'capacity' ?
        'Importação pausada para preservar espaço no banco. Após liberar espaço ou ampliar a capacidade, retome do último lote salvo.' :
        'Importação pausada.' };
    summary.textContent = notice || statuses[state] || 'Consultando importação…';
    button.disabled = active || state === 'complete';
    const storage = state === 'paused' && snapshot.pauseReason === 'capacity' ? snapshot.storage : null;
    const capacity = panel.querySelector('[data-import-capacity]');
    capacity.hidden = !storage || ![storage.usedBytes, storage.limitBytes, storage.reserveBytes].every(Number.isFinite);
    if (!capacity.hidden) capacity.textContent = 'Uso do banco: ' + formatSpace(storage.usedBytes) + ' de ' +
      formatSpace(storage.limitBytes) + '. Espaço livre: ' + formatSpace(Math.max(0, storage.limitBytes - storage.usedBytes)) +
      '. Reserva para o CRM: ' + formatSpace(storage.reserveBytes) + '.';
    button.textContent = active ? 'Aguarde…' : state === 'partial' ? 'Tentar recursos pendentes' :
      state === 'paused' ? 'Verificar espaço e retomar' : state === 'running' ? 'Continuar importação' : state === 'complete' ? 'Importação concluída' :
      state === 'idle' ? 'Iniciar importação' : 'Atualizar status';
    const details = panel.querySelector('details');
    details.hidden = streams.length === 0;
    details.querySelector('summary').textContent = number.format(total) + ' registros lidos · ' +
      completed + ' de ' + streams.length + ' recursos concluídos';
    details.querySelector('tbody').innerHTML = streams.map(item => {
      const label = String(item.stream).split('.').map(part => streamLabels[part] || part.replaceAll('_', ' ')).join(' · ');
      return '<tr><th scope="row">' + esc(label) + '</th><td>' + number.format(Number(item.rows_seen) || 0) + '</td><td>' +
        esc(streamStates[item.status] || item.status) + (item.error ? '<small>' + esc(item.error) + '</small>' : '') + '</td></tr>';
    }).join('');
  }
  async function request(method, retry) {
    const options = { method, cache: 'no-store', signal: AbortSignal.timeout(120000) };
    if (method === 'POST') {
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(retry ? { retry: true } : {});
    }
    const response = await apiFetch(endpoint, options);
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(result.streams) ||
        !['idle','running','complete','partial','paused'].includes(result.status)) {
      const error = new Error(result.error || 'Falha ao consultar a importação.');
      error.transient = response.status === 429 || response.status >= 500;
      throw error;
    }
    return result;
  }
  async function run(write, retry = false) {
    if (active) return;
    const current = generation;
    active = true;
    if (write) remember(true);
    notice = write ? 'Importando para o Brain Apito. Mantenha esta aba aberta.' : 'Consultando importação…';
    render();
    let failures = 0;
    try {
      while (current === generation) {
        let result;
        try {
          result = await request(write ? 'POST' : 'GET', retry);
        } catch (error) {
          if (current !== generation) return;
          const temporary = error.transient || ['TimeoutError','TypeError','AbortError'].includes(error.name);
          if (!write || !temporary || ++failures > 6) throw error;
          // O servidor pode ter salvo o lote antes de uma queda da conexão.
          // Reenvie o avanço normal, sem reabrir recursos em erro outra vez.
          retry = false;
          notice = 'Conexão interrompida. Tentando retomar do último lote salvo…';
          render();
          await new Promise(resolve => setTimeout(resolve, Math.min(30000, 1000 * 2 ** failures)));
          continue;
        }
        if (current !== generation) return;
        snapshot = result;
        failures = 0;
        retry = false;
        notice = '';
        render();
        if (!write || result.status !== 'running') break;
        const wait = Number(result.retryAfterMs) || 0;
        if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      }
    } catch (error) {
      if (current === generation) notice = error.message || 'Falha na importação.';
    } finally {
      if (current === generation) {
        if (write) remember(false);
        active = false;
        render();
      }
    }
  }
  function mount(panel) {
    panel.innerHTML = '<section class="kommo-import" aria-label="Importação para o Brain Apito"><h3>Importar para o Brain Apito</h3>' +
      '<p id="kommo-import-summary" data-import-summary role="status"></p>' +
      '<p data-import-capacity hidden></p>' +
      '<details hidden><summary></summary><table><thead><tr><th>Recurso</th><th>Lidos</th><th>Estado</th></tr></thead><tbody></tbody></table></details>' +
      '<div class="integration-actions"><button type="button" data-import-action></button></div></section>';
    panel.querySelector('button').onclick = () => run(Boolean(snapshot), snapshot?.status === 'partial');
    if (active) render();
    else run(false);
  }
  function resume() {
    try { if (sessionStorage.getItem(storageKey)) run(true); }
    catch { /* Armazenamento indisponível neste navegador. */ }
  }
  function endSession() {
    generation++;
    active = false;
    snapshot = undefined;
    notice = '';
    remember(false);
  }

  function mountHealth(panel) {
    const section = document.createElement('section');
    section.className = 'kommo-import';
    section.setAttribute('aria-label','Sincronização automática da Kommo');
    const heading = document.createElement('h3');
    heading.textContent = 'Sincronização automática';
    const notice = document.createElement('p');
    notice.setAttribute('role','status');
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Status por tipo de registro';
    const list = document.createElement('ul');
    details.append(summary,list);
    const refresh = document.createElement('button');
    refresh.type = 'button';
    refresh.textContent = 'Atualizar status';
    const buttons = document.createElement('div');
    buttons.className = 'integration-actions';
    buttons.append(refresh);
    section.append(heading,notice,details,buttons);
    panel.replaceChildren(section);
    const date = new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'});

    async function load() {
      refresh.disabled=true;
      try {
        const response=await apiFetch('/api/integrations/kommo/sync-health',{cache:'no-store'});
        if (!response.ok) throw Error();
        const {streams}=await response.json();
        details.hidden=!streams.length;
        const failing=streams.filter(stream=>stream.consecutive_failures>0).length;
        const covered=streams.map(stream=>stream.covered_through).filter(Boolean).sort();
        const lastRun=streams.map(stream=>stream.last_attempt_at).filter(Boolean).sort().at(-1);
        notice.textContent=!streams.length || !lastRun ? 'Aguardando a primeira execução.' : [
          'Última execução em '+date.format(new Date(lastRun))+'.',
          covered.length===streams.length?'Dados verificados até '+date.format(new Date(covered[0]))+'.':'Verificando o período pendente.',
          failing?failing+' '+(failing===1?'recurso aguarda':'recursos aguardam')+' nova tentativa.':''
        ].filter(Boolean).join(' ');
        list.replaceChildren(...streams.map(stream=>{
          const item=document.createElement('li');
          const since=stream.covered_through ? 'verificado até '+date.format(new Date(stream.covered_through)) : 'verificação inicial em andamento';
          item.textContent=(streamLabels[stream.kind] || stream.kind)+' · '+since+
            (stream.consecutive_failures>0?' · aguardando nova tentativa':'');
          return item;
        }));
      } catch {
        details.hidden=true;
        notice.textContent='Não foi possível consultar o estado da sincronização.';
      } finally {
        refresh.disabled=false;
      }
    }
    refresh.onclick=load;
    void load();
  }
  return { mount, mountHealth, resume, endSession };
})();
