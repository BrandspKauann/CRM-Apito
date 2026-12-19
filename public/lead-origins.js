window.LeadOrigins = (() => {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
  const number = new Intl.NumberFormat('pt-BR');
  const date = new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'});
  const status = {new:'Novo',converted:'Convertido',archived:'Arquivado'};
  const show = (value, fallback = '—') => esc(value || fallback);
  const table = (columns, rows, empty) => rows.length
    ? '<div class="lead-origin-table"><table><thead><tr>' + columns.map(v => '<th scope="col">'+esc(v)+'</th>').join('') +
      '</tr></thead><tbody>' + rows.map(row => '<tr>'+row.map((v,i) => '<td data-stat="'+esc(columns[i])+'">'+v+'</td>').join('')+'</tr>').join('') + '</tbody></table></div>'
    : '<p class="lead-origin-empty">'+esc(empty)+'</p>';

  function mount(host, {apiFetch}) {
    host.innerHTML = '<section class="idash lead-origins"><div class="lead-origin-toolbar"><label>Período <select>' +
      '<option value="today">Hoje</option><option value="yesterday">Ontem</option>' +
      '<option value="week">Esta semana</option><option value="month">Este mês</option>' +
      '<option value="lastMonth">Último mês</option><option value="last3Months">Últimos 3 meses</option>' +
      '<option value="last6Months">Últimos 6 meses</option><option value="lastYear">Último ano</option>' +
      '<option value="7">Últimos 7 dias</option><option value="30" selected>Últimos 30 dias</option><option value="90">Últimos 90 dias</option>' +
      '</select></label></div><p role="status" class="lead-origin-status"></p><div class="idash-content"></div></section>';
    const root = host.firstElementChild;
    const select = root.querySelector('select');
    const feedback = root.querySelector('[role="status"]');
    const target = root.querySelector('.idash-content');
    let version = 0;
    async function load() {
      const request = ++version;
      feedback.textContent = 'Carregando origens…';
      target.replaceChildren();
      try {
        const key = ['7','30','90'].includes(select.value) ? 'days' : 'period';
        const response = await apiFetch('/api/lead-origins?' + key + '=' + select.value);
        if (!response.ok) throw Error('Não foi possível carregar as origens. Tente outro período.');
        const data = await response.json();
        if (!root.isConnected || request !== version) return;
        const day = value => value.split('-').reverse().join('/');
        const {start,end} = data.period;
        feedback.textContent = (start === end ? day(start) : day(start)+' a '+day(end)) + ' · Horário de Brasília';
        target.innerHTML = '<div class="lead-origin-cards">' +
          [['Entradas no CRM',data.total],['Origem identificada',data.summary.identified],
            ['Origem provável',data.summary.probable],['Somente canal',data.summary.unknown]]
          .map(([label,count]) => '<article class="dashboard-card"><span>'+label+'</span><strong>'+number.format(count)+'</strong></article>').join('') +
          '</div><article class="dashboard-card"><h2>Entradas por canal e origem</h2>' +
          table(['Canal','Origem','Meio','Campanha','Entradas'],data.origins.map(row =>
            [show(row.channel),show(row.source),show(row.medium),show(row.campaign),number.format(row.total)]),'Nenhuma entrada neste período.') +
          '</article><article class="dashboard-card"><h2>Últimas 50 entradas no CRM</h2>' +
          table(['Data de entrada','Lead','Canal','Origem','Campanha','Situação'],data.recent.map(row => [
            row.createdAt && Number.isFinite(Date.parse(row.createdAt)) ? date.format(new Date(row.createdAt)) : '—',show(row.contactName || row.title),show(row.origin.channel),show(row.origin.source),
            show(row.origin.campaign),show(status[row.status])]),'Nenhum cadastro no período.') +
          '</article><article class="dashboard-card"><h2>Tráfego no Google Analytics</h2>' +
          (data.analytics.available
            ? '<p><strong>'+number.format(data.analytics.leadEvents)+'</strong> eventos de geração de lead medidos pelo GA4.</p>'
            : '') +
          table(['Origem','Meio','Campanha','Sessões'],data.analytics.rows.map(row =>
            [show(row.source),show(row.medium),show(row.campaign),number.format(row.sessions)]),data.analytics.available
              ? 'Nenhuma sessão retornada para o período.' : 'O Google Analytics está indisponível no momento.') + '</article>';
      } catch (error) {
        if (root.isConnected && request === version) feedback.textContent = error.message || 'Não foi possível carregar as origens.';
      }
    }
    select.addEventListener('change',load);
    void load();
  }
  return {mount};
})();
