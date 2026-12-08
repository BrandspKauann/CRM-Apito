(() => {
  const methods = new Set(['get', 'post', 'patch', 'put', 'delete']);
  const reference = document.querySelector('#reference');
  const status = document.querySelector('#reference-status');

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function table(headers, rows) {
    const wrapper = node('div', undefined, 'table-scroll');
    const element = node('table');
    const heading = element.createTHead().insertRow();
    for (const label of headers) {
      const cell = node('th', label);
      cell.scope = 'col';
      heading.append(cell);
    }
    const body = element.createTBody();
    for (const values of rows) {
      const row = body.insertRow();
      for (const value of values) {
        const cell = row.insertCell();
        if (typeof value === 'string') cell.textContent = value;
        else cell.append(value);
      }
    }
    wrapper.append(element);
    return wrapper;
  }

  function snippet(label, text, index) {
    const shell = node('div', undefined, 'snippet');
    const bar = node('div', undefined, 'snippet-title');
    const copyButton = node('button', 'Copiar');
    copyButton.type = 'button';
    copyButton.dataset.copy = 'snippet-' + index;
    const pre = node('pre');
    const code = node('code', text);
    code.id = copyButton.dataset.copy;
    bar.append(node('span', label), copyButton);
    pre.append(code);
    shell.append(bar, pre);
    return shell;
  }

  function getSchema(spec, schema) {
    if (!schema?.$ref?.startsWith('#/')) return schema ?? {};
    return schema.$ref.slice(2).split('/').reduce((value, key) => value?.[key], spec) ?? {};
  }

  function fieldType(spec, schema) {
    const resolved = getSchema(spec, schema);
    if (Array.isArray(resolved.anyOf)) {
      return [...new Set(resolved.anyOf.map(type => fieldType(spec, type)))].join(' / ');
    }
    const types = {
      string: 'Texto', number: 'Número', integer: 'Inteiro', boolean: 'Booleano',
      object: 'Objeto', array: 'Lista', 'null': 'Nulo',
    };
    const alternatives = Array.isArray(resolved.type) ? resolved.type : [resolved.type];
    return alternatives.filter(Boolean).map(type => types[type] ?? type).join(' / ') || 'JSON';
  }

  const locationLabels = {path: 'Caminho', query: 'Consulta', header: 'Cabeçalho'};
  function renderParameters(spec, parameters, body) {
    if (!parameters.length) return;
    body.append(node('h4', 'Parâmetros'), table(
      ['Nome', 'Local', 'Tipo', 'Obrigatório', 'Descrição'],
      parameters.map(parameter => [
        node('code', parameter.name),
        locationLabels[parameter.in] || parameter.in,
        fieldType(spec, parameter.schema),
        parameter.required ? 'Sim' : 'Não',
        parameter.description || '—',
      ])
    ));
  }

  function renderRequest(spec, content, body, id) {
    if (!content) return;
    body.append(node('h4', 'Corpo da requisição'));
    const schema = getSchema(spec, content.schema);
    if (schema.description) body.append(node('p', schema.description, 'schema-note'));
    if (schema.properties) {
      body.append(table(
        ['Campo', 'Tipo', 'Obrigatório', 'Descrição'],
        Object.entries(schema.properties).map(([name, field]) => {
          const resolved = getSchema(spec, field);
          return [
            node('code', name),
            fieldType(spec, field),
            schema.required?.includes(name) ? 'Sim' : 'Não',
            resolved.description || '—',
          ];
        })
      ));
    }
    const example = content.example ?? Object.values(content.examples ?? {})[0]?.value ?? schema.examples?.[0];
    if (example !== undefined) {
      body.append(snippet('Exemplo JSON', JSON.stringify(example, null, 2), id));
    }
  }

  function renderOperation(spec, method, url, operation, parameters, id) {
    const details = node('details', undefined, 'route');
    const summary = node('summary');
    const path = node('code', url, 'path');
    summary.append(node('span', method.toUpperCase(), 'method ' + method), path);
    if (operation.summary) summary.append(node('span', operation.summary, 'route-summary'));

    const body = node('div', undefined, 'operation-body');
    if (operation.description) body.append(node('p', operation.description));
    if (operation['x-apito-scope']) {
      const scope = node('dl');
      scope.append(node('dt', 'Permissão'), node('dd', operation['x-apito-scope']));
      body.append(scope);
    }
    renderParameters(spec, [...parameters, ...(operation.parameters ?? [])].map(parameter => getSchema(spec, parameter)), body);
    const request = getSchema(spec, operation.requestBody);
    if (request.description) body.append(node('p', request.description, 'schema-note'));
    renderRequest(spec, request.content?.['application/json'], body, id);
    const responses = Object.entries(operation.responses ?? {});
    if (responses.length) {
      body.append(node('h4', 'Respostas'), table(['HTTP', 'Descrição'], responses.map(([code, info]) => {
        const response = getSchema(spec, info);
        return [code, response.description || '—'];
      })));
      const success = responses.find(([code, info]) => /^2\d\d$/.test(code) &&
        getSchema(spec, info).content?.['application/json']?.example !== undefined);
      if (success) {
        const [code, info] = success;
        const example = getSchema(spec, info).content['application/json'].example;
        body.append(snippet('Resposta ' + code, JSON.stringify(example, null, 2), id + '-response'));
      }
    }
    details.append(summary, body);
    return details;
  }

  function renderReference(spec) {
    const groups = new Map((spec.tags ?? []).map(tag => [tag.name, []]));
    let count = 0;
    for (const [path, item] of Object.entries(spec.paths ?? {})) {
      for (const [method, operation] of Object.entries(item)) {
        if (!methods.has(method)) continue;
        const tag = operation.tags?.[0] || 'Outros endpoints';
        if (!groups.has(tag)) groups.set(tag, []);
        count += 1;
        groups.get(tag).push(renderOperation(spec, method, path, operation, item.parameters ?? [], count));
      }
    }
    if (!count) throw Error('OpenAPI sem endpoints.');

    const fragment = document.createDocumentFragment();
    for (const [tag, routes] of groups) {
      if (!routes.length) continue;
      const group = node('section', undefined, 'route-group');
      group.append(node('h3', tag), ...routes);
      fragment.append(group);
    }
    reference.replaceChildren(fragment);

    const eventExample = spec.webhooks?.crmEvent?.post?.requestBody?.content?.['application/json']?.example;
    if (eventExample) {
      document.querySelector('#evento-exemplo').replaceChildren(
        node('h3', 'Exemplo de evento'),
        snippet('Corpo JSON', JSON.stringify(eventExample, null, 2), 'event')
      );
    }
    const events = spec['x-apito-events'];
    if (Array.isArray(events) && events.length) {
      const list = node('ul', undefined, 'event-list');
      for (const type of events) {
        const item = node('li');
        item.append(node('code', type));
        list.append(item);
      }
      document.querySelector('#catalogo-eventos').replaceChildren(node('h3', 'Eventos disponíveis'), list);
    }
  }

  async function loadReference() {
    try {
      const response = await fetch('/openapi.json', {headers: {Accept: 'application/json'}});
      if (!response.ok) throw Error('OpenAPI indisponível.');
      renderReference(await response.json());
      status.hidden = true;
    } catch {
      status.replaceChildren('A referência não pôde ser carregada. ', node('a', 'Abrir OpenAPI'));
      status.querySelector('a').href = '/openapi.json';
    }
  }

  document.querySelectorAll('[data-copy]').forEach(button => { button.hidden = false; });
  document.addEventListener('click', async event => {
    const button = event.target.closest('button[data-copy]');
    if (!button) return;
    const snippet = document.getElementById(button.dataset.copy);
    if (!snippet) return;
    const feedback = document.querySelector('#copy-status');
    try {
      await navigator.clipboard.writeText(snippet.textContent);
      button.textContent = 'Copiado';
      feedback.textContent = 'Exemplo copiado.';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(snippet);
      const selection = window.getSelection();
      if (!selection) return;
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = 'Selecionado';
      feedback.textContent = 'Exemplo selecionado para cópia.';
    }
    setTimeout(() => { button.textContent = 'Copiar'; }, 2400);
  });

  function updateNavigation() {
    const links = [...document.querySelectorAll('.docs-nav a')];
    const hash = links.some(link => link.hash === location.hash) ? location.hash : '#inicio';
    for (const link of links) {
      if (link.getAttribute('href') === hash) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }
  window.addEventListener('hashchange', updateNavigation);
  updateNavigation();
  loadReference();
})();
