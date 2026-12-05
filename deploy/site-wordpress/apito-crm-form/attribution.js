(() => {
  const keys = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'];
  const clickKeys = ['gclid','gbraid','wbraid','msclkid','fbclid'];
  const storageKey = 'apito-form-attribution';
  const siteDomain = 'apitodemestre.com.br';
  const consentPending = () => window.waitfor_consent_hook && typeof window.wp_consent_type === 'undefined';
  const consentDenied = () => typeof window.wp_has_consent === 'function' && !window.wp_has_consent('statistics');
  const params = new URLSearchParams(location.search);
  const visit = Object.fromEntries(keys.flatMap(key => {
    const value = params.get(key)?.trim().slice(0,160);
    return value ? [[key,value]] : [];
  }));
  const referrerHost = externalHost(document.referrer);
  if (referrerHost) visit.referrer_host = referrerHost;
  const clickSignals = clickKeys.filter(key => params.getAll(key).some(value => value.trim()));
  if (clickSignals.length) visit.click_signals = clickSignals;

  function externalHost(referrer) {
    if (!referrer) return '';
    try {
      const url = new URL(referrer);
      const host = url.hostname.toLowerCase().replace(/\.$/,'');
      const ownHost = host === siteDomain || host.endsWith('.' + siteDomain);
      return (url.protocol === 'https:' || url.protocol === 'http:') && !ownHost &&
        host !== location.hostname.toLowerCase() && host.length <= 253 &&
        /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)
        ? host : '';
    } catch {
      return '';
    }
  }

  function attribution() {
    if (consentPending()) return {};
    try {
      if (consentDenied()) {
        sessionStorage.removeItem(storageKey);
        return {};
      }
      if (Object.keys(visit).length) sessionStorage.setItem(storageKey,JSON.stringify(visit));
      const stored = JSON.parse(sessionStorage.getItem(storageKey) || '{}');
      return stored && typeof stored === 'object' ? stored : {};
    } catch {
      return consentDenied() ? {} : visit;
    }
  }

  function hiddenField(form,name,value) {
    let input = form.elements.namedItem(name);
    if (typeof value !== 'string' || !value) {
      input?.remove();
      return;
    }
    if (!input) {
      input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      form.append(input);
    }
    input.value = value;
  }

  function apply(form,data = attribution()) {
    for (const key of [...keys,'referrer_host']) {
      hiddenField(form,'apito_utm['+key+']',data[key]);
    }
    const signals = Array.isArray(data.click_signals) ? data.click_signals : [];
    for (const key of clickKeys) {
      hiddenField(form,'apito_utm[click_signals]['+key+']',signals.includes(key) ? '1' : '');
    }
  }

  const isTarget = form => form instanceof HTMLFormElement && form.elements.namedItem('form_id')?.value === 'adff608';
  function refresh() {
    const data = attribution();
    for (const form of document.querySelectorAll('form.elementor-form')) if (isTarget(form)) apply(form,data);
  }
  refresh();
  document.addEventListener('wp_consent_type_defined',refresh);
  document.addEventListener('wp_listen_for_consent_change',refresh);
  document.addEventListener('submit',event => {
    if (isTarget(event.target)) apply(event.target);
  },true);
})();
