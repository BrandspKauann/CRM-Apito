window.SmtpSettings = (() => {
  const endpoint = '/api/integrations/smtp';
  const google = 'smtp.gmail.com';
  const dates = new Intl.DateTimeFormat('pt-BR', {timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});

  function mount(card, {apiFetch}) {
    card.className = 'integration-card smtp-card';
    card.setAttribute('aria-labelledby','smtp-title');
    card.innerHTML = `
      <div class="smtp-header">
        <span class="smtp-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
            <rect x="2" y="4" width="20" height="16" rx="3"/><path d="m3 6 9 7 9-7"/>
          </svg>
        </span>
        <div class="integration-name">
          <h2 id="smtp-title">E-mail da empresa <span>SMTP</span></h2>
          <p data-smtp-account>Configure a conexão SMTP.</p>
        </div>
        <span class="status is-checking" data-smtp-status role="status">Consultando…</span>
        <button type="button" class="smtp-toggle" aria-expanded="false" aria-controls="smtp-panel" hidden></button>
      </div>
      <div class="smtp-overview" hidden>
        <span data-smtp-saved></span>
        <button type="button" data-smtp-refresh>Atualizar status</button>
      </div>
      <form id="smtp-panel" method="post" autocomplete="off" hidden>
        <fieldset>
          <legend class="sr-only">Configuração SMTP</legend>
          <div class="smtp-fields">
            <label>Provedor de e-mail
              <select name="host" required>
                <option value="smtp.gmail.com">Google Workspace / Gmail</option>
                <option value="smtp.hostinger.com">Hostinger Email</option>
              </select>
              <small data-smtp-server></small>
            </label>
            <label>Porta e segurança
              <select name="port" required>
                <option value="465">465 · SSL/TLS</option>
                <option value="587">587 · STARTTLS</option>
              </select>
            </label>
            <label>E-mail do remetente
              <input name="username" type="email" maxlength="254" placeholder="contato@apitodemestre.com.br"
                autocomplete="off" autocapitalize="none" spellcheck="false" required>
            </label>
            <div class="smtp-secret">
              <label for="smtp-password">Senha do e-mail</label>
              <div class="smtp-secret-input">
                <input name="password" id="smtp-password" type="password" maxlength="1024" required
                  autocomplete="new-password" autocapitalize="none" spellcheck="false" aria-describedby="smtp-guide">
                <button type="button" data-smtp-reveal aria-controls="smtp-password">Mostrar</button>
              </div>
              <small id="smtp-guide">
                <span data-smtp-google>Use uma
                  <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">senha de app do Google ↗</a> se a conta permitir.
                </span>
                <span data-smtp-hostinger hidden>Use a senha da caixa de e-mail da Hostinger.</span>
              </small>
            </div>
          </div>
          <div class="smtp-footer">
            <small>O teste não envia e-mails.</small>
            <div class="integration-actions">
              <button type="button" data-smtp-test>Testar</button>
              <button type="submit">Salvar</button>
            </div>
          </div>
        </fieldset>
      </form>
      <p class="smtp-feedback" role="status" aria-live="polite"></p>
      <button type="button" data-smtp-reload hidden>Recarregar configuração</button>`;

    const $ = selector => card.querySelector(selector);
    const form = $('form');
    const {host,port,username,password} = form.elements;
    const toggle = $('.smtp-toggle');
    const reload = $('[data-smtp-reload]');
    const reveal = $('[data-smtp-reveal]');
    const refresh = $('[data-smtp-refresh]');
    const feedback = $('.smtp-feedback');
    const status = $('[data-smtp-status]');
    let settings, busy = false, outdated = false;

    function notice(message = '',tone = '') {
      feedback.textContent = message;
      feedback.dataset.tone = tone;
    }
    function badge(message,tone = 'checking') {
      status.textContent = message;
      status.className = 'status is-'+tone;
    }
    function lock(state) {
      busy = state;
      card.setAttribute('aria-busy',String(state));
      $('fieldset').disabled = state || outdated;
      toggle.disabled = state || outdated;
      reload.disabled = refresh.disabled = state;
    }
    function mask(visible) {
      password.type = visible ? 'text' : 'password';
      reveal.textContent = visible ? 'Ocultar' : 'Mostrar';
      reveal.setAttribute('aria-label',reveal.textContent+' senha');
    }
    function explain() {
      const gmail = host.value === google;
      const reuse = settings.configured && host.value === settings.host &&
        username.value.trim().toLowerCase() === settings.username?.toLowerCase();
      password.required = !reuse;
      password.placeholder = reuse ? 'Em branco para manter a senha' : gmail ? 'Senha de app do Google' : 'Senha da caixa de e-mail';
      $('[data-smtp-server]').textContent = host.value;
      $('[data-smtp-google]').hidden = !gmail;
      $('[data-smtp-hostinger]').hidden = gmail;
    }
    function expand(open) {
      form.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? 'Cancelar' : settings.configured ? 'Gerenciar SMTP' : 'Conectar via SMTP';
      password.value = '';
      mask(false);
      host.value = settings.senderLocked ? google : settings.host || google;
      host.disabled = Boolean(settings.senderLocked);
      port.value = String(settings.port || 465);
      username.value = settings.username || '';
      username.readOnly = Boolean(settings.senderLocked);
      if (open) explain();
      refresh.hidden = open;
      notice();
    }
    function draw(result) {
      settings = result;
      outdated = false;
      reload.hidden = true;
      toggle.hidden = !settings.canConfigure;
      $('.smtp-overview').hidden = !settings.configured || !settings.canConfigure;
      $('[data-smtp-account]').textContent = settings.username || 'Configure a conexão SMTP.';
      const date = settings.updatedAt && new Date(settings.updatedAt);
      $('[data-smtp-saved]').textContent = date && Number.isFinite(date.getTime())
        ? 'Salvo em '+dates.format(date)+' (Brasília)' : 'Configuração salva';
      expand(false);
      badge(settings.configured ? 'Configurado' : 'Não configurado');
      if (!settings.canConfigure) notice('A configuração está disponível para a conta administradora e a conta comercial da Apito.');
    }
    async function request(method, payload) {
      const options = {method,cache:'no-store'};
      if (payload) {
        options.headers = {'Content-Type':'application/json'};
        options.body = JSON.stringify(payload);
      }
      const response = await apiFetch(endpoint+(method==='POST'?'/test':''),options);
      const result = await response.json();
      if (!response.ok) {
        const failure = new Error(result.error || 'Não foi possível validar o acesso.');
        failure.status = response.status;
        throw failure;
      }
      return result;
    }
    async function load() {
      if (busy) return;
      lock(true);
      badge('Consultando…');
      notice();
      try {
        const result = await request('GET');
        if (card.isConnected) draw(result);
      } catch {
        badge('Consulta indisponível','disconnected');
        notice('Não foi possível consultar o e-mail da empresa. Tente carregar a configuração novamente.','error');
        reload.hidden = false;
      } finally { lock(false); }
    }
    async function verify(save) {
      if (busy || outdated || !settings?.canConfigure || !form.reportValidity()) return;
      const savedAccount = settings.configured && !password.required && !password.value &&
        Number(port.value)===Number(settings.port);
      lock(true);
      mask(false);
      notice('Verificando SMTP…');
      try {
        const result = await request(save?'PUT':'POST',{
          host:host.value,port:Number(port.value),username:username.value.trim(),
          password:password.value,revision:Number(settings.revision || 0)
        });
        if (!card.isConnected) return;
        if (save) {
          if (!result.configured) throw Error();
          draw(result);
        } else if (!result.verified) throw Error();
        if (result.verified && (save || savedAccount)) badge('Verificado agora','verified');
        notice(save ? 'Configuração SMTP salva.' : savedAccount ? 'Acesso SMTP confirmado.' : 'Conexão verificada. Clique em “Salvar” para usar estes dados.','success');
      } catch (error) {
        if (error.status===409) {
          outdated = true;
          password.value = '';
          reload.hidden = false;
          badge('Atualize os dados');
          notice('A configuração mudou em outra sessão. Recarregue os dados antes de salvar.','error');
        } else {
          if (savedAccount) badge('Verifique o acesso','disconnected');
          notice(error.status ? error.message + (settings.configured?' A configuração anterior foi mantida.':'') :
            'Não foi possível confirmar a operação. Recarregue os dados para conferir.','error');
          if (!error.status) reload.hidden = false;
        }
      } finally {
        lock(false);
        if (form.hidden) toggle.focus();
      }
    }

    toggle.onclick = () => expand(form.hidden);
    reload.onclick = refresh.onclick = load;
    reveal.onclick = () => mask(password.type==='password');
    host.onchange = () => { password.value = ''; mask(false); explain(); };
    form.oninput = () => { notice(); explain(); };
    $('[data-smtp-test]').onclick = () => verify(false);
    form.onsubmit = event => { event.preventDefault(); void verify(true); };
    void load();
  }
  return {mount};
})();
