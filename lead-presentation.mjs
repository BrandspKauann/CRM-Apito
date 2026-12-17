const fields = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'];
const clickSignals = ['gclid','gbraid','wbraid','msclkid','fbclid'];
const socialHosts = [
  ['facebook.com','Facebook'],['fb.com','Facebook'],['instagram.com','Instagram'],
  ['linkedin.com','LinkedIn'],['lnkd.in','LinkedIn'],['youtube.com','YouTube'],['youtu.be','YouTube'],
  ['chatgpt.com','ChatGPT'],['chat.openai.com','ChatGPT'],['whatsapp.com','WhatsApp'],['wa.me','WhatsApp'],
];
const sourceLabels = new Map(socialHosts);
for (const [,name] of socialHosts) sourceLabels.set(name.toLowerCase(),name);
sourceLabels.set('google','Google');
const googleSearchHosts = new Set(['google.com','www.google.com','google.com.br','www.google.com.br','google.pt','www.google.pt']);

const matchesHost = (host, domain) => host === domain || host.endsWith('.'+domain);

function referrerHost(value) {
  const host = typeof value === 'string' ? value.trim().toLowerCase().replace(/\.$/,'') : '';
  const valid = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,63}$/;
  return host.length <= 253 && valid.test(host) && !matchesHost(host,'apitodemestre.com.br') ? host : '';
}

function attributionText(value) {
  const clean = typeof value === 'string' ? value.trim().slice(0,160) : '';
  return /[\u0000-\u001f\u007f]/.test(clean) ? '' : clean;
}

export function websiteAttribution(body) {
  const attribution = Object.fromEntries(fields.flatMap(key => {
    const value = attributionText(body?.[key]);
    return value ? [[key,value]] : [];
  }));
  const host = referrerHost(body?.referrer_host);
  if (host) attribution.referrer_host = host;
  if (Array.isArray(body?.click_signals)) {
    const signals = clickSignals.filter(signal => body.click_signals.includes(signal));
    if (signals.length) attribution.click_signals = signals;
  }
  return attribution;
}

export function originForAttribution(raw) {
  const attribution = websiteAttribution(raw);
  const source = attribution.utm_source;
  const medium = attribution.utm_medium || null;
  const campaign = attribution.utm_campaign || null;
  const tag = source?.toLowerCase();
  const channel = medium?.toLowerCase();
  const origin = (source, medium, confidence='identified') => ({source,medium,campaign,confidence});
  if (channel === 'google-ads' || ['google ads','google-ads','google_ads'].includes(tag) ||
      (tag === 'google' && ['cpc','ppc','paidsearch'].includes(channel))) {
    return origin('Google Ads',medium || 'Anúncio');
  }
  if (tag === 'google' && channel === 'organic') return origin('Google orgânico','Busca orgânica');
  if (source) return origin(sourceLabels.get(tag) || source,medium);

  const signals = attribution.click_signals || [];
  if (signals.some(signal => ['gclid','gbraid','wbraid'].includes(signal))) return origin('Google Ads','Anúncio');
  if (signals.includes('msclkid')) return origin('Microsoft Advertising','Anúncio');

  const host = attribution.referrer_host || '';
  const social = socialHosts.find(([domain]) => matchesHost(host,domain))?.[1];
  if (signals.includes('fbclid')) return origin(['Facebook','Instagram'].includes(social) ? social : 'Meta','Referência');
  if (host === 'teams.public.onecdn.static.microsoft' || matchesHost(host,'teams.microsoft.com') ||
      matchesHost(host,'teams.live.com')) return origin('Microsoft Teams','Referência','probable');
  if (googleSearchHosts.has(host)) {
    return origin('Google orgânico','Busca orgânica','probable');
  }
  if (['bing.com','www.bing.com'].includes(host)) return origin('Bing orgânico','Busca orgânica','probable');
  if (host) return origin(social || host,'Referência');
  return origin('Origem desconhecida',null,'unknown');
}


const channels = {
  whatsapp:'Mensagem no WhatsApp', waba:'Mensagem no WhatsApp', form:'Formulário do site',
  forms:'Formulário', email:'E-mail', mail:'E-mail', chat:'Chat', chats:'Chat da Kommo',
  kommo:'Kommo', manual:'Cadastro manual', instagram:'Instagram', phone:'Telefone', sip:'Telefone',
};
function clean(value) {
  const label = attributionText(value);
  return /^(unknown|undefined|null|origem desconhecida|desconhecid[oa]|sem utm|\(not set\))$/i.test(label) ? '' : label;
}
export const tag=v=> typeof v==='string' && !/^(?:\(.*\)|unknown|desconhecid[oa]|null|undefined|sem utm|not set|direct)$/i.test(v.trim()) &&
 !/[<>{}@]|https?:/i.test(v) ? v.trim().slice(0,180) : '';
export const normalize=v=>tag(v).normalize('NFC').toLowerCase().replace(/\s+/g,' ');
const key=v=>normalize(v).replace(/[-_ ]+/g,'');

export function identify(r={}) {
  const source=key(r.utm_source),medium=key(r.utm_medium||r.medium);
  const keys=[source,medium,key(r.source)];
  const signals=Array.isArray(r.click_signals)?r.click_signals:[];
  const click=name=>Boolean(r[name])||signals.includes(name);
  const paid=['cpc','ppc','paid','paidsearch','paidsocial','ads','trafegopago','pmax','display','cpm','cpv','cpa','performancemax'].includes(medium);
  if (['gclid','gbraid','wbraid'].some(click) || keys.includes('googleads') || paid && ['google','youtube'].includes(source)) return 'google';
  if (r.meta_ad_id || r.meta_source || keys.some(k=>['metaads','facebookads','instagramads'].includes(k)) || paid && ['facebook','instagram','meta','fb','ig'].includes(source)) return 'meta';
  if (click('msclkid')||keys.some(k=>['microsoftadvertising','bingads','microsoftads'].includes(k))||paid && source==='bing') return 'microsoft';
  if(paid||r.paid===true)return 'other';
  return '';
}

export function tracking(row,k){
  const primary=row.track||{};
  const explicit=identify({source:row.override});
  const options=[primary,primary.kommo_attribution,k?.track].filter(Boolean);
  // Do not replace a known organic touch with a different paid channel.
  if(!explicit && /^(organic|referral|organico)$/.test(key(primary.utm_medium))&&!identify(primary))return null;
  const platform=explicit||options.map(identify).find(Boolean);
  if(!platform)return null;
  const allowed=options.filter(t=>identify(t)===platform||(!identify(t)&&!t.utm_source));
  const campaign=allowed.map(t=>tag(t.utm_campaign)||tag(t.campaign)).find(Boolean)||'';
  const id=allowed.map(t=>tag(t.campaign_id)||tag(t.utm_id)).find(v=>/^\d+$/.test(v))||'';
  return {platform,campaign,id,adId:platform==='meta'?allowed.map(t=>String(t.meta_ad_id||'')).find(v=>/^\d+$/.test(v)):''};
}

export function leadPresentation(row) {
  const raw = row.attribution ?? {};
  const source = clean(row.source).toLowerCase();
  const channel = source==='whatsapp' || source==='form' ? source : clean(raw.channel).toLowerCase() || source;
  const channelLabel = channels[channel] || channels[source] || 'Cadastro no CRM';
  const signals = ['gclid','gbraid','wbraid','msclkid','fbclid'].filter(k=>clean(raw[k]) || raw.click_signals?.includes?.(k));
  const explicit = clean(raw.utm_source);
  const tracked = originForAttribution({...raw,utm_source:explicit,utm_medium:clean(raw.utm_medium)||clean(raw.medium),click_signals:signals});
  let acquisition = tracked.confidence==='unknown' ? clean(raw.source) : tracked.source;
  if (raw.paid===true && ['Google Ads','Meta Ads','Microsoft Advertising','Tráfego pago'].includes(raw.source)) acquisition=raw.source;
  if (/^(kommo|whatsapp|waba|com\.amocrm\.amocrmwa|chat|chats|form|mail)$/i.test(acquisition)) acquisition='';
  if (/^(meta|instagram|facebook)( ads)?$/i.test(acquisition) && /^(cpc|ppc|paid|paid_social|paid-social)$/i.test(tracked.medium)) acquisition='Meta Ads';
  const ref=tracking({track:raw});
  const nested=raw.kommo_attribution || {};
  const evidence=ref && identify(raw)!==ref.platform && identify(nested)===ref.platform?nested:raw;
  const labels={meta:'Meta Ads',google:'Google Ads',microsoft:'Microsoft Advertising',other:'Tráfego pago'};
  const capturedOrigin = labels[ref?.platform] || acquisition || channelLabel;
  return {
    originLabel:clean(row.lead_origin_override) || capturedOrigin, capturedOrigin, channelLabel,
    campaign:ref ? ref.campaign||null : clean(raw.utm_campaign) || clean(raw.campaign) || null,
    medium:clean(evidence.utm_medium)||clean(evidence.medium)||tracked.medium||null,
    confidence:ref||clean(row.lead_origin_override)||clean(raw.source)&&acquisition&&tracked.confidence==='unknown'?'identified':tracked.confidence,
  };
}

export function leadEvents(row) {
  const info = leadPresentation(row);
  const received = row.attribution?.received_at || row.received_at || row.created_at;
  const details = [...new Set([info.channelLabel, info.capturedOrigin, info.medium, info.campaign].filter(Boolean))].join(' · ');
  const history = [];
  if (received && Number.isFinite(new Date(received).valueOf())) history.push({
    id:'lead:'+(row.id || row.reference), type:'lead_received', occurredAt:new Date(received).toISOString(),
    text:'Entrada · '+details+(row.source==='kommo' && info.channelLabel!=='Kommo'?' · Kommo':''),
  });
  return history;
}
