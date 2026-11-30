window.IntelligentDashboard = (() => {
  const endpoint = '/api/dashboard';
  const labels = {1: '1 mês', 3: '3 meses', 6: '6 meses'};
  const dayFormat = new Intl.DateTimeFormat('pt-BR', {day:'2-digit', month:'short', year:'numeric', timeZone:'UTC'});
  const integer = new Intl.NumberFormat('pt-BR', {maximumFractionDigits:0});
  const decimal = new Intl.NumberFormat('pt-BR', {maximumFractionDigits:2});
  const signed = new Intl.NumberFormat('pt-BR', {maximumFractionDigits:1, signDisplay:'always'});
  const moneyFormats = new Map();
  let lastChoice = 1;
  let stopLastView;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, action, className) {
    const node = el('button', className, text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function number(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
    return null;
  }

  function format(value, metric) {
    const numeric = number(value);
    if (numeric === null) return '—';
    if (metric.format === 'currency') {
      const currency = /^[A-Z]{3}$/.test(metric.currency || '') ? metric.currency : 'BRL';
      if (!moneyFormats.has(currency)) moneyFormats.set(currency, new Intl.NumberFormat('pt-BR', {style:'currency', currency}));
      return moneyFormats.get(currency).format(numeric);
    }
    if (metric.format === 'percent') return decimal.format(numeric) + '%';
    return (metric.format === 'int' ? integer : decimal).format(numeric);
  }

  function dateRange(period) {
    if (typeof period === 'string') return period;
    if (!period?.start || !period?.end) return '';
    const from = new Date(period.start + 'T00:00:00Z');
    const to = new Date(period.end + 'T00:00:00Z');
    if (!Number.isFinite(+from) || !Number.isFinite(+to) || from > to) return '';
    return dayFormat.formatRange(from, to);
  }

  function variation(metric) {
    const previous = number(metric.previous);
    const current = number(metric.value);
    if (previous === null || current === null || current === previous) return null;
    const diff = current - previous;
    if (metric.format === 'percent') return { text:signed.format(diff) + ' p.p.', up:diff > 0 };
    if (previous === 0) return null;
    return { text:signed.format(diff * 100 / Math.abs(previous)) + '%', up:diff > 0 };
  }

  function metricCard(metric, compact = false) {
    const card = el('div', compact ? 'idash-minimetric' : 'idash-metric');
    const difference = variation(metric);
    card.append(el('dt', 'idash-metric-label', metric.label), el('dd', 'idash-metric-value', format(metric.value, metric)));
    if (number(metric.previous) !== null) {
      const comparison = el('dd', 'idash-comp');
      if (difference) {
        const change = el('span', 'idash-change', difference.text);
        change.dataset.direction = difference.up ? 'up' : 'down';
        change.setAttribute('aria-label', 'Variação de ' + difference.text);
        comparison.append(change);
      }
      comparison.append(el('span', 'idash-before', 'Anterior ' + format(metric.previous, metric)));
      card.append(comparison);
    }
    if (metric.note) card.append(el('dd', compact ? 'idash-note idash-mini-note' : 'idash-note', metric.note));
    return card;
  }

  function metricsList(metrics, compact = false) {
    const list = el('dl', compact ? 'idash-source-metrics' : 'idash-metrics');
    list.append(...metrics.map(metric => metricCard(metric, compact)));
    return list;
  }

  function panel(title) {
    const section = el('section', 'idash-panel');
    section.append(el('h2', 'idash-section-title', title));
    return section;
  }

  function notesList(notes) {
    const items = Array.isArray(notes) ? notes.filter(Boolean) : [];
    if (!items.length) return null;
    const list = el('ul', 'idash-notes');
    for (const note of items) list.append(el('li', '', typeof note === 'string' ? note : note.text));
    return list;
  }

  function chartValues(metric, series) {
    const samples = series.map(row => ({label:row.label, value:number(row.metrics?.[metric.id])}));
    const valid = samples.map(sample => sample.value).filter(value => value !== null);
    if (!valid.length) return el('p', 'idash-empty', 'Sem valores para este indicador no período.');
    const min = Math.min(0, ...valid);
    const max = Math.max(0, ...valid);
    const span = max - min || 1;
    const axes = el('div', 'idash-bars');
    axes.setAttribute('aria-hidden', 'true');
    for (const sample of samples) {
      const column = el('div', 'idash-column');
      const view = el('div', 'idash-plot');
      view.style.setProperty('--baseline', ((-min / span) * 100) + '%');
      const bar = el('div', 'idash-bar');
      if (sample.value !== null) {
        bar.style.setProperty('--range', (Math.abs(sample.value) / span * 100) + '%');
        bar.style.setProperty('--from', (Math.min(0, sample.value) - min) / span * 100 + '%');
      }
      if (sample.value === null) bar.hidden = true;
      if (sample.value < 0) bar.dataset.negative = 'true';
      view.append(bar);
      const value = el('span', 'idash-bar-value', format(sample.value, metric));
      column.title = sample.label + ' · ' + value.textContent;
      column.append(value, view, el('span', 'idash-bar-label', sample.label));
      axes.append(column);
    }
    const details = el('details', 'idash-chart-details');
    const table = el('table', 'idash-table');
    const headings = el('tr');
    for (const label of ['Período', metric.label]) {
      const cell = el('th', '', label);
      cell.scope = 'col';
      headings.append(cell);
    }
    table.createTHead().append(headings);
    const body = table.createTBody();
    for (const sample of samples) {
      const row = el('tr');
      const label = el('th', '', sample.label);
      label.scope = 'row';
      row.append(label, el('td', '', format(sample.value, metric)));
      body.append(row);
    }
    details.append(el('summary', '', 'Ver números do gráfico'), table);
    const wrap = el('div', 'idash-chart-wrap');
    wrap.append(axes, details);
    return wrap;
  }

  function chart(groups) {
    const available = [];
    const options = el('select');
    for (const {label, metrics, series} of groups) {
      const group = el('optgroup');
      group.label = label;
      for (const metric of metrics) {
        if (!series.some(row => number(row.metrics?.[metric.id]) !== null)) continue;
        const option = el('option', '', metric.label);
        option.value = String(available.length);
        available.push({metric, series});
        group.append(option);
      }
      if (group.childElementCount) options.append(group);
    }
    if (!available.length) return null;
    const section = panel('Evolução no período');
    section.classList.add('idash-chart');
    const control = el('label', 'idash-chart-control');
    control.append(el('span', '', 'Indicador'));
    control.append(options);
    const area = el('div', 'idash-chart-area');
    function show() {
      const {metric, series} = available[Number(options.value)] || available[0];
      area.replaceChildren(chartValues(metric, series));
    }
    options.addEventListener('change', show);
    section.append(control, area);
    show();
    return section;
  }

  function insightsCard(insights) {
    if (!insights?.length) return null;
    const section = panel('Destaques do período');
    section.classList.add('idash-insights');
    const list = el('ul', 'idash-insight-list');
    for (const insight of insights) {
      const item = el('li', '', typeof insight === 'string' ? insight : insight.text);
      if (typeof insight === 'object' && ['positive','negative','warning','attention'].includes(insight.tone)) item.dataset.tone = insight.tone;
      list.append(item);
    }
    section.append(list);
    return section;
  }

  const sourceStatus = {
    empty: ['Sem dados no período', 'neutral'],
    error: ['Indisponível', 'warning'],
    unconfigured: ['Não conectada', 'warning']
  };

  function sourceMetrics({metrics = [], currency}) {
    return currency ? metrics.map(metric => ({...metric, currency:metric.currency || currency})) : metrics;
  }

  function sourceCard(source, {navigate, retry}) {
    const box = el('article', 'idash-source');
    const heading = el('header', 'idash-source-title');
    heading.append(el('h3', '', source.label));
    if (sourceStatus[source.status]) {
      const [label, tone] = sourceStatus[source.status];
      const status = el('span', 'idash-source-status', label);
      status.dataset.tone = tone;
      heading.append(status);
    }
    box.append(heading);
    const current = dateRange(source.period);
    const previous = dateRange(source.previousPeriod);
    if (current) {
      const range = el('div', 'idash-source-range', current);
      if (previous) range.append(el('small', '', 'Anterior ' + previous));
      box.append(range);
    }
    if (source.metrics?.length) box.append(metricsList(sourceMetrics(source), true));
    if (source.note) box.append(el('p', 'idash-note idash-source-note', source.note));
    if (source.status === 'error') box.append(button('Tentar novamente', retry, 'idash-action'));
    if (source.status === 'unconfigured' && typeof navigate === 'function') {
      box.append(button('Abrir Integrações', () => navigate('integrations'), 'idash-action'));
    }
    return box;
  }

  function sourceSection(title, sources, notes, actions) {
    if (!sources?.length && !notes?.length) return null;
    const section = panel(title);
    if (sources?.length) {
      const grid = el('div', 'idash-source-grid');
      grid.append(...sources.map(source => sourceCard(source, actions)));
      section.append(grid);
    } else {
      section.append(button('Tentar novamente', actions.retry, 'idash-action'));
    }
    const explanations = notesList(notes);
    if (explanations) section.append(explanations);
    return section;
  }

  function showReport(output, report, actions) {
    const commercial = report.commercial || {};
    const marketing = report.marketing || {};
    const sections = [];
    const sales = panel('Vendas e leads');
    const metrics = commercial.metrics || [];
    sales.append(metrics.length ? metricsList(metrics) : el('p', 'idash-empty', 'Os indicadores comerciais estão indisponíveis.'));
    if (!metrics.length) sales.append(button('Tentar novamente', actions.retry, 'idash-action'));
    const explanation = notesList(commercial.notes);
    if (explanation) sales.append(explanation);
    sections.push(sales);

    const chartMetrics = [...new Map([
      ...metrics, ...(commercial.sources || []).flatMap(sourceMetrics),
    ].map(metric => [metric.id,metric])).values()];
    const trend = chart([
      {label:'Comercial', metrics:chartMetrics, series:commercial.series || []},
      ...(marketing.sources || []).map(source => ({label:source.label, metrics:sourceMetrics(source), series:source.series || []})),
    ]);
    const highlights = insightsCard(report.insights);
    if (trend && highlights) {
      const spread = el('div', 'idash-spread');
      spread.append(trend, highlights);
      sections.push(spread);
    } else if (trend || highlights) {
      sections.push(trend || highlights);
    }
    const breakdown = sourceSection('Vendas por origem', commercial.sources, [], actions);
    if (breakdown) sections.push(breakdown);
    const channels = sourceSection('Marketing', marketing.sources, marketing.notes, actions);
    if (channels) sections.push(channels);
    output.replaceChildren(...sections);
  }

  function mount(host, {apiFetch, navigate} = {}) {
    stopLastView?.();
    const root = el('div', 'idash');
    const toolbar = el('div', 'idash-toolbar');
    const tabs = el('div', 'idash-periods');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'Período do painel');
    const ranges = el('div', 'idash-ranges');
    const current = el('p', 'idash-current-range');
    const previous = el('p', 'idash-previous-range');
    ranges.append(current, previous);
    const content = el('div', 'idash-content');
    const feedback = el('p', 'idash-feedback');
    feedback.setAttribute('role', 'status');
    feedback.hidden = true;
    toolbar.append(tabs, ranges);
    root.append(toolbar, feedback, content);
    host.replaceChildren(root);
    let controller;
    let active = true;
    const periodButtons = new Map();
    for (const months of [1,3,6]) {
      const control = button(labels[months], () => {
        if (lastChoice !== months) void load(months);
      });
      periodButtons.set(months, control);
      tabs.append(control);
    }
    const observer = new MutationObserver(() => {
      if (!host.contains(root)) stop();
    });
    observer.observe(host, {childList:true});
    function stop() {
      active = false;
      controller?.abort();
      observer.disconnect();
      if (stopLastView === stop) stopLastView = undefined;
    }
    stopLastView = stop;

    async function load(months) {
      lastChoice = months;
      for (const [option, control] of periodButtons) control.setAttribute('aria-pressed', String(option === months));
      controller?.abort();
      const request = new AbortController();
      controller = request;
      content.replaceChildren();
      content.setAttribute('aria-busy', 'true');
      current.textContent = '';
      previous.textContent = '';
      feedback.textContent = 'Carregando dados de ' + labels[months] + '…';
      feedback.hidden = false;
      try {
        const response = await apiFetch(endpoint + '?months=' + months, {cache:'no-store', signal:request.signal});
        if (!response.ok) throw Error('Não foi possível consultar os indicadores.');
        const report = await response.json();
        if (!active || request.signal.aborted || !host.contains(root)) return;
        current.textContent = dateRange(report.period);
        const previousRange = dateRange(report.previous);
        previous.textContent = previousRange ? 'Comparação com ' + previousRange : '';
        showReport(content, report, {navigate, retry:() => load(months)});
        feedback.hidden = true;
      } catch {
        if (!active || request.signal.aborted || !host.contains(root)) return;
        feedback.textContent = 'Não foi possível carregar o Dashboard.';
        content.replaceChildren(button('Tentar novamente', () => load(months), 'idash-action'));
      } finally {
        if (active && controller === request) content.setAttribute('aria-busy', 'false');
      }
    }

    void load(lastChoice);
    return stop;
  }

  return {mount};
})();
