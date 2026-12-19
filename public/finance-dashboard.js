window.FinanceDashboard = (() => {
  const localMonth = new Intl.DateTimeFormat('sv-SE', {year:'numeric',month:'2-digit',timeZone:'America/Sao_Paulo'});
  const monthFormat = new Intl.DateTimeFormat('pt-BR', {month:'long',timeZone:'UTC'});
  const dateFormat = new Intl.DateTimeFormat('pt-BR', {day:'2-digit',month:'2-digit',timeZone:'UTC'});
  const moneyFormat = new Intl.NumberFormat('pt-BR', {style:'currency',currency:'BRL'});
  const compactMoney = new Intl.NumberFormat('pt-BR', {style:'currency',currency:'BRL',notation:'compact',maximumFractionDigits:1});
  const percentFormat = new Intl.NumberFormat('pt-BR', {style:'percent',maximumFractionDigits:1});
  const countFormat = new Intl.NumberFormat('pt-BR');
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const glyphs = {
    balance:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18m-5 5h2"/>',
    revenue:'<path d="M7 5v14m0 0-4-4m4 4 4-4m3-8h7m-7 5h5"/>',
    expense:'<path d="M7 19V5m0 0L3 9m4-4 4 4m3-2h7m-7 5h5"/>',
    result:'<path d="M3 18h18M5 15l5-5 4 2 6-7m-6 0h6v6"/>',
    alert:'<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3h.01"/>',
    week:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2"/>',
    chart:'<path d="M4 4v16h16M8 16v-3m5 3V8m5 8v-5"/>',
  };
  const filters = [
    ['month','Do mês'], ['receivables-overdue','Receitas em atraso'],
    ['payables-overdue','Despesas em atraso'], ['undated','Sem data'],
  ];
  const chartModes = [['net','Resultado'],['revenue','Receitas'],['expense','Despesas']];
  const pageSize = 8;
  let lastMonth;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function svg(tag, attributes) {
    const node = document.createElementNS(svgNamespace, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }

  function icon(name) {
    const node = svg('svg', {viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.65',
      'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'});
    node.innerHTML = glyphs[name];
    return node;
  }

  function button(label, action, className = 'fnd-button') {
    const node = element('button', className, label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  const money = value => value == null ? '—' : moneyFormat.format(value);
  const date = value => value ? dateFormat.format(new Date(value + 'T00:00:00Z')) : 'Sem data';
  const count = (value, singular, plural) => countFormat.format(value) + ' ' + (value === 1 ? singular : plural);
  const inMonth = (row, period) => row.date != null && row.date >= period.start && row.date <= period.end;
  const movementStatus = row => row.overdue ? 'Em atraso' : row.status === 'realized' ? 'Realizado' : 'Previsto';

  function exportMonth(data) {
    const csvCell = value => '"' + String(value ?? '').replace(/^[\s\uFEFF]*[=+@-]/, first => "'" + first).replaceAll('"','""') + '"';
    const rows = [['Descrição','Categoria','Evento','Data','Tipo','Situação','Valor (R$)'].map(csvCell).join(';')];
    for (const row of data.movements.filter(value => inMonth(value,data.period))) {
      const cells = [row.description,row.category,row.eventName,row.date,row.kind === 'revenue' ? 'Receita' : 'Despesa',movementStatus(row)];
      rows.push(cells.map(csvCell).join(';') + ';' + row.amount.toFixed(2).replace('.',','));
    }
    const url = URL.createObjectURL(new Blob(['\uFEFF' + rows.join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const link = element('a');
    link.href = url;
    link.download = 'Financeiro-' + data.period.month + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url),5000);
  }

  function card(title, subtitle, className = '') {
    const node = element('section', ('fnd-card ' + className).trim());
    node.append(element('h2', null, title));
    if (subtitle) node.append(element('p', 'fnd-muted', subtitle));
    return node;
  }

  function metric(title, value, hint, symbol, tone) {
    const node = element('section', 'fnd-card fnd-metric');
    if (tone) node.dataset.tone = tone;
    const graphic = element('span', 'fnd-metric-icon');
    graphic.append(icon(symbol));
    node.append(graphic, element('h2', null, title), element('strong', 'fnd-value', value), element('p','fnd-muted',hint));
    return node;
  }

  function titleFor(period) {
    const name = monthFormat.format(new Date(period.start + 'T00:00:00Z'));
    return name.charAt(0).toUpperCase() + name.slice(1) + ' de ' + period.start.slice(0,4);
  }

  function balanceEditor(accountBalance, apiFetch, reload) {
    const editor = element('details','fnd-balance-editor');
    editor.append(element('summary',null, accountBalance == null ? 'Informar saldo' : 'Atualizar saldo'));
    const form = element('form','fnd-balance-form');
    const label = element('label',null,'Saldo total de hoje (R$)');
    const input = element('input');
    input.inputMode = 'decimal';
    input.autocomplete = 'off';
    input.required = true;
    input.maxLength = 24;
    const submit = element('button','fnd-button','Salvar saldo');
    submit.type = 'submit';
    const result = element('small','fnd-balance-result');
    result.setAttribute('role','status');
    label.append(input);
    form.append(label,element('small',null,'Informe a soma dos saldos das suas contas.'),submit,result);
    editor.append(form);

    form.addEventListener('submit',async event => {
      event.preventDefault();
      const raw = input.value.trim();
      let amount = raw;
      if (/^-?[0-9]{1,3}(\.[0-9]{3})+(,[0-9]{1,2})?$/.test(raw) || /^-?[0-9]+,[0-9]{1,2}$/.test(raw)) {
        amount = raw.replaceAll('.','').replace(',','.');
      }
      if (!/^-?[0-9]+(\.[0-9]{1,2})?$/.test(amount)) {
        result.textContent = 'Informe um valor com até duas casas decimais.';
        input.focus();
        return;
      }
      submit.disabled = true;
      result.textContent = 'Salvando…';
      try {
        const response = await apiFetch('/api/finance-dashboard/balance',{
          method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount}),
        });
        if (!response.ok) {
          const body = await response.json();
          throw Error(body.error || 'Não foi possível salvar o saldo.');
        }
        await reload();
      } catch (error) {
        result.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    });
    return editor;
  }

  function overview(data, apiFetch, reload) {
    const {month, accountBalance, projectedBalance, period} = data;
    const note = entry => entry.planned > 0
      ? percentFormat.format(entry.realized / entry.planned) + ' de ' + money(entry.planned) + ' previsto'
      : 'Sem valores previstos no mês';
    const profitHint = 'Realizado · previsto ' + money(month.plannedNet) +
      (month.plannedMargin == null ? '' : ' · margem ' + percentFormat.format(month.plannedMargin / 100));
    const grid = element('div','fnd-kpis');
    const balance = metric('Saldo em contas hoje',money(accountBalance),accountBalance == null ? 'Saldo bancário não informado.' :
      'Registro manual de ' + date(period.today) + (projectedBalance == null ? '' : ' · Projeção em ' +
      date(period.end) + ' ' + money(projectedBalance)), 'balance','wine');
    balance.append(balanceEditor(accountBalance,apiFetch,reload));
    grid.append(
      balance,
      metric('Recebido no mês',money(month.revenue.realized),note(month.revenue),'revenue','green'),
      metric('Pago no mês',money(month.expense.realized),note(month.expense),'expense','purple'),
      metric('Resultado do mês',money(month.realizedNet),profitHint,'result',month.realizedNet < 0 ? 'red' : 'rose'),
    );
    return grid;
  }

  function aging(data, goTo) {
    const box = element('div','fnd-aging');
    const {overdue, nextSevenDays, period, month} = data;
    const amounts = [
      ['A receber em atraso', overdue.revenue, month.revenue, 'receivables-overdue'],
      ['A pagar em atraso', overdue.expense, month.expense, 'payables-overdue'],
    ];
    for (const [title, late, monthly, filter] of amounts) {
      const item = metric(title, money(late.amount),
        count(late.count,'lançamento','lançamentos') + ' · ' + money(monthly.overdue) + ' do mês selecionado',
        'alert', late.count ? 'red' : 'rose');
      if (late.count) item.append(button('Ver lançamentos',() => goTo(filter),'fnd-link'));
      box.append(item);
    }
    const week = card('Próximos 7 dias',date(period.today) + ' a ' + date(period.nextWeekEnd),'fnd-week');
    const weekPairs = element('dl','fnd-week-grid');
    for (const [text,value,tone] of [['Entra',nextSevenDays.revenue,'positive'],['Sai',nextSevenDays.expense,'negative']]) {
      const pair = element('div',tone);
      pair.append(element('dt',null,text),element('dd',null,money(value)));
      weekPairs.append(pair);
    }
    week.append(weekPairs,element('p','fnd-week-total','Saldo do período  ' + money(nextSevenDays.net)));
    box.append(week);
    return box;
  }

  function weeks(flow, mode) {
    const bins = [];
    for (let start = 0; start < flow.length; start += 7) {
      const rows = flow.slice(start,start + 7);
      const fresh = {label:date(rows[0].date) + '–' + date(rows.at(-1).date),short:rows[0].date.slice(-2) + '–' + rows.at(-1).date.slice(-2),planned:0,realized:0};
      for (const row of rows) {
        const revenue = mode !== 'expense';
        const expense = mode !== 'revenue';
        const sign = mode === 'net' ? -1 : 1;
        fresh.planned += (revenue ? row.plannedRevenue : 0) + (expense ? sign * row.plannedExpense : 0);
        fresh.realized += (revenue ? row.realizedRevenue : 0) + (expense ? sign * row.realizedExpense : 0);
      }
      bins.push(fresh);
    }
    return bins;
  }

  function table(headers, rows) {
    const scroll = element('div','fnd-table-wrap');
    const grid = element('table','fnd-table');
    const head = grid.createTHead().insertRow();
    for (const name of headers) {
      const th = element('th',null,name);
      th.scope = 'col';
      head.append(th);
    }
    const body = grid.createTBody();
    for (const values of rows) {
      const row = body.insertRow();
      for (const value of values) {
        const cell = row.insertCell();
        cell.dataset.stat = headers[cell.cellIndex];
        if (value instanceof Node) cell.append(value);
        else cell.textContent = value;
      }
    }
    scroll.append(grid);
    return scroll;
  }

  function cashChart(data) {
    const panel = card('Fluxo de caixa','Totais semanais por vencimento ou pagamento','fnd-cash');
    if (!data.month.revenue.count && !data.month.expense.count) {
      const empty = element('div','fnd-chart-empty');
      empty.append(icon('chart'),element('strong',null,'Nenhum lançamento no mês'),element('span',null,'O gráfico é preenchido conforme os lançamentos são registrados.'));
      panel.append(empty);
      return panel;
    }
    const bar = element('div','fnd-segment');
    bar.setAttribute('role','group');
    bar.setAttribute('aria-label','Visão do fluxo de caixa');
    const canvas = element('div','fnd-chart');
    const legend = element('ul','fnd-chart-legend');
    for (const [key,text] of [['planned','Previsto'],['realized','Realizado']]) {
      const entry = element('li',null,text);
      entry.dataset.series = key;
      legend.append(entry);
    }
    const details = element('details','fnd-chart-values');
    details.append(element('summary',null,'Ver valores do gráfico'));
    const allValues = element('div');
    details.append(allValues);
    const controls = new Map(chartModes.map(([key,title]) => [key,button(title,() => draw(key),'fnd-segment-button')]));
    bar.append(...controls.values());
    panel.append(bar,legend,canvas,details);

    function draw(mode) {
      for (const [key,control] of controls) control.setAttribute('aria-pressed',String(mode === key));
      const bins = weeks(data.flow,mode);
      const values = bins.flatMap(b => [b.planned,b.realized]);
      const strong = Math.max(...values,0), weak = Math.min(...values,0);
      const high = strong || (weak ? 0 : 1);
      const step = (high - weak) / 4;
      const left = 86, right = 594, top = 16, bottom = 191;
      const position = value => bottom - (value - weak) * (bottom - top) / (high - weak);
      const baseline = position(0);
      const graph = svg('svg',{viewBox:'0 0 610 224',role:'img','aria-label':'Gráfico semanal de valores previstos e realizados'});
      for (let tick = 0; tick <= 4; tick++) {
        const value = weak + tick * step;
        const y = position(value);
        const line = svg('line',{x1:left,y1:y,x2:right,y2:y,class:'fnd-chart-grid'});
        const label = svg('text',{x:left - 8,y:y + 4,'text-anchor':'end'});
        label.textContent = compactMoney.format(value);
        graph.append(line,label);
      }
      graph.append(svg('line',{x1:left,y1:baseline,x2:right,y2:baseline,class:'fnd-chart-zero'}));
      const gap = (right - left) / bins.length;
      const width = Math.min(21,gap / 4);
      for (const [index,bin] of bins.entries()) {
        const center = left + gap * (index + .5);
        for (const [key,shift,title] of [['planned',-width - 3,'Previsto'],['realized',3,'Realizado']]) {
          const value = bin[key];
          if (!value) continue;
          const y = position(value);
          const rect = svg('rect',{x:center + shift,y:Math.min(baseline,y),width,height:Math.abs(baseline - y),rx:3,class:'fnd-bar-' + key});
          const hint = svg('title',{});
          hint.textContent = bin.label + ' · ' + title + ' ' + money(value);
          rect.append(hint);
          graph.append(rect);
        }
        const label = svg('text',{x:center,y:212,'text-anchor':'middle'});
        label.textContent = bin.short;
        graph.append(label);
      }
      canvas.replaceChildren(graph);
      allValues.replaceChildren(table(['Dias','Previsto','Realizado'],bins.map(bin => [bin.label,money(bin.planned),money(bin.realized)])));
    }

    draw('net');
    return panel;
  }

  function comparison(data) {
    const panel = card('Previsto × realizado',titleFor(data.period),'fnd-comparison');
    for (const [title,caption,entry,tone] of [
      ['Receitas','Recebido',data.month.revenue,'positive'], ['Despesas','Pago',data.month.expense,'negative'],
    ]) {
      const row = element('section','fnd-comparison-type ' + tone);
      const header = element('div','fnd-comparison-head');
      header.append(element('h3',null,title + ' (' + countFormat.format(entry.count) + ')'),element('strong',null,money(entry.planned)));
      row.append(header);
      if (entry.planned > 0) {
        const meter = element('progress','fnd-progress');
        meter.max = entry.planned;
        meter.value = Math.min(entry.realized,entry.planned);
        meter.setAttribute('aria-label',caption + ' de ' + title.toLowerCase());
        row.append(meter);
      }
      const breakdown = element('dl','fnd-breakdown');
      for (const [name,value] of [[caption,entry.realized],['Vencido',entry.overdue],['A vencer',entry.upcoming]]) {
        const line = element('div');
        line.append(element('dt',null,name),element('dd',null,money(value)));
        breakdown.append(line);
      }
      row.append(breakdown);
      panel.append(row);
    }
    return panel;
  }

  function listPager(container, rows, draw) {
    let current = 0;
    function render() {
      const first = current * pageSize;
      const end = Math.min(first + pageSize,rows.length);
      container.replaceChildren(draw(rows.slice(first,end)));
      if (rows.length <= pageSize) return;
      const pager = element('div','fnd-pager');
      const back = button('Anterior',() => change(current - 1, false));
      const forward = button('Próxima',() => change(current + 1, true));
      back.disabled = current === 0;
      forward.disabled = end === rows.length;
      const range = element('span','fnd-muted',(first + 1) + '–' + end + ' de ' + countFormat.format(rows.length));
      range.setAttribute('aria-live','polite');
      pager.append(range,back,forward);
      container.append(pager);
    }
    function change(index,forward) {
      current = index;
      render();
      const controls = container.querySelectorAll('.fnd-pager button');
      const next = controls[Number(forward)];
      (next.disabled ? controls[Number(!forward)] : next).focus();
    }
    render();
  }

  function eventsPanel(data, openEvent, openOperations) {
    const panel = card('Resultado dos eventos','Receitas e despesas do mês agrupadas por evento.');
    if (!data.events.length) {
      panel.append(element('p','fnd-empty','Os resultados aparecem após o primeiro lançamento ligado a um evento.'));
      if (openOperations) panel.append(button('Abrir Produção',openOperations,'fnd-link'));
      return panel;
    }
    const list = element('div');
    listPager(list,data.events,rows => table(['Evento','Recebido','Pago','Realizado','Previsto'],rows.map(row => [
      openEvent ? button(row.name,() => openEvent(row.id),'fnd-link') : row.name, money(row.realizedRevenue),
      money(row.realizedExpense),money(row.realizedNet),money(row.plannedRevenue - row.plannedExpense),
    ])));
    panel.append(list);
    return panel;
  }

  function movementPanel(data, openEvent, openOperations) {
    const panel = card('Movimentações','Acompanhe os lançamentos do mês, os atrasados e os que estão sem data.');
    const heading = panel.querySelector('h2');
    heading.tabIndex = -1;
    const group = element('div','fnd-segment fnd-movement-filters');
    group.setAttribute('role','group');
    group.setAttribute('aria-label','Filtrar movimentações');
    const list = element('div','fnd-movement-list');
    const map = new Map(filters.map(([key,label]) => [key,button(label,() => choose(key),'fnd-segment-button')]));
    group.append(...map.values());
    panel.append(group,list);

    function choose(filter, scroll = false) {
      for (const [key,node] of map) node.setAttribute('aria-pressed',String(filter === key));
      const rows = data.movements.filter(row => {
        if (filter === 'undated') return !row.date;
        if (filter === 'month') return inMonth(row,data.period);
        return row.overdue && row.kind === (filter === 'receivables-overdue' ? 'revenue' : 'expense');
      });
      if (!rows.length) {
        const note = element('p','fnd-empty',filter === 'month' ? 'Nenhum lançamento neste mês.' : 'Nenhum lançamento neste filtro.');
        list.replaceChildren(note);
        if (openOperations && !data.movements.length) list.append(button('Registrar em Produção',openOperations,'fnd-link'));
      } else {
        listPager(list,rows,items => table(['Lançamento','Evento','Data','Situação','Valor'],items.map(row => {
          const description = element('div','fnd-movement-name');
          description.append(element('strong',null,row.description || 'Lançamento'),element('small','fnd-muted',
            (row.kind === 'revenue' ? 'Receita' : 'Despesa') + (row.category ? ' · ' + row.category : '')));
          const statusText = movementStatus(row);
          const status = element('span','fnd-status',statusText);
          status.dataset.status = row.overdue ? 'late' : row.status;
          return [description,openEvent && row.eventId != null ? button(row.eventName,() => openEvent(row.eventId),'fnd-link') :
            row.eventName || '—',date(row.date),status,money(row.amount)];
        })));
      }
      if (scroll) {
        heading.focus({preventScroll:true});
        panel.scrollIntoView({block:'start'});
      }
    }
    choose('month');
    return {panel,choose};
  }

  function mount(host, {apiFetch, openEvent, openOperations} = {}) {
    const root = element('div','fnd');
    const toolbar = element('div','fnd-toolbar');
    const selector = element('div','fnd-period');
    const monthField = element('label',null,'Mês');
    const month = element('select');
    for (let i = 1; i <= 12; i++) {
      const label = monthFormat.format(new Date(Date.UTC(2024,i - 1,1)));
      month.add(new Option(label.charAt(0).toUpperCase() + label.slice(1),String(i).padStart(2,'0')));
    }
    const yearField = element('label',null,'Ano');
    const year = element('input');
    year.type = 'number';
    year.min = '1900';
    year.max = '9999';
    year.step = '1';
    year.inputMode = 'numeric';
    const currentMonth = lastMonth || localMonth.format(new Date());
    month.value = currentMonth.slice(5,7);
    year.value = currentMonth.slice(0,4);
    monthField.append(month);
    yearField.append(year);
    selector.append(monthField,yearField);
    const content = element('div','fnd-body');
    const feedback = element('p','fnd-feedback');
    feedback.setAttribute('role','status');
    let movements, report;
    const jump = button('Movimentações',() => movements?.choose('month',true),'fnd-button fnd-primary');
    const download = button('Exportar CSV',() => { if (report) exportMonth(report); });
    jump.disabled = true;
    download.disabled = true;
    const actions = element('div','fnd-toolbar-actions');
    actions.append(download,jump);
    toolbar.append(selector,actions);
    root.append(toolbar,feedback,content);
    host.replaceChildren(root);
    let activeRequest;

    async function load() {
      if (!root.isConnected) return;
      if (!year.checkValidity() || !year.value || !/^[0-9]{4}$/.test(year.value)) {
        feedback.textContent = 'Informe um ano com quatro dígitos.';
        return;
      }
      const selected = year.value + '-' + month.value;
      lastMonth = selected;
      activeRequest?.abort();
      const request = new AbortController();
      activeRequest = request;
      movements = null;
      report = null;
      jump.disabled = true;
      download.disabled = true;
      content.replaceChildren();
      content.setAttribute('aria-busy','true');
      feedback.textContent = 'Carregando os dados financeiros…';
      try {
        const response = await apiFetch('/api/finance-dashboard?month=' + selected,{signal:request.signal});
        const data = await response.json();
        if (!response.ok) throw Error(data.error || 'Não foi possível carregar os dados financeiros.');
        if (request.signal.aborted || !root.isConnected) return;
        report = data;
        movements = movementPanel(data,openEvent,openOperations);
        const charts = element('div','fnd-charts');
        charts.append(cashChart(data),comparison(data));
        const notice = data.undatedCount ? count(data.undatedCount,'lançamento sem data ficou','lançamentos sem data ficaram') +
          ' fora dos totais por mês.' : '';
        feedback.textContent = notice;
        content.append(overview(data,apiFetch,load),aging(data,filter => movements.choose(filter,true)),charts,
          eventsPanel(data,openEvent,openOperations),movements.panel);
        jump.disabled = false;
        download.disabled = !data.movements.some(row => inMonth(row,data.period));
      } catch (error) {
        if (request.signal.aborted || !root.isConnected) return;
        feedback.textContent = error.message;
        content.append(button('Tentar novamente',load));
      } finally {
        if (activeRequest === request) content.removeAttribute('aria-busy');
      }
    }

    month.addEventListener('change',load);
    year.addEventListener('change',load);
    void load();
  }

  return {mount};
})();
