window.Nfse = (() => {
  const endpoint = '/api/nfse';
  const currency = new Intl.NumberFormat('pt-BR', {style: 'currency', currency: 'BRL'});
  const decimal = new Intl.NumberFormat('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const fields = ['customerName', 'customerTaxId', 'competence', 'serviceMunicipality', 'description',
    'nbs', 'taxCode', 'municipalTaxCode'];

  function taxIdText(value) {
    const document = String(value ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase();
    if (/^\d{11}$/.test(document)) return document.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
    if (/^[A-Z0-9]{12}\d{2}$/.test(document)) return document.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5');
    return document;
  }

  function amountInCents(value) {
    const amount = value.trim();
    if (/^\d+\.\d{1,2}$/.test(amount)) return Math.round(Number(amount) * 100);
    if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(amount)) return NaN;
    return Math.round(Number(amount.replaceAll('.', '').replace(',', '.')) * 100);
  }

  function render(host, {apiFetch}) {
    host.innerHTML = `<div class="nfse">
      <p class="nfse-status" data-nfse-status role="status">Carregando rascunhos…</p>
      <button class="nfse-button" data-nfse-retry type="button" hidden>Tentar novamente</button>
      <div class="nfse-workspace" hidden>
        <section class="nfse-issuer" aria-labelledby="nfse-issuer-heading">
          <div>
            <h2 id="nfse-issuer-heading">Emissor Nacional de NFS-e</h2>
            <p class="nfse-issuer-document">CNPJ do prestador <strong data-nfse-issuer></strong></p>
            <p class="nfse-muted">Conclua a emissão no portal oficial. Confira as datas e o local do evento, o ISS e as retenções aplicáveis.</p>
          </div>
          <a class="nfse-button nfse-portal" data-nfse-portal target="_blank" rel="noopener noreferrer">Abrir Emissor Nacional</a>
        </section>
        <div class="nfse-layout">
          <section class="nfse-card" aria-labelledby="nfse-editor-heading">
            <h2 id="nfse-editor-heading">Preparar nota fiscal</h2>
            <form class="nfse-form" autocomplete="off">
              <fieldset>
                <legend>Tomador</legend>
                <div class="nfse-fields">
                  <label>Nome ou razão social<input name="customerName" maxlength="150" required></label>
                  <label>CPF ou CNPJ<input name="customerTaxId" maxlength="18" autocapitalize="characters" required></label>
                </div>
              </fieldset>
              <fieldset>
                <legend>Serviço</legend>
                <div class="nfse-fields">
                  <label>Data de competência<input type="date" name="competence" required></label>
                  <label>Município da prestação<input name="serviceMunicipality" maxlength="120" placeholder="Município/UF" required></label>
                  <label class="nfse-wide">Descrição do serviço<textarea name="description" maxlength="2000" rows="3" required></textarea></label>
                  <label>Item da NBS<input name="nbs" inputmode="numeric" maxlength="13" required></label>
                  <label>Código de tributação nacional<input name="taxCode" maxlength="8" required></label>
                  <label>Código de tributação municipal<input name="municipalTaxCode" maxlength="40" placeholder="Se aplicável"></label>
                  <label>Valor do serviço (R$)<input name="amount" inputmode="decimal" maxlength="20" placeholder="1.250,00" required></label>
                </div>
              </fieldset>
              <p class="nfse-feedback" data-nfse-feedback role="status"></p>
              <div class="nfse-actions">
                <button class="nfse-button nfse-primary" type="submit">Salvar rascunho</button>
                <button class="nfse-button" data-nfse-copy type="button">Copiar dados para o Emissor</button>
              </div>
            </form>
          </section>
          <section class="nfse-card" aria-labelledby="nfse-drafts-heading">
            <div class="nfse-drafts-header">
              <h2 id="nfse-drafts-heading">Rascunhos</h2>
              <div class="nfse-actions">
                <button class="nfse-button" data-nfse-new type="button">Novo rascunho</button>
                <button class="nfse-button" data-nfse-refresh type="button">Atualizar lista</button>
              </div>
            </div>
            <div class="nfse-drafts" data-nfse-drafts></div>
          </section>
        </div>
      </div>
    </div>`;
    const root = host.firstElementChild;
    const pick = selector => root.querySelector(selector);
    const form = pick('.nfse-form');
    const status = pick('[data-nfse-status]');
    const feedback = pick('[data-nfse-feedback]');
    const draftList = pick('[data-nfse-drafts]');
    const newDraft = pick('[data-nfse-new]');
    const refresh = pick('[data-nfse-refresh]');
    const retry = pick('[data-nfse-retry]');
    const copy = pick('[data-nfse-copy]');
    const portal = pick('[data-nfse-portal]');
    let defaults, selected, baseline;
    let drafts = [];
    let busy = false;

    function formValues() {
      return Object.fromEntries([...fields, 'amount'].map(key => [key, form.elements[key].value.trim()]));
    }

    function canSwitchDraft() {
      return baseline === JSON.stringify(formValues()) || window.confirm('Descartar as alterações não salvas deste rascunho?');
    }

    function setBusy(value) {
      busy = value;
      for (const control of root.querySelectorAll('button, fieldset')) control.disabled = value;
    }

    async function request(path, options) {
      const response = await apiFetch(path, options);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(data.error || 'Não foi possível acessar os rascunhos. Tente novamente.');
      return data;
    }

    function drawDrafts() {
      draftList.replaceChildren();
      if (!drafts.length) {
        const empty = document.createElement('p');
        empty.className = 'nfse-muted';
        empty.textContent = 'Os rascunhos salvos aparecem aqui.';
        draftList.append(empty);
        return;
      }
      for (const draft of drafts) {
        const button = document.createElement('button');
        const name = document.createElement('strong');
        const summary = document.createElement('span');
        button.type = 'button';
        button.className = 'nfse-draft';
        button.disabled = busy;
        button.setAttribute('aria-pressed', String(selected?.id === draft.id));
        name.textContent = draft.customerName;
        summary.textContent = `${draft.competence.split('-').reverse().join('/')} · ${currency.format(draft.amountCents / 100)}`;
        button.append(name, summary);
        button.onclick = () => {
          if (canSwitchDraft()) {
            openDraft(draft);
            form.elements.customerName.focus();
          }
        };
        draftList.append(button);
      }
    }

    function openDraft(draft, message = '') {
      selected = draft;
      for (const key of fields) form.elements[key].value = draft?.[key] ?? defaults[key] ?? '';
      form.elements.customerTaxId.value = taxIdText(form.elements.customerTaxId.value);
      form.elements.amount.value = draft ? decimal.format(draft.amountCents / 100) : '';
      baseline = JSON.stringify(formValues());
      pick('#nfse-editor-heading').textContent = draft ? 'Editar rascunho' : 'Preparar nota fiscal';
      feedback.textContent = message;
      drawDrafts();
    }

    async function load() {
      const firstLoad = !defaults;
      setBusy(true);
      if (firstLoad) status.textContent = 'Carregando rascunhos…';
      else feedback.textContent = 'Atualizando a lista…';
      try {
        const data = await request(endpoint);
        if (!root.isConnected) return;
        const url = new URL(data.defaults.portalUrl);
        if (url.origin !== 'https://www.nfse.gov.br') throw Error('Endereço do Emissor Nacional inválido.');
        defaults = data.defaults;
        drafts = data.drafts;
        portal.href = url.href;
        pick('[data-nfse-issuer]').textContent = taxIdText(defaults.issuerTaxId);
        status.textContent = '';
        retry.hidden = true;
        pick('.nfse-workspace').hidden = false;
        if (firstLoad) openDraft(null);
        else {
          drawDrafts();
          feedback.textContent = 'Lista atualizada.';
        }
      } catch (error) {
        if (firstLoad) {
          status.textContent = error.message;
          retry.hidden = !root.isConnected;
        } else feedback.textContent = error.message;
      } finally {
        setBusy(false);
      }
    }

    function dataForAction() {
      const {amount, ...values} = formValues();
      const amountCents = amountInCents(amount);
      if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > 9999999999999) {
        feedback.textContent = 'Informe um valor de serviço válido, como 1.250,00.';
        form.elements.amount.focus();
        return null;
      }
      return {...values, amountCents};
    }

    form.onsubmit = async event => {
      event.preventDefault();
      if (busy || !defaults) return;
      const payload = dataForAction();
      if (!payload) return;
      if (selected) payload.revision = selected.revision;
      setBusy(true);
      feedback.textContent = 'Salvando rascunho…';
      try {
        const data = await request(selected ? `${endpoint}/${encodeURIComponent(selected.id)}` : endpoint, {
          method: selected ? 'PUT' : 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload)
        });
        if (!root.isConnected) return;
        drafts = [data.draft, ...drafts.filter(draft => draft.id !== data.draft.id)];
        openDraft(data.draft, 'Rascunho salvo.');
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        setBusy(false);
      }
    };

    copy.onclick = async () => {
      if (busy || !form.reportValidity()) return;
      const draft = dataForAction();
      if (!draft) return;
      const lines = [
        'CNPJ do prestador: ' + taxIdText(defaults.issuerTaxId),
        'Data de competência: ' + draft.competence.split('-').reverse().join('/'),
        'Nome ou razão social do tomador: ' + draft.customerName,
        'CPF ou CNPJ do tomador: ' + taxIdText(draft.customerTaxId),
        'Município da prestação: ' + draft.serviceMunicipality,
        'Código de tributação nacional: ' + draft.taxCode,
        draft.municipalTaxCode && 'Código de tributação municipal: ' + draft.municipalTaxCode,
        'Item da NBS: ' + draft.nbs,
        'Descrição do serviço: ' + draft.description,
        'Valor do serviço: ' + currency.format(draft.amountCents / 100)
      ].filter(Boolean);
      try {
        await navigator.clipboard.writeText(lines.join('\n'));
        feedback.textContent = 'Dados copiados para preencher no Emissor Nacional.';
      } catch {
        feedback.textContent = 'O navegador não permitiu copiar. Use os campos acima para preencher no Emissor Nacional.';
      }
    };

    refresh.onclick = retry.onclick = load;
    newDraft.onclick = () => {
      if (canSwitchDraft()) {
        openDraft(null);
        form.elements.customerName.focus();
      }
    };
    return load();
  }

  return {mount: render};
})();
