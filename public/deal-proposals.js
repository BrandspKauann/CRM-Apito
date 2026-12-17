window.DealProposals = (() => {
  const base = '/api/deal-proposals';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const brl = new Intl.NumberFormat('pt-BR', {style:'currency', currency:'BRL'});
  const money = value => brl.format(Number(value));
  const date = value => new Date(value).toLocaleString('pt-BR', {
    dateStyle:'short', timeStyle:'short', timeZone:'America/Sao_Paulo'
  });
  function day(offset = 0) {
    const now = new Date(Date.now() + offset * 86400000);
    return now.toLocaleDateString('sv-SE', {timeZone:'America/Sao_Paulo'});
  }

  const icons = {
    file:'M5 3h9l5 5v13H5zM14 3v6h5M8 13h8m-8 4h6',
    person:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-1a8 6 0 0 1 16 0v1',
    calendar:'M3 9h18M7 3v4m10-4v4M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
    layers:'m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5',
    clock:'M3 11A9 9 0 1 1 5 18M3 5v6h6M12 7v5l3 2',
    close:'M6 6l12 12M18 6 6 18', plus:'M5 12h14M12 5v14',
    back:'M20 12H4m7-7-7 7 7 7', external:'M14 3h7v7m0-7-11 11M11 5H4v15h15v-7',
    trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
    download:'M4 16v5h16v-5M12 3v12m-5-5 5 5 5-5',
    check:'m4 12 5 5L20 6', send:'m3 10 18-7-7 18-3-8zM11 13 21 3',
    link:'m10 14 4-4M8 11l-3 3a4 4 0 0 0 5 5l3-3M16 13l3-3a4 4 0 0 0-5-5l-3 3'
  };
  const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
  const heading = (glyph, label) => `<h3>${icon(glyph)}${label}</h3>`;
  const button = (action, label, glyph, cls = '') =>
    `<button type="button" data-action="${action}" class="dp-btn ${cls}">${glyph ? icon(glyph) : ''}${label}</button>`;
  const field = (label, key, value, attrs = '', type = 'text') =>
    `<label>${label}<input name="${key}" type="${type}" value="${escape(value)}" ${attrs}></label>`;
  const area = (label, key, value, length, hint) =>
    `<label>${label}<textarea name="${key}" maxlength="${length}" rows="2" placeholder="${hint}">${escape(value)}</textarea></label>`;
  const status = {
    approved:'Aprovada', changes:'Ajustes solicitados', declined:'Recusada', queued:'Na fila',
    sent:'Enviada', failed:'Falha no envio', unknown:'Envio sem confirmação', processing:'Em processamento',
    delivered:'Entregue', accepted:'Aceita pelo WhatsApp', manual:'Encaminhada manualmente'
  };
  const channels = {email:'E-mail', whatsapp:'WhatsApp', manual:'Entrega manual'};
  const closed = data => data.eventId || ['Ganho','Perdido','Clientes','Finalizado sem desfecho','Orçamento aprovado'].includes(data.deal?.stage);

  function open({apiFetch = fetch, dealId, contactId, onEvent, onUpdate}) {
    if (document.querySelector('.dp-dialog[open]')) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'dp-dialog';
    dialog.setAttribute('aria-labelledby', 'dp-title');
    dialog.innerHTML = `
      <header class="dp-header">
        <span class="dp-symbol">${icon('file')}</span>
        <div class="dp-title"><h2 id="dp-title" tabindex="-1">Enviar proposta</h2><p></p></div>
        <div class="dp-nav"></div>
        <button class="dp-btn dp-icon" type="button" data-action="close" aria-label="Fechar proposta">${icon('close')}</button>
      </header>
      <div class="dp-notice" role="status" aria-live="polite"></div>
      <form class="dp-editor" autocomplete="off" hidden></form>
      <div class="dp-page"></div>`;
    const find = selector => dialog.querySelector(selector);
    const editor = find('.dp-editor'), page = find('.dp-page'), notice = find('.dp-notice');
    const control = name => editor.elements.namedItem(name);
    const rows = () => [...editor.querySelectorAll('.dp-row')];
    let context, contact, currentDeal, pdfUrl, busy = false, dirty = false;
    let mode = 'loading', reviewAttempt, searchNumber = 0, timer;
    // A contact may have only closed deals. Browse them without replacing an unfinished draft.
    let browsing = null;
    const source = () => browsing || context;

    function report(message = '', error = false) {
      notice.classList.toggle('dp-error', error);
      notice.textContent = message;
    }
    function releasePdf() {
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
      pdfUrl = null;
    }
    function dismiss() {
      if (busy || (dirty && !window.confirm('Descartar as alterações que ainda não foram revisadas?'))) return false;
      dialog.close();
      return true;
    }
    dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
    dialog.addEventListener('close', () => {
      releasePdf();
      clearTimeout(timer);
      dialog.remove();
    }, {once:true});
    document.body.append(dialog);
    dialog.showModal();

    async function request(path, body, pdf = false) {
      const response = await apiFetch(base + path, body ? {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
      } : {cache:'no-store'});
      if (response.ok && pdf) {
        const file = await response.blob();
        if (!file.size || !file.type.startsWith('application/pdf')) throw Error('O PDF está indisponível. Tente novamente.');
        return file;
      }
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw Error(data?.error || 'Não foi possível consultar a proposta.');
      return data;
    }
    async function work(message, run) {
      if (busy) return;
      busy = true;
      dialog.setAttribute('aria-busy', 'true');
      dialog.inert = true;
      report(message);
      try {
        await run();
        if (notice.textContent === message) report();
      } catch (error) {
        report(error.message || 'Não foi possível concluir a operação.', true);
        if (mode === 'loading') page.innerHTML = button('retry', 'Tentar novamente');
      } finally {
        busy = false;
        dialog.inert = false;
        dialog.removeAttribute('aria-busy');
        if (!dialog.contains(document.activeElement)) find('h2').focus({preventScroll:true});
      }
    }
    function notifyChange() {
      Promise.resolve().then(() => onUpdate?.()).catch(() => report('Atualize o CRM para ver as alterações.', true));
    }
    function show(next) {
      mode = next;
      if (mode === 'edit') browsing = null;
      releasePdf();
      report();
      editor.hidden = mode !== 'edit';
      page.hidden = !editor.hidden;
      page.replaceChildren();
      page.className = 'dp-page dp-' + next;
      page.scrollTop = 0;
      find('h2').textContent = {edit:'Enviar proposta', history:'Histórico de propostas', preview:'Revisar proposta'}[mode];
      find('.dp-title p').textContent = source().deal?.name || contact?.name || 'Nova oportunidade';
      const historyLabel = !source().deal && source().deals.length ? 'Histórico' : `Histórico (${source().history.length})`;
      find('.dp-nav').innerHTML = (source().eventId && onEvent ? button('event', 'Abrir evento', 'calendar') : '') +
        (mode !== 'history' ? button('history', historyLabel, 'clock') : '');
      find('h2').focus({preventScroll:true});
    }
    const contextPath = id => '/context?' + (id ? 'dealId=' + encodeURIComponent(id) : 'contactId=' + encodeURIComponent(contactId));
    async function load(id) {
      const data = await request(contextPath(id));
      context = data;
      currentDeal = data.deal;
      contact = data.contact;
      contactId = contact?.id || contactId;
      dirty = false;
      reviewAttempt = null;
      drawEditor();
      if (closed(context)) drawHistory();
    }
    function newDeal(snapshot) {
      currentDeal = null;
      context = {...context, deal:null, history:[], eventId:null};
      reviewAttempt = null;
      dirty = Boolean(snapshot);
      drawEditor(snapshot);
    }

    function contactOptions(list) {
      const found = find('.dp-results');
      found.replaceChildren();
      if (!list.length) found.textContent = 'Nenhum contato encontrado.';
      for (const person of list) {
        const choice = document.createElement('button');
        choice.type = 'button';
        choice.textContent = [person.name, person.company, person.email || person.phone].filter(Boolean).join(' · ');
        choice.onclick = () => {
          const draft = readDraft();
          contact = person;
          contactId = person.id;
          dirty = true;
          drawEditor({...draft, client:person.name, company:currentDeal?.company || person.company, email:person.email, phone:person.phone});
        };
        found.append(choice);
      }
    }
    function attachPicker() {
      const search = control('search');
      contactOptions(context.contacts);
      search.oninput = () => {
        const ticket = ++searchNumber, term = search.value.trim();
        clearTimeout(timer);
        if (!term) return contactOptions(context.contacts);
        find('.dp-results').textContent = 'Buscando…';
        timer = setTimeout(async () => {
          try {
            const list = await request('/contacts?q=' + encodeURIComponent(term));
            if (ticket === searchNumber) contactOptions(list);
          } catch (error) {
            if (ticket === searchNumber) report(error.message, true);
          }
        }, 240);
      };
    }

    function drawEditor(snapshot) {
      clearTimeout(timer);
      ++searchNumber;
      show('edit');
      const data = snapshot || {
        client:contact?.name, company:currentDeal?.company || contact?.company,
        email:contact?.email, phone:contact?.phone, title:currentDeal?.name,
        conditions:'Sinal de 40% para reserva e saldo até 10 dias antes do evento. Formalização por contrato e nota fiscal.'
      };
      const deals = [...context.deals];
      if (currentDeal && !deals.some(d => d.id === currentDeal.id)) deals.unshift(currentDeal);
      const dealField = `<label>Oportunidade<select name="deal">
        ${deals.map(d => `<option value="${escape(d.id)}">${escape(d.name)}${d.stage ? ' · ' + escape(d.stage) : ''}</option>`).join('')}
        ${contact ? '<option value="">Nova oportunidade</option>' : ''}</select></label>
        ${currentDeal ? '' : '<p class="dp-hint">Ao revisar, o CRM criará uma oportunidade para este contato.</p>'}
        ${closed(context) ? '<p class="dp-warning">Oportunidade encerrada. Selecione uma nova oportunidade para enviar outra proposta.</p>' : ''}`;
      const details = contact ? `
        ${field('Nome do contato', 'client', data.client, 'maxlength="180" required')}
        ${field('Empresa', 'company', data.company, 'maxlength="180" placeholder="Obrigatório, exceto em casamento"')}
        ${field('E-mail', 'email', data.email, 'maxlength="254"', 'email')}
        ${field('Telefone com DDD', 'phone', data.phone, 'maxlength="40"', 'tel')}
        ${!context.contact ? button('switch-contact','Trocar contato','person') : ''}` : `
        ${field('Selecione um contato', 'search', '', 'placeholder="Buscar pelo nome"', 'search')}
        <div class="dp-results" role="status"></div>`;
      editor.innerHTML = `
        <div class="dp-scroll">
          <div class="dp-columns">
            <div class="dp-stack">
              <section class="dp-card">${heading('person','Cliente')}${dealField}${details}</section>
              <section class="dp-card">${heading('calendar','Evento')}
                <label>Tipo de evento<select name="occasion"><option value="other">Empresa ou outro evento</option><option value="wedding">Casamento</option></select></label>
                ${field('Nome do evento', 'title', data.title, 'maxlength="160" required')}
                ${field('Local', 'venue', data.venue, 'maxlength="300" required placeholder="Espaço, cidade ou endereço"')}
                <div class="dp-times">
                  ${field('Início', 'startsAt', data.startsAt, 'required', 'datetime-local')}
                  ${field('Término', 'endsAt', data.endsAt, 'required', 'datetime-local')}
                </div>
                <p class="dp-hint">Horários de Brasília</p>
                ${field('Número de convidados', 'guests', data.guests, 'required min="1" max="10000000" step="1"', 'number')}
              </section>
            </div>
            <div class="dp-stack">
              <section class="dp-card">
                ${heading('layers','Produtos e serviços')}
                <div class="dp-pair">
                  <label>Tabela de preços<select name="priceTable"><option value="standard">Padrão</option><option value="direct">Cliente direto</option></select></label>
                  ${field('Ajuste comercial (%)', 'adjustment', data.adjustment ?? 0, 'min="-100" max="100" step="0.01" required', 'number')}
                </div>
                <p class="dp-hint">Use um percentual negativo para desconto ou positivo para acréscimo.</p>
                <div class="dp-add">
                  <select aria-label="Adicionar do catálogo" name="catalog" ${context.catalog.length ? '' : 'disabled'}>
                    <option value="">${context.catalog.length ? 'Adicionar do catálogo' : 'Catálogo vazio'}</option>
                  </select>
                  ${button('add', 'Item livre', 'plus')}
                </div>
                <div class="dp-lines"></div>
              </section>
              <section class="dp-card">
                ${heading('file','Condições e prazos')}
                ${area('Escopo da proposta', 'scope', data.scope, 3200, 'Serviços, duração e entregas previstas')}
                ${area('Condições comerciais', 'conditions', data.conditions, 1500, 'Forma de pagamento, vencimentos e prazos')}
                ${field('Válida até', 'validUntil', data.validUntil >= day() ? data.validUntil : day(15), `required min="${day()}"`, 'date')}
              </section>
            </div>
          </div>
        </div>
        <footer class="dp-footer">
          <div class="dp-price"><span>Total da proposta</span><strong aria-live="polite"></strong><small></small></div>
          <button class="dp-btn dp-primary" type="submit" ${contact && !closed(context) ? '' : 'disabled'}>${icon('file')}Revisar proposta</button>
        </footer>`;
      control('deal').value = currentDeal?.id || '';
      control('deal').onchange = event => {
        const target = event.target.value;
        event.target.value = currentDeal?.id || '';
        if (dirty && !window.confirm('Trocar de oportunidade e descartar as alterações não revisadas?')) return;
        if (target) return work('Carregando oportunidade…', () => load(target));
        newDeal();
      };
      if (!contact) attachPicker();
      const occasion=control('occasion');
      occasion.value=data.occasion||(/^casamento\b/i.test(data.title||'')||data.tipoEvento==='Casamento'?'wedding':'other');
      occasion.onchange=()=>{if(contact)control('company').required=occasion.value!=='wedding';};
      occasion.onchange();
      control('priceTable').value = data.priceTable || 'standard';
      control('priceTable').onchange = updateReferences;
      updateReferences();
      control('catalog').onchange = event => {
        const item = context.catalog.find(i => String(i.id) === event.target.value);
        event.target.value = '';
        if (!item) return;
        const empty = rows().find(row => !row.querySelector('[name=name]').value &&
          !row.querySelector('textarea').value && !row.querySelector('[name=unitPrice]').value);
        if (empty) empty.remove();
        addLine({catalogId:item.id, name:item.name, description:item.description, unitPrice:salePrice(item)}, true);
      };
      for (const item of data.items?.length ? data.items : [{}]) addLine(item);
    }

    const tablePrice = item => item.prices?.[control('priceTable').value];
    const salePrice = item => tablePrice(item) ?? item.price;
    function updateReferences() {
      const catalog = control('catalog');
      catalog.replaceChildren(catalog.options[0], ...context.catalog.map(item => {
        const unit = item.unit ? ' / ' + item.unit : '';
        return new Option(`${item.name} · ${money(salePrice(item))}${unit}`, item.id);
      }));
      // Changing the table only updates suggestions. Existing quotes keep their prices.
      rows().forEach(lineReference);
    }
    function lineReference(line) {
      const note = line.querySelector('.dp-reference');
      if (!note) return;
      const item = context.catalog.find(i => String(i.id) === line.dataset.catalog);
      if (!item) return;
      const price = salePrice(item), suggested = tablePrice(item) != null;
      const label = control('priceTable').selectedOptions[0].text;
      const other = price !== item.price ? ' · Catálogo MeEventos ' + money(item.price) : '';
      note.querySelector('span').textContent = suggested
        ? `Venda de referência · ${label} 2026 · ${money(price)}${other}`
        : `Catálogo MeEventos · ${money(price)} · Sem referência na tabela ${label}`;
      const input = line.querySelector('[name=unitPrice]'), apply = note.querySelector('button');
      apply.textContent = suggested ? 'Aplicar preço da tabela' : 'Aplicar preço do catálogo';
      apply.hidden = input.valueAsNumber === price;
      apply.onclick = () => {
        input.value = price;
        input.focus();
        input.dispatchEvent(new Event('input', {bubbles:true}));
      };
    }
    function addLine(item = {}, focus = false) {
      if (rows().length >= 40) return report('A proposta pode ter até 40 itens.', true);
      const line = document.createElement('div');
      line.className = 'dp-row';
      line.dataset.catalog = item.catalogId || '';
      line.innerHTML = `
        ${field('Produto ou serviço', 'name', item.name, 'required maxlength="180" placeholder="Nome do item"')}
        ${field('Qtd.', 'quantity', item.quantity ?? 1, 'min="0.001" max="99999" step="0.001" required', 'number')}
        ${field('Preço unit. (R$)', 'unitPrice', item.unitPrice ?? '', 'min="0" max="99999999" step="0.01" required placeholder="0,00"', 'number')}
        <div class="dp-line-price"><span>Subtotal</span><strong></strong></div>
        <button type="button" data-action="remove" aria-label="Remover item" class="dp-btn dp-icon">${icon('trash')}</button>
        ${item.catalogId ? '<div class="dp-reference"><span></span><button type="button" hidden></button></div>' : ''}
        <textarea name="description" rows="2" maxlength="3200" aria-label="Descrição do item" placeholder="Descrição do serviço ou produto"></textarea>`;
      line.querySelector('textarea').value = item.description || '';
      find('.dp-lines').append(line);
      lineReference(line);
      if (focus) {
        dirty = true;
        line.querySelector(item.catalogId ? '[name=quantity]' : '[name=name]').focus();
      }
      calculate();
    }
    function calculate() {
      let subtotal = 0;
      const items = rows().map(row => {
        const get = name => row.querySelector(`[name="${name}"]`).value.trim();
        const quantity = Number(get('quantity'));
        const unitPrice = get('unitPrice') === '' ? null : Number(get('unitPrice'));
        const cents = Math.round(Math.round(quantity * 1000) * Math.round(unitPrice * 100) / 1000);
        subtotal += cents;
        row.querySelector('strong').textContent = money(cents / 100);
        return {catalogId:Number(row.dataset.catalog) || null, name:get('name'), description:get('description'), quantity, unitPrice};
      });
      const adjustment = Number(control('adjustment').value);
      const delta = Math.round(subtotal * Math.round(adjustment * 100) / 10000);
      find('.dp-price strong').textContent = money((subtotal + delta) / 100);
      find('.dp-price small').textContent = delta ? `Subtotal ${money(subtotal / 100)} · Ajuste ${money(delta / 100)}` : '';
      return items;
    }
    function readDraft() {
      const draft = {contactId:Number(contact?.id), dealId:Number(currentDeal?.id) || null};
      for (const key of ['client','company','email','phone','occasion','title','venue','startsAt','endsAt','scope','conditions','validUntil','priceTable']) {
        draft[key] = control(key)?.value.trim() || '';
      }
      draft.guests = control('guests').value ? Number(control('guests').value) : null;
      draft.adjustment = Number(control('adjustment').value);
      draft.items = calculate();
      return draft;
    }
    editor.oninput = event => {
      if (['deal','search','catalog'].includes(event.target.name)) return;
      dirty = true;
      if (event.target.name === 'unitPrice') lineReference(event.target.closest('.dp-row'));
      if (['unitPrice','quantity','adjustment'].includes(event.target.name)) calculate();
    };
    editor.onsubmit = event => {
      event.preventDefault();
      if (!contact || busy || closed(context)) return;
      const draft = readDraft();
      if (!draft.startsAt || draft.endsAt <= draft.startsAt) {
        report('Informe início e término em ordem cronológica.', true);
        control(draft.startsAt ? 'endsAt' : 'startsAt').focus();
        return;
      }
      if (!draft.items.length) return report('Adicione pelo menos um produto ou serviço.', true);
      work('Preparando o PDF para revisão…', async () => {
        // Reuse the request ID on a retry so a lost response cannot create another version.
        const key = JSON.stringify(draft);
        if (reviewAttempt?.key !== key) reviewAttempt = {key, requestId:crypto.randomUUID()};
        const result = await request('/review', {...draft, requestId:reviewAttempt.requestId});
        context.contact = contact;
        find('[data-action=switch-contact]')?.remove();
        if (!currentDeal) {
          currentDeal = {id:result.dealId, name:draft.title};
          context.deal = currentDeal;
          drawEditor(draft);
        }
        const snapshot = {...draft, dealId:result.dealId, total:result.total};
        const proposal = context.history.find(p => p.id === result.id) || {
          ...result, snapshot, validUntil:draft.validUntil, deliveries:[]
        };
        if (!context.history.includes(proposal)) context.history.unshift(proposal);
        reviewAttempt.key = JSON.stringify({...draft, dealId:result.dealId});
        dirty = false;
        notifyChange();
        find('[data-action=history]').innerHTML = icon('clock') + `Histórico (${context.history.length})`;
        await preview(proposal, 'edit');
      });
    };

    function state(proposal) {
      const active = source().history.find(p => p.sentAt);
      if (proposal.decision) return status[proposal.decision];
      if (proposal.sentAt && active?.id !== proposal.id) return 'Substituída';
      if (proposal.validUntil < day()) return 'Vencida';
      if (proposal.sentAt) return 'Aguardando resposta';
      return proposal.id === source().history[0]?.id && !closed(source()) ? 'Em revisão' : 'Não enviada';
    }
    function actions(proposal) {
      return (state(proposal) === 'Aguardando resposta' && !closed(source()) && proposal.snapshot?.source!=='apitinho' ? button('link', 'Copiar link de aceite', 'link') : '') +
        (proposal.eventId && !source().eventId && onEvent ? button('event', 'Abrir evento', 'calendar') : '');
    }
    async function history(id = source().deal?.id || source().deals[0]?.id) {
      if (id) {
        browsing = await request(contextPath(id));
        if (browsing.deal.id === currentDeal?.id) {
          context = browsing;
          editor.querySelector('button[type=submit]').disabled = !contact || Boolean(closed(context));
        }
      }
      drawHistory();
    }
    function drawHistory() {
      show('history');
      const data = source();
      page.innerHTML = `
        <div class="dp-scroll">
          <div class="dp-stack">
            ${data.deals.length > 1 ? `<label>Histórico da oportunidade<select name="historyDeal">
              ${data.deals.map(d => `<option value="${escape(d.id)}" ${d.id === data.deal.id ? 'selected' : ''}>${escape(d.name)} · ${escape(d.stage)}</option>`).join('')}
            </select></label>` : ''}
            ${data.history.map(p => `
              <article class="dp-card" data-proposal="${escape(p.id)}">
                <div class="dp-split">
                  <h3>${escape(p.code)} · Versão ${escape(p.version)}</h3>
                  <span class="dp-tag" data-decision="${escape(p.decision)}">${escape(state(p))}</span>
                </div>
                <p><strong>${escape(p.snapshot.title)} · ${money(p.snapshot.total)}</strong> · ${escape(p.snapshot.client)}</p>
                <p class="dp-hint">Criada em ${date(p.createdAt)}${p.sentAt ? ' · Enviada em ' + date(p.sentAt) : ''}${p.decidedAt ? ' · Resposta em ' + date(p.decidedAt) : ''}</p>
                ${p.deliveries.map(d => `<p class="dp-hint">${escape(channels[d.channel])} · ${escape(d.destination)} · ${escape(status[d.status] || d.status)}</p>`).join('')}
                <div class="dp-tools">
                  ${button('preview', 'Ver PDF', 'file')}${actions(p)}
                  ${button('reuse', 'Usar como modelo', 'plus')}
                </div>
              </article>`).join('') || '<p>Nenhuma proposta nesta oportunidade.</p>'}
          </div>
        </div>
        <footer class="dp-footer">${closed(context) && contact ? button('new','Nova oportunidade','plus') : button('edit', 'Voltar à edição', 'back')}${button('history','Atualizar histórico','clock')}</footer>`;
      const select = find('[name=historyDeal]');
      if (select) select.onchange = () => {
        const id = select.value;
        select.value = data.deal.id;
        work('Atualizando histórico…', () => history(id));
      };
    }

    function deliveryPanel(proposal) {
      const {email, phone, client} = proposal.snapshot;
      const options = [['email',email], ['whatsapp',phone]].filter(([channel, dest]) => source().channels[channel] && dest &&
        !proposal.deliveries.some(d => d.channel === channel && d.status !== 'failed'));
      if (state(proposal) !== 'Em revisão') return `
        <p class="dp-tag">${escape(state(proposal))}</p>
        ${actions(proposal)}
        ${button('reuse','Usar como modelo','plus')}`;
      const replaces = source().history.some(p => state(p) === 'Aguardando resposta');
      const pending = proposal.deliveries.some(d => ['unknown','processing','queued'].includes(d.status));
      return `
        ${replaces ? '<p class="dp-warning">A versão anterior continuará válida até o envio desta proposta.</p>' : ''}
        ${pending ? '<p class="dp-warning">Já existe um envio sem confirmação. Confira o histórico antes de encaminhar novamente.</p>' : ''}
        ${options.length ? `
          <form class="dp-delivery">
            <fieldset><legend>Canal e destinatário</legend>
              ${options.map(([channel, dest]) => `<label><input type="radio" required name="channel" value="${channel}">
                <span><strong>${channels[channel]}</strong>${escape(dest)}</span></label>`).join('')}
            </fieldset>
            ${area('Mensagem', 'message', `Olá, ${client}! Segue a proposta da Apito de Mestre para o seu evento.`, 2000, '')}
            <button class="dp-btn dp-primary" type="submit">${icon('send')}Enviar proposta</button>
          </form>` : pending ? '' : '<p class="dp-hint">Sem canal disponível para envio direto. Baixe o PDF e encaminhe ao cliente.</p>'}
        <div class="dp-manual">
          <h4>Encaminhamento manual</h4>
          <p class="dp-hint">O link de aceite do PDF só ficará ativo depois que você registrar o encaminhamento.</p>
          ${button('manual', 'Já encaminhei a proposta', 'check', options.length ? '' : 'dp-primary')}
        </div>`;
    }
    async function preview(proposal, from) {
      const file = await request('/' + proposal.id + '/pdf', null, true);
      show('preview');
      pdfUrl = URL.createObjectURL(file);
      const data = proposal.snapshot;
      page.innerHTML = `
        <div class="dp-document">
          <div class="dp-tools">
            ${button(from === 'edit' ? 'edit' : 'history', from === 'edit' ? 'Voltar para editar' : 'Voltar ao histórico', 'back')}
            <a class="dp-btn" href="${pdfUrl}" target="_blank" rel="noopener">${icon('external')}Abrir PDF</a>
            <a class="dp-btn dp-primary" href="${pdfUrl}" download="${escape(proposal.code)}.pdf">${icon('download')}Baixar PDF</a>
          </div>
          <iframe title="PDF da proposta ${escape(proposal.code)}" src="${pdfUrl}#view=FitH&amp;navpanes=0"></iframe>
        </div>
        <aside data-proposal="${escape(proposal.id)}">
          <div class="dp-summary">
            <small>${escape(proposal.code)} · Versão ${escape(proposal.version)}</small>
            <h3>${escape(data.title)}</h3>
            <p>${escape([data.client, data.company].filter(Boolean).join(' · '))}</p>
            <strong>${money(data.total)}</strong>
          </div>
          ${deliveryPanel(proposal)}
        </aside>`;
      const form = find('.dp-delivery');
      if (form) form.onsubmit = event => {
        event.preventDefault();
        confirmDelivery(proposal, form.elements.channel.value, form.elements.message.value.trim());
      };
    }

    function confirmDelivery(proposal, channel, message) {
      const manual = channel === 'manual', data = proposal.snapshot;
      const destination = channel === 'email' ? data.email : data.phone;
      const prompt = document.createElement('dialog');
      prompt.className = 'dp-confirm';
      prompt.setAttribute('aria-labelledby', 'dp-question');
      prompt.innerHTML = `
        <h2 id="dp-question">Tem certeza de que está tudo certo? Não falta nada?</h2>
        <p><strong>${escape(proposal.code)} · ${money(data.total)}</strong><br>${escape(data.title)}</p>
        <p>${manual ? `Confirmo que já encaminhei o PDF para <strong>${escape(data.client)}</strong>. O registro ativará o link de aceite e não fará outro envio.`
          : `Enviar o PDF para <strong>${escape(data.client)}</strong> por <strong>${channels[channel]}</strong> em <strong>${escape(destination)}</strong>?`}</p>
        ${source().history.some(p => state(p) === 'Aguardando resposta') ? '<p class="dp-warning">Esta versão substituirá a proposta enviada anteriormente.</p>' : ''}
        <div class="dp-tools">
          <button type="button" class="dp-btn" autofocus>Voltar</button>
          <button type="button" class="dp-btn dp-primary">${manual ? 'Confirmar encaminhamento' : 'Confirmar envio'}</button>
        </div>`;
      document.body.append(prompt);
      prompt.onclose = () => prompt.remove();
      prompt.querySelector('button').onclick = () => prompt.close();
      prompt.querySelector('.dp-primary').onclick = () => {
        prompt.close();
        work(manual ? 'Registrando encaminhamento…' : 'Enviando proposta…', async () => {
          const endpoint = '/' + proposal.id + (manual ? '/manual' : '/send');
          const payload = manual ? {confirmed:true} : {confirmed:true, channel, message, requestId:crypto.randomUUID()};
          let result;
          try {
            result = await request(endpoint, payload);
          } catch (error) {
            throw Error(error.message + ' Confira o histórico antes de tentar novamente.');
          }
          notifyChange();
          const failed = result.status === 'failed', uncertain = result.status === 'unknown';
          const outcome = manual ? 'Encaminhamento registrado.' : (status[result.status] || 'Consulte o histórico.');
          const detail = manual ? '' : result.detail || (uncertain ? 'Confira o envio antes de tentar novamente.' : '');
          page.innerHTML = button('history', 'Consultar histórico', 'clock');
          try {
            await history();
            report([outcome, detail].filter(Boolean).join(' '), failed || uncertain);
          } catch {
            report(outcome + ' Não foi possível atualizar o histórico. ' + detail, true);
          }
        });
      };
      prompt.showModal();
    }
    async function copyLink(proposal, element) {
      const {url} = await request('/' + proposal.id + '/link');
      try {
        await navigator.clipboard.writeText(url);
        report('Link de aceite copiado.');
      } catch {
        const host = element.closest('[data-proposal]');
        host.querySelector('.dp-link')?.remove();
        const input = document.createElement('input');
        input.className = 'dp-link';
        input.setAttribute('aria-label', 'Link de aceite');
        input.readOnly = true;
        input.value = url;
        host.append(input);
        report('Selecione e copie o link de aceite.');
      }
    }
    dialog.addEventListener('click', event => {
      const target = event.target.closest('[data-action]');
      if (!target || busy) return;
      const id = target.closest('[data-proposal]')?.dataset.proposal;
      const proposal = source()?.history.find(p => String(p.id) === id);
      switch (target.dataset.action) {
        case 'close': dismiss(); break;
        case 'new': newDeal(); break;
        case 'switch-contact': {
          const draft = readDraft();
          contact = null;
          drawEditor(draft);
          control('search').focus();
          break;
        }
        case 'retry': work('Carregando proposta…', () => load(dealId)); break;
        case 'add': addLine({}, true); break;
        case 'remove':
          target.closest('.dp-row').remove();
          dirty = true;
          calculate();
          if (!rows().length) find('[data-action=add]').focus();
          break;
        case 'event':
          if (dismiss()) onEvent(proposal?.eventId || source().eventId);
          break;
        case 'edit': show('edit'); break;
        case 'history': work('Atualizando histórico…', history); break;
        case 'preview': work('Abrindo PDF…', () => preview(proposal, 'history')); break;
        case 'manual': confirmDelivery(proposal, 'manual'); break;
        case 'link': work('Buscando link de aceite…', () => copyLink(proposal, target)); break;
        case 'reuse':
          if (dirty && !window.confirm('Substituir os dados não revisados pelos desta versão?')) return;
          if (closed(context)) return newDeal(proposal.snapshot);
          reviewAttempt = null;
          dirty = true;
          drawEditor(proposal.snapshot);
          break;
      }
    });
    return work('Carregando proposta…', () => load(dealId));
  }
  return {open};
})();
