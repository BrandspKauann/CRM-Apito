import { ECDH } from 'node:crypto';

export function normalizeTaskPushEndpoint(value) {
  if (typeof value !== 'string' || value.length > 2048 ||
      !/^https:\/\/[a-z0-9.-]+(?::443)?\//i.test(value) || /[\u0000-\u0020\u007f\\#]/.test(value)) return null;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password || url.href.length > 2048) return null;
  const {hostname, pathname} = url;
  const supported =
    (hostname === 'fcm.googleapis.com' && /^\/(fcm\/send|wp)\/.+/.test(pathname)) ||
    (hostname === 'updates.push.services.mozilla.com' && /^\/wpush\/v\d+\/.+/.test(pathname)) ||
    (/^(?:[a-z0-9-]+\.)+notify\.windows\.com$/.test(hostname) && pathname === '/w/' && url.searchParams.has('token')) ||
    (/^(?:[a-z0-9-]+\.)+push\.apple\.com$/.test(hostname) && pathname.length > 1);
  return supported ? url.href : null;
}

function decodedKey(value, bytes) {
  if (typeof value !== 'string' || value.length !== Math.ceil(bytes * 4 / 3) || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const key = Buffer.from(value, 'base64url');
  return key.length === bytes && key.toString('base64url') === value ? key : null;
}

export function validTaskPushPublicKey(value) {
  const key = decodedKey(value, 65);
  if (key?.[0] !== 4) return false;
  try {
    ECDH.convertKey(key, 'prime256v1');
    return true;
  } catch {
    return false;
  }
}

export function normalizeTaskPushSubscription(value) {
  const endpoint = normalizeTaskPushEndpoint(value?.endpoint);
  const {p256dh, auth} = value?.keys ?? {};
  if (!endpoint || !validTaskPushPublicKey(p256dh) || !decodedKey(auth, 16)) return null;
  return {endpoint, keys:{p256dh, auth}};
}
