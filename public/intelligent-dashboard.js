window.IntelligentDashboard = (() => {
  const endpoint = '/api/dashboard';
  const labels = {1: '1 mês', 3: '3 meses', 6: '6 meses'};
  const dayFormat = new Intl.DateTimeFormat('pt-BR', {day:'2-digit', month:'short', year:'numeric', timeZone:'UTC'});
  const shortDay = new Intl.DateTimeFormat('pt-BR', {day:'2-digit', month:'short', timeZone:'UTC'});
  const localDay = new Intl.DateTimeFormat('sv-SE', {year:'numeric', month:'2-digit', day:'2-digit', timeZone:'America/Sao_Paulo'});
  const integer = new Intl.NumberFormat('pt-BR', {maximumFractionDigits:0});
  const decimal = new Intl.NumberFormat('pt-BR', {maximumFractionDigits:2});
  const signed = new Intl.NumberFormat('pt-BR', {maximumFractionDigits:1, signDisplay:'always'});
  const axisNumber = new Intl.NumberFormat('pt-BR', {notation:'compact', maximumFractionDigits:1});
  const moneyFormats = new Map();
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const symbols = {
    trophy:'<path d="M8 21h8m-4-4v4m-5-18h10v7a5 5 0 0 1-10 0V3ZM7 5H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4"/>',
    loss:'<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/>',
    people:'<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v2"/>',
    percent:'<path d="m5 19 14-14"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
    bars:'<path d="M4 21v-7m5 7V9m5 12V5m5 16V2"/>',
    funnel:'<path d="M3 4h18l-7 8v6l-4 2v-8Z"/><path d="M6.5 8h11"/>',
    deals:'<path d="m3 11 5-6 4 2 4-2 5 6-7 7a2.8 2.8 0 0 1-4 0zm9-4-3.5 3.5a2 2 0 0 0 2.8 2.8l2.1-2.1 5.2 5.2M7 15l2-2"/>',
    tasks:'<path d="m3 6 1.6 1.6L7.5 4M3 12l1.6 1.6 2.9-3.6M3 18l1.6 1.6 2.9-3.6M11 6h10m-10 6h10m-10 6h10"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    building:'<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M9 7h1m4 0h1m-6 4h1m4 0h1m-6 4h1m4 0h1m-5 6v-3h4v3"/>',
    integrations:'<path d="M5 9h5V6a2 2 0 0 1 4 0v3h5v4h-2a2 2 0 0 0 0 4h2v4H5v-4h2a2 2 0 0 0 0-4H5Z"/>',
    database:'<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    activity:'<path d="M3 12h4l3-7 4 14 3-7h4"/>',
    check:'<path d="m5 12 4 4L19 6"/>',
    attention:'<path d="M12 8v5m0 3h.01"/><path d="M10.3 4.8 3 17.6c-.6 1 .1 2.4 1.4 2.4h15.2c1.3 0 2-1.4 1.4-2.4L13.7 4.8a2 2 0 0 0-3.4 0Z"/>',
    wallet:'<path d="M20 8V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h15v-4m1-8h-6a4 4 0 1 0 0 8h6Z"/><path d="M15 12h.01M3 8h15"/>',
    arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',
    chevron:'<path d="m6 9 6 6 6-6"/>',
  };
  const metricSymbols = {won:'trophy', lost:'loss', leads:'people', win_rate:'percent'};
  const stageTones = {'Em contato':'contact', Proposta:'proposal', 'Orçamento aprovado':'proposal', 'Negociação':'negotiation', Ganho:'proposal', Clientes:'proposal', Perdido:'lost'};
  const taskKinds = {followup:'Retorno', meeting:'Reunião', task:'Tarefa'};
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

  function glyph(name, className) {
    const icon = document.createElementNS(svgNamespace, 'svg');
    if (className) icon.setAttribute('class', className);
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '1.7');
    icon.setAttribute('stroke-linecap', 'round');
    icon.setAttribute('stroke-linejoin', 'round');
    icon.setAttribute('aria-hidden', 'true');
    icon.setAttribute('focusable', 'false');
    icon.innerHTML = symbols[name];
    return icon;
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

  function sparkline(metric, series) {
    const values = series.map(row => number(row.metrics?.[metric.id]));
    const available = values.filter(value => value !== null);
    if (available.length < 2) return null;
    const min = Math.min(...available);
    const max = Math.max(...available);
    const graph = document.createElementNS(svgNamespace, 'svg');
    graph.setAttribute('class', 'idash-sparkline');
    graph.setAttribute('aria-hidden', 'true');
    graph.setAttribute('viewBox', '0 0 112 40');
    graph.setAttribute('preserveAspectRatio', 'none');
    let run = [];
    function drawRun() {
      if (run.length < 2) return;
      let curve = 'M ' + run[0].join(',');
      for (let i = 1; i < run.length; i++) {
        const [x,y] = run[i];
        const [beforeX,beforeY] = run[i - 1];
        const center = (beforeX + x) / 2;
        curve += ` C ${center},${beforeY} ${center},${y} ${x},${y}`;
      }
      const shade = document.createElementNS(svgNamespace, 'path');
      shade.setAttribute('class', 'idash-spark-area');
      shade.setAttribute('d', curve + ' L ' + run.at(-1)[0] + ',39 L ' + run[0][0] + ',39 Z');
      const line = document.createElementNS(svgNamespace, 'path');
      line.setAttribute('class', 'idash-spark-line');
      line.setAttribute('d', curve);
      graph.append(shade, line);
    }
    values.forEach((value, index) => {
      if (value === null) {
        drawRun();
        run = [];
      } else {
        run.push([1 + index * 110 / (values.length - 1), max === min ? 23 : 33 - (value - min) * 26 / (max - min)]);
      }
    });
    drawRun();
    return graph.childElementCount ? graph : null;
  }

  function metricCard(metric, compact = false, series = []) {
    const card = el('div', compact ? 'idash-minimetric' : 'idash-metric');
    const difference = variation(metric);
    const label = el('dt', 'idash-metric-label', metric.label);
    card.append(label, el('dd', 'idash-metric-value', format(metric.value, metric)));
    if (!compact) {
      card.dataset.metric = metric.id;
      label.prepend(glyph(metricSymbols[metric.id] || 'bars', 'idash-metric-icon'));
      const graph = sparkline(metric, series);
      if (graph) {
        const preview = el('dd', 'idash-spark');
        preview.append(graph);
        card.append(preview);
      }
      if (metric.note) label.title = metric.note;
    }
    if (number(metric.previous) !== null) {
      const comparison = el('dd', 'idash-comp');
      if (difference) {
        const change = el('span', 'idash-change', difference.text);
        const lessIsBetter = ['lost','cost','cpc','cpa','position'].includes(metric.id);
        change.dataset.tone = difference.up !== lessIsBetter ? 'positive' : 'negative';
        change.setAttribute('aria-label', 'Variação de ' + difference.text);
        comparison.append(change);
      }
      const before = el('span', 'idash-before', compact || !difference ?
        'Anterior ' + format(metric.previous, metric) : 'em relação ao período anterior');
      before.title = 'Valor anterior ' + format(metric.previous, metric);
      if (!compact && difference) {
        before.classList.add('idash-before-full');
        comparison.append(el('span', 'idash-before idash-before-phone', 'Antes ' + format(metric.previous, metric)));
      }
      comparison.append(before);
      card.append(comparison);
    }
    if (compact && metric.note) card.append(el('dd', 'idash-note idash-mini-note', metric.note));
    return card;
  }

  function metricsList(metrics, compact = false, series = []) {
    const list = el('dl', compact ? 'idash-source-metrics' : 'idash-metrics');
    list.append(...metrics.map(metric => metricCard(metric, compact, series)));
    return list;
  }

  function panel(title, symbol, action) {
    const section = el('section', 'idash-panel');
    const header = el('header', 'idash-panel-head');
    const heading = el('h2', 'idash-section-title');
    if (symbol) heading.append(glyph(symbol, 'idash-panel-icon'));
    heading.append(el('span', '', title));
    header.append(heading);
    if (action) {
      const link = button(action.label, action.run, 'idash-panel-link');
      link.append(glyph('arrow'));
      header.append(link);
    }
    section.append(header);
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
    const low = Math.min(0, ...valid);
    const high = Math.max(0, ...valid);
    const interval = (high - low) / 6 || 1;
    const magnitude = 10 ** Math.floor(Math.log10(interval));
    const scale = [1, 2, 2.5, 5, 10].find(value => value * magnitude >= interval) * magnitude;
    const step = metric.format === 'int' ? Math.max(1, Math.ceil(scale)) : scale;
    const min = Math.floor(low / step) * step;
    const max = Math.ceil(high / step) * step || (low < 0 ? 0 : step);
    const span = max - min;
    const axes = el('div', 'idash-bars');
    axes.setAttribute('aria-hidden', 'true');
    axes.style.setProperty('--period-count', samples.length);
    if (metric.format === 'currency') axes.classList.add('idash-money-bars');
    const marks = el('div', 'idash-gridlines');
    for (let i = 0; i <= Math.round(span / step); i++) {
      const value = min + step * i;
      const line = el('div', 'idash-gridline');
      line.style.setProperty('--tick', ((value - min) / span * 100) + '%');
      if (i === Math.round(-min / step)) line.dataset.baseline = 'true';
      line.append(el('span', '', axisNumber.format(value)));
      marks.append(line);
    }
    const columns = el('div', 'idash-columns');
    for (const sample of samples) {
      const column = el('div', 'idash-column');
      const view = el('div', 'idash-plot');
      if (sample.value !== null) {
        const bar = el('div', 'idash-bar');
        bar.style.setProperty('--range', (Math.abs(sample.value) / span * 100) + '%');
        bar.style.setProperty('--from', (Math.min(0, sample.value) - min) / span * 100 + '%');
        if (sample.value < 0) bar.dataset.negative = 'true';
        view.append(bar);
      }
      const value = el('span', 'idash-bar-value', format(sample.value, metric));
      value.style.setProperty('--above', ((Math.max(0, sample.value ?? 0) - min) / span * 100) + '%');
      view.append(value);
      column.title = sample.label + ' · ' + value.textContent;
      column.append(view, el('span', 'idash-bar-label', sample.label));
      columns.append(column);
    }
    axes.append(marks, columns);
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
    const section = panel('Evolução dos resultados', 'bars');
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
    const section = panel('Destaques do período', 'activity');
    section.classList.add('idash-insights');
    const list = el('ul', 'idash-insight-list');
    for (const insight of insights) {
      const item = el('li');
      const tone = typeof insight === 'object' ? insight.tone : null;
      const symbol = tone === 'positive' ? 'check' :
        ['negative','warning','attention'].includes(tone) ? 'attention' : 'activity';
      if (tone) item.dataset.tone = tone;
      const mark = el('span', 'idash-insight-mark');
      mark.append(glyph(symbol));
      item.append(mark, el('span', '', typeof insight === 'string' ? insight : insight.text));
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
  const sourceSummaryLabels = {
    kommo: {won:'Negócios ganhos', leads:'Novos leads'},
    crm: {crm_leads:'Entradas', crm_opportunities:'Oportunidades'},
    meeventos: {me_budgets:'Orçamentos', me_approved:'Aprovados'},
    operations: {scheduled_events:'Eventos confirmados ou concluídos', net_cash:'Saldo realizado'},
    'google-analytics': {sessions:'Sessões', users:'Usuários'},
    'google-search-console': {clicks:'Cliques', impressions:'Impressões'},
    'google-ads': {cost:'Investimento', conversions:'Conversões', cpa:'Custo por conversão'}
  };
  const providerLogos = {
    kommo:'kommo.png',
    meeventos:'meeventos.png',
    'google-analytics':'google-analytics.svg',
    'google-search-console':'google-search-console.png',
    'google-ads':'google-ads.svg'
  };

  function providerMark(id) {
    const mark = el('span', 'idash-provider-icon');
    if (Object.hasOwn(providerLogos, id)) {
      const logo = el('img');
      logo.alt = '';
      logo.src = '/integration-icons/' + providerLogos[id];
      logo.width = logo.height = 24;
      mark.append(logo);
    } else {
      mark.append(glyph(id === 'crm' ? 'database' : id === 'operations' ? 'wallet' : 'bars'));
    }
    return mark;
  }

  function sourceMetrics({metrics = [], currency}) {
    return currency ? metrics.map(metric => ({...metric, currency:metric.currency || currency})) : metrics;
  }

  function sourceSummary(source, metrics) {
    const labels = sourceSummaryLabels[source.id];
    const available = metrics.filter(metric => number(metric.value) !== null);
    const preferred = labels ? available.filter(metric => Object.hasOwn(labels, metric.id)) : [];
    const selected = preferred.length ? preferred : available.slice(0, 2);
    if (!selected.length) return null;
    const list = el('dl', 'idash-source-summary');
    for (const metric of selected) {
      list.append(metricCard({...metric, label:labels?.[metric.id] || metric.label, note:null}, true));
    }
    return list;
  }

  function sourceDetails(label, name, ...content) {
    const details = el('details', 'idash-source-details');
    const summary = el('summary', '', label);
    summary.setAttribute('aria-label', label + ' de ' + name);
    summary.append(glyph('chevron'));
    const body = el('div', 'idash-source-detail-body');
    body.append(...content);
    details.append(summary, body);
    return details;
  }

  function sourceCard(source, {navigate, retry}) {
    const box = el('article', 'idash-source');
    box.dataset.source = source.id;
    const heading = el('header', 'idash-source-title');
    heading.append(providerMark(source.id), el('h3', '', source.label));
    box.append(heading);
    const metrics = sourceMetrics(source);
    const preview = Object.hasOwn(sourceStatus, source.status) ? null : sourceSummary(source, metrics);
    if (preview) box.append(preview);
    else {
      const [label, tone] = sourceStatus[source.status] || sourceStatus.empty;
      const state = el('div', 'idash-source-state');
      const status = el('span', 'idash-source-status', label);
      status.dataset.tone = tone;
      state.append(status);
      if (source.note) state.append(el('p', 'idash-note', source.note));
      box.append(state);
    }

    const content = [];
    const current = dateRange(source.period);
    const previous = dateRange(source.previousPeriod);
    if (current || previous) {
      const range = el('div', 'idash-source-range', current);
      if (previous) range.append(el('small', '', 'Anterior ' + previous));
      content.push(range);
    }
    if (metrics.length) content.push(metricsList(metrics, true));
    if (source.note && preview) content.push(el('p', 'idash-note idash-source-note', source.note));
    const controls = el('div', 'idash-source-controls');
    if (content.length) controls.append(sourceDetails('Ver detalhes', source.label, ...content));
    if (source.status === 'error') controls.append(button('Tentar novamente', retry, 'idash-action'));
    if (source.status === 'unconfigured' && typeof navigate === 'function') {
      controls.append(button('Abrir Integrações', () => navigate('integrations'), 'idash-action'));
    }
    if (controls.childElementCount) box.append(controls);
    return box;
  }

  function sourceSection(title, icon, sources, notes, actions) {
    if (!sources?.length && !notes?.length) return null;
    const section = panel(title, icon);
    section.classList.add('idash-source-panel');
    if (sources?.length) {
      const grid = el('div', 'idash-source-grid');
      grid.append(...sources.map(source => sourceCard(source, actions)));
      section.append(grid);
    } else {
      section.append(button('Tentar novamente', actions.retry, 'idash-action'));
    }
    const explanations = notesList(notes);
    if (explanations) {
      section.append(sources?.length ? sourceDetails('Notas sobre os dados', title, explanations) : explanations);
    }
    return section;
  }

  function funnelCard(funnel) {
    const section = panel('Funil de vendas', 'funnel');
    section.classList.add('idash-executive-card', 'idash-funnel-card');
    const steps = funnel?.steps ?? [];
    const total = steps.reduce((sum, step) => sum + Math.max(0, number(step.count) ?? 0), 0);
    if (steps.length) {
      const list = el('ul', 'idash-funnel');
      for (const step of steps) {
        const count = Math.max(0, number(step.count) ?? 0);
        const rate = total ? count / total * 100 : 0;
        const row = el('li', 'idash-funnel-row');
        const heading = el('div', 'idash-funnel-label');
        heading.append(el('span', '', step.label), el('span', '', integer.format(count) + ' (' + decimal.format(rate) + '%)'));
        const track = el('div', 'idash-funnel-track');
        track.setAttribute('aria-hidden', 'true');
        const fill = el('span');
        fill.style.setProperty('--share', rate + '%');
        track.append(fill);
        row.append(heading, track);
        list.append(row);
      }
      section.append(list);
    }
    section.append(el('p', 'idash-executive-note', funnel?.note || 'Funil indisponível.'));
    return section;
  }

  function displayDay(value, relative = false) {
    const date = new Date(value + 'T00:00:00Z');
    if (!Number.isFinite(+date)) return '';
    if (relative) {
      const now = new Date();
      if (value === localDay.format(now)) return 'Hoje';
      if (value === localDay.format(new Date(+now + 86400000))) return 'Amanhã';
    }
    return shortDay.format(date).replace(' de ', ' ').replace('.', '');
  }

  function recentDealsCard({recentDeals = [], recentDealsStatus}, {navigate, openDeal}) {
    const section = panel('Negócios recentes', 'deals', {
      label:'Ver todos os negócios', run:() => navigate?.('deals')
    });
    section.classList.add('idash-executive-card', 'idash-recent-card');
    if (!recentDeals.length) {
      section.append(el('p', 'idash-executive-empty',
        recentDealsStatus === 'ok' ? 'Nenhum negócio cadastrado.' : 'Não foi possível consultar os negócios.'));
      return section;
    }
    const frame = el('div', 'idash-recent-wrap');
    const table = el('table', 'idash-recent-table');
    const head = el('tr');
    for (const label of ['Empresa / negócio', 'Etapa', 'Próxima ação']) {
      const cell = el('th', '', label);
      cell.scope = 'col';
      head.append(cell);
    }
    table.createTHead().append(head);
    const body = table.createTBody();
    for (const deal of recentDeals) {
      const row = el('tr');
      const title = el('th');
      title.scope = 'row';
      const company = deal.company || deal.name;
      const open = button(company, () => openDeal ? openDeal(deal.id) : navigate?.('deals'), 'idash-deal-link');
      open.prepend(glyph('building'));
      title.append(open);
      if (company !== deal.name) title.append(el('small', 'idash-row-secondary', deal.name));
      const stage = el('td');
      const badge = el('span', 'idash-stage-badge', deal.stage || '—');
      badge.dataset.tone = stageTones[deal.stage] || 'neutral';
      stage.append(badge);
      const next = el('td');
      const action = el('div', 'idash-next-action');
      if (deal.dueOn) action.append(glyph('calendar'));
      action.append(el('span', '', deal.nextAction || '—'));
      const due = displayDay(deal.dueOn, true);
      if (due) action.append(el('small', '', due));
      next.append(action);
      row.append(title, stage, next);
      body.append(row);
    }
    frame.append(table);
    section.append(frame);
    return section;
  }

  function upcomingTasksCard({tasks = [], tasksStatus}, {navigate, completeTask}) {
    const section = panel('Próximas tarefas', 'tasks', {
      label:'Ver todas as tarefas', run:() => navigate?.('commercialTasks')
    });
    section.classList.add('idash-executive-card', 'idash-tasks-card');
    if (!tasks.length) {
      section.append(el('p', 'idash-executive-empty',
        tasksStatus === 'ok' ? 'Nenhuma tarefa pendente.' : 'Não foi possível consultar as tarefas.'));
      return section;
    }
    const list = el('ul', 'idash-task-list');
    const feedback = el('p', 'idash-task-feedback');
    feedback.setAttribute('role', 'status');
    for (const task of tasks) {
      const row = el('li', 'idash-task-row');
      const text = el('div', 'idash-task-copy');
      text.append(el('strong', 'idash-task-name', task.title));
      const detail = [taskKinds[task.kind], task.dealName || task.responsible].filter(Boolean).join(' · ');
      if (detail) text.append(el('small', 'idash-row-secondary', detail));
      if (completeTask && Number.isSafeInteger(+task.id) && +task.id > 0) {
        const check = el('input', 'idash-task-check');
        check.type = 'checkbox';
        check.setAttribute('aria-label', 'Concluir ' + task.title);
        check.addEventListener('change', async () => {
          if (!check.checked) return;
          check.disabled = true;
          feedback.textContent = '';
          try {
            await completeTask(+task.id);
          } catch {
            check.checked = false;
            check.disabled = false;
            feedback.textContent = 'A tarefa continua pendente. Tente concluir novamente.';
          }
        });
        row.append(check);
      }
      row.append(text);
      const due = displayDay(task.dueOn, true);
      if (due) {
        const isOverdue = task.dueOn < localDay.format(new Date());
        const badge = el('span', 'idash-due');
        if (isOverdue) badge.title = 'Prazo vencido';
        badge.append(glyph('clock'), el('span', '', due));
        row.append(badge);
      }
      list.append(row);
    }
    section.append(list, feedback);
    return section;
  }

  function integrationStrip(integrations, navigate) {
    if (!integrations?.length) return null;
    const section = panel('Integrações', 'integrations', typeof navigate === 'function'
      ? {label:'Gerenciar integrações', run:() => navigate('integrations')} : null);
    section.classList.add('idash-executive-card', 'idash-integrations-strip');
    const statuses = {connected:'Conectado', configured:'Configurado', unconfigured:'Sem conexão', unknown:'Sem verificação'};
    const list = el('ul', 'idash-provider-list');
    for (const entry of integrations) {
      const wrapper = el('li');
      const provider = typeof navigate === 'function' ?
        button('', () => navigate('integrations'), 'idash-provider') : el('div', 'idash-provider');
      const name = el('span', 'idash-provider-copy');
      name.append(el('strong', '', entry.label));
      const status = el('small', 'idash-provider-status', statuses[entry.status] || statuses.unknown);
      status.dataset.status = entry.status;
      name.append(status);
      provider.append(providerMark(entry.id), name);
      if (typeof navigate === 'function') provider.append(glyph('arrow', 'idash-provider-arrow'));
      wrapper.append(provider);
      list.append(wrapper);
    }
    section.append(list);
    return section;
  }

  function showReport(output, report, actions) {
    const commercial = report.commercial || {};
    const marketing = report.marketing || {};
    const executive = report.executive || {};
    const sections = [];
    const sales = el('section', 'idash-kpis');
    sales.setAttribute('aria-label', 'Vendas e leads');
    const metrics = commercial.metrics || [];
    const salesSeries = (commercial.series || []).map(row => {
      const values = row.metrics || {};
      const won = number(values.won);
      const lost = number(values.lost);
      if (number(values.win_rate) !== null || won === null || lost === null || won + lost <= 0) return row;
      return {...row, metrics:{...values, win_rate:100 * won / (won + lost)}};
    });
    sales.append(metrics.length ? metricsList(metrics, false, salesSeries) : el('p', 'idash-empty', 'Os indicadores comerciais estão indisponíveis.'));
    if (!metrics.length) sales.append(button('Tentar novamente', actions.retry, 'idash-action'));
    sections.push(sales);

    const chartMetrics = [...new Map([
      ...metrics, ...(commercial.sources || []).flatMap(sourceMetrics),
    ].map(metric => [metric.id,metric])).values()];
    const trend = chart([
      {label:'Comercial', metrics:chartMetrics, series:salesSeries},
      ...(marketing.sources || []).map(source => ({label:source.label, metrics:sourceMetrics(source), series:source.series || []})),
    ]) || panel('Evolução dos resultados', 'bars');
    if (!trend.classList.contains('idash-chart')) {
      trend.classList.add('idash-chart');
      trend.append(el('p', 'idash-executive-empty', 'Não há valores para montar o gráfico no período.'));
    }
    const overview = el('div', 'idash-spread idash-overview-spread');
    overview.append(trend, funnelCard(executive.funnel));
    sections.push(overview);
    const work = el('div', 'idash-spread idash-work-spread');
    work.append(recentDealsCard(executive, actions), upcomingTasksCard(executive, actions));
    sections.push(work);
    const integrations = integrationStrip(executive.integrations, actions.navigate);
    if (integrations) sections.push(integrations);
    const highlights = insightsCard(report.insights);
    if (highlights) sections.push(highlights);
    const breakdown = sourceSection('Vendas por origem', 'funnel', commercial.sources, commercial.notes, actions);
    if (breakdown) sections.push(breakdown);
    const channels = sourceSection('Marketing', 'bars', marketing.sources, marketing.notes, actions);
    if (channels) sections.push(channels);
    output.replaceChildren(...sections);
  }

  function mount(host, {apiFetch, navigate, openDeal, periodHost} = {}) {
    stopLastView?.();
    const root = el('div', 'idash');
    const toolbar = el('div', 'idash-toolbar');
    toolbar.classList.add('idash-views');
    const views=el('div','pd-toggle');
    views.setAttribute('role','group');
    views.setAttribute('aria-label','Visualização do Dashboard');
    const general=button('Visão geral',()=>switchView(false));
    const traffic=button('Tráfego pago',()=>switchView(true));
    general.prepend(glyph('bars'));
    traffic.prepend(glyph('activity'));
    views.append(general,traffic);
    const filters=el('div','pd-filters');
    toolbar.append(views,filters);
    root.append(toolbar);
    const menu = el('label', 'idash-period-menu');
    const range = el('span', 'idash-period-value', labels[lastChoice]);
    range.setAttribute('aria-hidden', 'true');
    const periods = el('select');
    periods.setAttribute('aria-label', 'Período do painel');
    const comparison = el('span', 'sr-only');
    comparison.id = 'idash-comparison-period';
    periods.setAttribute('aria-describedby', comparison.id);
    periods.setAttribute('aria-live', 'off');
    for (const months of [1,3,6]) {
      const option = el('option', '', labels[months]);
      option.value = String(months);
      periods.append(option);
    }
    menu.append(glyph('calendar'), range, glyph('chevron'), periods, comparison);
    periods.addEventListener('change', () => { void load(Number(periods.value)); });
    const content = el('div', 'idash-content');
    const feedback = el('p', 'idash-feedback');
    feedback.setAttribute('role', 'status');
    feedback.hidden = true;
    if (periodHost) periodHost.replaceChildren(menu);
    else {
      toolbar.append(menu);
    }
    root.append(feedback, content);
    host.replaceChildren(root);
    let controller;
    let active = true;
    let paidUnmount,paidMode,version=0;
    const heading=document.getElementById('page-title');
    const subtitle=document.getElementById('subtitle');
    const create=document.getElementById('create');
    const original=[heading?.textContent,subtitle?.textContent];
    const paidControls=el('div','pd-controls');
    const paidHash='#dashboard/trafego-pago';
    async function switchView(paid,force=false){
      if(!active||(!force&&paidMode===paid))return;
      const current=++version;
      if(paidMode!==undefined) history.replaceState(null,'',paid?paidHash:'#dashboard');
      paidMode=paid;
      controller?.abort();
      paidUnmount?.();
      filters.replaceChildren();
      paidControls.remove();
      paidControls.replaceChildren();
      content.replaceChildren();
      content.removeAttribute('aria-busy');
      general.setAttribute('aria-pressed',String(!paid));
      traffic.setAttribute('aria-pressed',String(paid));
      if(heading)heading.textContent=paid?'Tráfego pago':original[0];
      if(subtitle)subtitle.textContent=paid?'Do investimento em anúncios às vendas no CRM.':original[1];
      if(create)create.hidden=paid;
      menu.hidden=paid;
      if(!paid){ void load(lastChoice);return; }
      (periodHost||toolbar).append(paidControls);
      feedback.hidden=false;
      feedback.textContent='Consultando as campanhas e os negócios…';
      try{
        const panel=await import('/paid-dashboard.js');
        if(!active||version!==current)return;
        feedback.hidden=true;
        paidUnmount=panel.mount(content,{apiFetch,navigate,openDeal,filters,controls:paidControls,glyph});
      }catch{
        if(!active||version!==current)return;
        feedback.textContent='Não foi possível carregar o painel de tráfego.';
        content.replaceChildren(button('Tentar novamente',()=>switchView(true,true),'idash-action'));
      }
    }
    const observer = new MutationObserver(() => {
      if (!host.contains(root)) stop();
    });
    observer.observe(host, {childList:true});
    function stop() {
      active = false;
      paidUnmount?.();
      paidControls.remove();
      controller?.abort();
      observer.disconnect();
      menu.remove();
      if (stopLastView === stop) stopLastView = undefined;
    }
    stopLastView = stop;

    async function load(months) {
      lastChoice = months;
      periods.value = String(months);
      controller?.abort();
      const request = new AbortController();
      controller = request;
      content.replaceChildren();
      content.setAttribute('aria-busy', 'true');
      range.textContent = labels[months];
      comparison.textContent = '';
      menu.title = '';
      feedback.textContent = 'Carregando dados de ' + labels[months] + '…';
      feedback.hidden = false;
      try {
        const response = await apiFetch(endpoint + '?months=' + months, {cache:'no-store', signal:request.signal});
        if (!response.ok) throw Error('Não foi possível consultar os indicadores.');
        const report = await response.json();
        if (!active || request.signal.aborted || !host.contains(root)) return;
        const currentRange = dateRange(report.period);
        if (currentRange) range.textContent = currentRange.replace(/ de /g, ' ').replace(/\./g, '');
        const previousRange = dateRange(report.previous);
        comparison.textContent = [currentRange, previousRange && 'Comparação com ' + previousRange].filter(Boolean).join('. ');
        menu.title = comparison.textContent;
        async function completeTask(id) {
          const response = await apiFetch('/api/commercial-workspace/tasks/' + id, {
            method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({completed:true})
          });
          if (!response.ok) throw Error('Não foi possível concluir a tarefa.');
          if (active && controller === request && host.contains(root)) void load(months);
        }
        showReport(content, report, {navigate, openDeal, completeTask, retry:() => load(months)});
        feedback.hidden = true;
      } catch {
        if (!active || request.signal.aborted || !host.contains(root)) return;
        feedback.textContent = 'Não foi possível carregar o Dashboard.';
        content.replaceChildren(button('Tentar novamente', () => load(months), 'idash-action'));
      } finally {
        if (active && controller === request) content.setAttribute('aria-busy', 'false');
      }
    }

    void switchView(location.hash===paidHash);
    return stop;
  }

  return {mount};
})();
