(() => {
  const keys = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'];
  const storageKey = 'apito-form-attribution';
  const consentDenied = () => typeof window.wp_has_consent === 'function' && !window.wp_has_consent('statistics');
  const params = new URLSearchParams(location.search);
  const visit = Object.fromEntries(keys.flatMap(key => {
    const value = params.get(key)?.trim().slice(0,160);
    return value ? [[key,value]] : [];
  }));

  function attribution() {
    if (consentDenied()) return {};
    try {
      if (Object.keys(visit).length) sessionStorage.setItem(storageKey,JSON.stringify(visit));
      const stored = JSON.parse(sessionStorage.getItem(storageKey) || '{}');
      return stored && typeof stored === 'object' ? stored : {};
    } catch {
      return visit;
    }
  }

  function apply(form) {
    const data = attribution();
    for (const key of keys) {
      const name = 'apito_utm['+key+']';
      let input = form.elements.namedItem(name);
      if (typeof data[key] !== 'string') {
        input?.remove();
        continue;
      }
      if (!input) {
        input = document.createElement('input');
        input.type = 'hidden';
        input.name = name;
        form.append(input);
      }
      input.value = data[key];
    }
  }

  attribution();
  const isTarget = form => form instanceof HTMLFormElement && form.elements.namedItem('form_id')?.value === 'adff608';
  for (const form of document.querySelectorAll('form.elementor-form')) if (isTarget(form)) apply(form);
  document.addEventListener('submit',event => {
    if (isTarget(event.target)) apply(event.target);
  },true);
})();
