import {createHmac, randomBytes, randomInt} from 'node:crypto';
import {isIP} from 'node:net';
import {accountStore} from './account-store.mjs';
import {isAutomationEmail} from './automation-smtp.mjs';
import {sendAuthCode} from './auth-mail.mjs';
import {authDigest, checkPassword, equal, hashPassword, sha256} from './auth-credentials.mjs';

import {loginFactor,audit} from './security.mjs';
import {query} from './db.mjs';
const username = process.env.CRM_ADMIN_USER;
const password = process.env.CRM_ADMIN_PASSWORD;
const secret = process.env.CRM_SESSION_SECRET;
if (!username || !password || password.length < 8 || !secret || secret.length < 32) {
  throw Error('Configure CRM_ADMIN_USER, CRM_ADMIN_PASSWORD (mínimo 8 caracteres) e CRM_SESSION_SECRET (mínimo 32 caracteres)');
}

const accounts = new Map([[username, password]]);
const contactUser = 'contato@apitodemestre.com.br';
const contactPassword = process.env.CRM_CONTACT_PASSWORD;
if (contactPassword) {
  if (contactPassword.length < 12 || username.toLowerCase() === contactUser) throw Error('Configuração inválida da conta de contato');
  accounts.set(contactUser, contactPassword);
}
const legacyNames = new Map([...accounts.keys()].map(user => [user.toLowerCase(), user]));

const cookieName = 'crm_apito_session';
const sessionPattern = /^[A-Za-z0-9_-]{43}$/;
const challengePattern = /^[A-Za-z0-9_-]{32}$/;
const authenticatedUsers = new WeakMap();
const day = 24 * 60 * 60;
const challengeMinutes = 10;
const authPaths = new Map([
  ['/api/session', 'GET'], ['/api/auth/options', 'GET'], ['/api/logout', 'POST'],
  ['/api/login', 'POST'], ['/api/register', 'POST'], ['/api/auth/verify', 'POST'],
]);

const send = (res, status, value, headers = {}) => res.writeHead(status, {
  'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers,
}).end(JSON.stringify(value));
const failure = (res, status, error) => send(res, status, {error});
const secure = req => Boolean(process.env.VERCEL || req.socket?.encrypted || req.headers['x-forwarded-proto'] === 'https');

function sameOrigin(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  if (!req.headers.origin) return true;
  try {
    const origin = new URL(req.headers.origin);
    return origin.origin === new URL((secure(req) ? 'https://' : 'http://') + req.headers.host).origin;
  } catch { return false; }
}

function cookieOptions(req) {
  return 'Path=/; HttpOnly; SameSite=Strict' + (secure(req) ? '; Secure' : '');
}

function sessionToken(req) {
  const entry = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='));
  return entry?.slice(cookieName.length + 1, cookieName.length + 513) || '';
}

function requestIP(req) {
  const forwarded = process.env.VERCEL ? req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] : undefined;
  const addresses = [forwarded, req.socket?.remoteAddress];
  return addresses.find(address => typeof address === 'string' && isIP(address)) ?? 'unknown';
}

async function readBody(req, res) {
  if (!req.headers['content-type']?.startsWith('application/json')) {
    failure(res, 415, 'Formato de dados inválido.');
    return undefined;
  }
  const pieces = [];
  let bytes = 0;
  for await (const chunk of req) {
    const piece = Buffer.from(chunk);
    bytes += piece.length;
    if (bytes > 4096) { failure(res, 413, 'Dados muito longos.'); return undefined; }
    pieces.push(piece);
  }
  try {
    const body = JSON.parse(Buffer.concat(pieces).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error();
    return body;
  } catch {
    failure(res, 400, 'Dados inválidos.');
    return undefined;
  }
}

export function authenticatedUsername(req) {
  return authenticatedUsers.get(req) ?? null;
}

export function authenticatedSessionDigest(req) {
  const token = sessionToken(req);
  return sessionPattern.test(token) ? sha256(token) : null;
}

export const legacyAccountUsernames = () => [...accounts.keys()];

export function createAuthHandlers({
  store = accountStore,
  sendCode = sendAuthCode,
  inviteCode = process.env.CRM_REGISTRATION_CODE ?? '',
} = {}) {
  const invitation = inviteCode.trim();
  const registrationEnabled = Boolean(invitation);
  const invitationDigest = authDigest(secret, 'registration-invitation', invitation);
  const codeDigest = (kind, id, code) =>
    authDigest(secret, 'email-challenge/' + kind + (kind === 'register' ? '/' + invitationDigest : ''), id + ':' + code);
  const allow = (scope, key, max, seconds) =>
    store.allowAttempt(scope, authDigest(secret, 'auth-rate-limit/' + scope, key), max, seconds);

  async function getUser(req) {
    const token = sessionToken(req);
    return sessionPattern.test(token) ? await store.getSession(sha256(token)) : null;
  }

  async function requireAuth(req, res) {
    const user = await getUser(req);
    if (user) {
      authenticatedUsers.set(req, user);
      return true;
    }
    failure(res, 401, 'Acesso não autorizado');
    return false;
  }

  async function issueSession(req, res, user, remember, name, verified=false) {
    const token = randomBytes(32).toString('base64url');
    const expires = remember ? 30 * day : day;
    await store.createSession({digest:sha256(token), user, expiresAt:new Date(Date.now() + expires * 1000)});
    if(store===accountStore){
      await query('UPDATE crm_auth.sessions SET agent=$2, verified_at=CASE WHEN $3 THEN now() END WHERE digest=$1',
        [sha256(token),String(req.headers['user-agent']||'').slice(0,220),verified]);
      const country=process.env.VERCEL?String(req.headers['x-vercel-ip-country']||''):'';
      await audit(user,/^[A-Z]{2}$/.test(country)?'Login · '+country:'Login',200);
    }
    const maxAge = remember ? '; Max-Age=' + expires : '';
    send(res, 200, {ok:true, user, ...(name ? {name} : {})}, {
      'Set-Cookie': cookieName + '=' + token + '; ' + cookieOptions(req) + maxAge,
    });
  }

  async function challenge(res, kind, email, pending) {
    const id = randomBytes(24).toString('base64url');
    const code = String(randomInt(1000000)).padStart(6, '0');
    await store.createChallenge({
      id, kind, email, digest:codeDigest(kind, id, code), pending,
      expiresAt:new Date(Date.now() + challengeMinutes * 60 * 1000),
    });
    try {
      await sendCode({email, code, kind});
    } catch {
      await store.deleteChallenge(id).catch(() => {});
      console.error('Não foi possível entregar um código de autenticação por e-mail.');
      return failure(res, 503, 'Não foi possível enviar o código por e-mail. Aguarde um minuto e tente novamente.');
    }
    send(res, 202, {challengeId:id, requiresCode:true});
  }

  async function login(req, res, body) {
    if (typeof body.username !== 'string' || body.username.length > 254 ||
        typeof body.password !== 'string' || !body.password || body.password.length > 512) {
      return failure(res, 401, 'Usuário ou senha inválidos');
    }
    const loginName = body.username.trim().toLowerCase();
    if (!loginName) return failure(res, 401, 'Usuário ou senha inválidos');
    if (!await allow('login-ip', requestIP(req), 50, 900) || !await allow('login-user', loginName, 10, 900)) {
      return failure(res, 429, 'Muitas tentativas de login. Aguarde e tente novamente.');
    }

    async function second(user,name,emailRequired){
      const result=store===accountStore?await loginFactor(user,body):'none';
      if(result==='bad'){
        await audit(user,'Falha no segundo fator',401);
        return failure(res,401,'Código inválido ou já utilizado.');
      }
      if(result==='ask'||result?.options)return send(res,202,{requiresOtp:true,options:result.options});
      if(result==='none'&&emailRequired){
        if(!await allow('login-mail', user, 1, 60))return failure(res,429,'Aguarde um minuto para solicitar outro código.');
        return challenge(res,'login',user,{remember:body.remember===true});
      }
      return issueSession(req,res,user,body.remember===true,name,result==='ok');
    }
    const legacy = legacyNames.get(loginName);
    if (legacy) {
      if (!equal(body.password, accounts.get(legacy))) {
        await checkPassword(body.password);
        if(store===accountStore)await audit(legacy,'Falha de login',401);
        return failure(res, 401, 'Usuário ou senha inválidos');
      }
      return second(legacy);
    }

    const account = isAutomationEmail(loginName) ? await store.findAccount(loginName) : null;
    if (!await checkPassword(body.password, account?.passwordHash)) {
      if(store===accountStore&&account)await audit(account.email,'Falha de login',401);
      return failure(res, 401, 'Usuário ou senha inválidos');
    }
    return second(account.email,account.name,account.twoFactor);
  }

  async function register(req, res, body) {
    if (!registrationEnabled) {
      return failure(res, 503, 'O cadastro será liberado quando o código de proteção for configurado.');
    }
    if (!await allow('register-ip', requestIP(req), 20, 900)) {
      return failure(res, 429, 'Muitas tentativas de cadastro. Aguarde e tente novamente.');
    }
    if (typeof body.inviteCode !== 'string' || body.inviteCode.length > 256 || !equal(body.inviteCode.trim(), invitation)) {
      return failure(res, 403, 'Código de proteção inválido.');
    }
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!name || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name)) return failure(res, 400, 'Informe seu nome.');
    if (!isAutomationEmail(email)) return failure(res, 400, 'Informe um e-mail válido.');
    if (typeof body.password !== 'string' || body.password.length < 12 || body.password.length > 128) {
      return failure(res, 400, 'Escolha uma senha entre 12 e 128 caracteres.');
    }
    if (legacyNames.has(email) || email === contactUser || await store.findAccount(email)) {
      return failure(res, 409, 'Já existe uma conta com esse e-mail. Entre com sua conta.');
    }
    if (!await allow('register-email', email, 1, 60)) {
      return failure(res, 429, 'Aguarde um minuto antes de solicitar outro código por e-mail.');
    }
    await challenge(res, 'register', email, {
      name, passwordHash:await hashPassword(body.password), twoFactor:body.twoFactor === true, remember:body.remember === true,
    });
  }

  async function verify(req, res, body) {
    const {challengeId, code, kind} = body;
    if (typeof challengeId !== 'string' || !challengePattern.test(challengeId) ||
        typeof code !== 'string' || !/^\d{6}$/.test(code) || !['login', 'register'].includes(kind)) {
      return failure(res, 400, 'Informe o código de seis dígitos enviado por e-mail.');
    }
    if (kind === 'register' && !registrationEnabled) {
      return failure(res, 503, 'O cadastro será liberado quando o código de proteção for configurado.');
    }
    if (!await allow('verify-ip', requestIP(req), 40, 900)) {
      return failure(res, 429, 'Muitas tentativas de confirmar o código. Aguarde e tente novamente.');
    }
    const result = await store.verifyChallenge({id:challengeId, kind, digest:codeDigest(kind, challengeId, code)});
    if (!result) return failure(res, 400, 'Código inválido ou expirado. Peça outro se necessário.');
    const account = kind === 'login' ? await store.findAccount(result.email) : null;
    if (kind === 'login' && !account) return failure(res, 401, 'Usuário ou senha inválidos');
    if(store===accountStore && await loginFactor(result.email,{})!=='none')return failure(res,401,'Entre novamente com o autenticador.');
    await issueSession(req, res, result.email, result.remember, result.name ?? account?.name);
  }

  async function handleAuth(req, res) {
    const path = req.url.split('?', 1)[0];
    const method = authPaths.get(path);
    if (!method) return false;

    try {
      if (req.method !== method) failure(res, 405, 'Método inválido.');
      else if (path === '/api/session') {
        const user = await getUser(req);
        if (!user) send(res, 200, {authenticated:false});
        else {
          const name = accounts.has(user) ? undefined : (await store.findAccount(user))?.name;
          send(res, 200, {authenticated:true, user, ...(name ? {name} : {})});
        }
      } else if (path === '/api/auth/options') send(res, 200, {registrationEnabled});
      else if (!sameOrigin(req)) failure(res, 403, 'Origem inválida.');
      else if (path === '/api/logout') {
        const token = sessionToken(req);
        if (sessionPattern.test(token)) await store.deleteSession(sha256(token));
        send(res, 200, {ok:true}, {'Set-Cookie':cookieName + '=; Max-Age=0; ' + cookieOptions(req)});
      } else {
        const body = await readBody(req, res);
        if (body) {
          if (path === '/api/login') await login(req, res, body);
          else if (path === '/api/register') await register(req, res, body);
          else await verify(req, res, body);
        }
      }
    } catch (error) {
      console.error('Falha no serviço de autenticação.', error?.code && /^[A-Z0-9_]{2,24}$/.test(error.code) ? error.code : '');
      failure(res, 503, 'O serviço de autenticação está indisponível. Tente novamente em instantes.');
    }
    return true;
  }

  return {handleAuth, requireAuth};
}

export async function confirmPassword(user,value){
  if(typeof value!=='string'||!value||value.length>512)return false;
  if(accounts.has(user))return equal(value,accounts.get(user));
  const account=await accountStore.findAccount(user);
  return Boolean(account)&&checkPassword(value,account.passwordHash);
}
export const {handleAuth, requireAuth} = createAuthHandlers();
