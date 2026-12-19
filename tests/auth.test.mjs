import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';

process.env.CRM_ADMIN_USER = 'admin';
process.env.CRM_ADMIN_PASSWORD = 'senha-de-teste-segura';
process.env.CRM_SESSION_SECRET = 'a'.repeat(64);
const {authenticatedUsername, createAuthHandlers} = await import('../auth.mjs');

const inviteCode = 'teste-protecao';
const loginDetails = {username:'admin', password:'senha-de-teste-segura'};
const registration = {
  name:'Ana Teste', email:'  ANA@EXAMPLE.TEST  ', password:'senha-com-mais-de-12', inviteCode, twoFactor:true, remember:true,
};

function request(url, method = 'GET', body, cookie, headers = {}) {
  return {
    url, method, socket:{remoteAddress:'127.0.0.1'},
    headers:{host:'localhost:4317', ...(body && {'content-type':'application/json'}), ...(cookie && {cookie}), ...headers},
    async *[Symbol.asyncIterator]() { if (body) yield Buffer.from(JSON.stringify(body)); },
  };
}
function response() {
  return {
    status:undefined, headers:undefined, body:undefined,
    writeHead(status, headers) { this.status = status; this.headers = headers; return this; },
    end(body) { this.body = JSON.parse(body); return this; },
  };
}
function testAuth({invitation = inviteCode, canSend = true} = {}) {
  const accounts = new Map();
  const sessions = new Map();
  const challenges = new Map();
  const limits = new Map();
  const sentCodes = [];
  const store = {
    async findAccount(email) { return accounts.get(email); },
    async allowAttempt(scope, key, max) {
      const limitKey = scope + ':' + key;
      const count = limits.get(limitKey) ?? 0;
      limits.set(limitKey, count + 1);
      return count < max;
    },
    async createChallenge(challenge) { challenges.set(challenge.id, challenge); },
    async deleteChallenge(id) { challenges.delete(id); },
    async verifyChallenge({id, kind, digest}) {
      const challenge = challenges.get(id);
      if (!challenge || challenge.kind !== kind || challenge.digest !== digest || challenge.expiresAt <= Date.now()) return null;
      challenges.delete(id);
      const {email, pending:{remember, ...data}} = challenge;
      if (kind === 'register') accounts.set(email, {email, ...data});
      return {email, remember, name:data.name};
    },
    async createSession(session) { sessions.set(session.digest, session); },
    async getSession(digest) { return sessions.get(digest)?.user; },
    async deleteSession(digest) { sessions.delete(digest); },
  };
  const {handleAuth, requireAuth} = createAuthHandlers({store, inviteCode:invitation, sendCode:async message => {
    if (!canSend) throw Error('SMTP de teste indisponível');
    sentCodes.push(message);
  }});
  async function send(url, method, body, cookie, headers) {
    const res = response();
    assert.equal(await handleAuth(request(url, method, body, cookie, headers), res), true);
    return res;
  }
  return {send, requireAuth, sentCodes, accounts, sessions, challenges};
}
const cookie = result => result.headers['Set-Cookie'].split(';')[0];

test('conta existente preserva login, sessão autenticada e logout com revogação', async () => {
  const {send, requireAuth, sessions} = testAuth();
  assert.deepEqual((await send('/api/session')).body, {authenticated:false});
  const invalid = await send('/api/login', 'POST', {...loginDetails, password:'incorreta'});
  assert.equal(invalid.status, 401);
  assert.equal(invalid.headers['Set-Cookie'], undefined);

  const login = await send('/api/login', 'POST', loginDetails);
  assert.equal(login.status, 200);
  assert.match(login.headers['Set-Cookie'], /HttpOnly; SameSite=Strict/);
  assert.doesNotMatch(login.headers['Set-Cookie'], /Max-Age/);
  assert.equal(sessions.size, 1);
  assert.ok(!sessions.has(cookie(login).split('=')[1]));
  assert.deepEqual((await send('/api/session', 'GET', undefined, cookie(login))).body, {authenticated:true, user:'admin'});

  const authed = request('/api/crm', 'GET', undefined, cookie(login));
  assert.equal(await requireAuth(authed, response()), true);
  assert.equal(authenticatedUsername(authed), 'admin');
  const tampered = response();
  assert.equal(await requireAuth(request('/api/crm', 'GET', undefined, cookie(login) + 'x'), tampered), false);
  assert.equal(tampered.status, 401);
  const logout = await send('/api/logout', 'POST', undefined, cookie(login));
  assert.equal(logout.status, 200);
  assert.match(logout.headers['Set-Cookie'], /Max-Age=0/);
  assert.deepEqual((await send('/api/session', 'GET', undefined, cookie(login))).body, {authenticated:false});

  const old = Buffer.from(JSON.stringify({user:'admin', expires:Date.now()+60000})).toString('base64url');
  const signature = createHmac('sha256', process.env.CRM_SESSION_SECRET).update(old).digest('base64url');
  assert.deepEqual((await send('/api/session', 'GET', undefined, 'crm_apito_session=' + old + '.' + signature)).body,
    {authenticated:false}); // Cookies sem sessão revogável exigem novo login.
});

test('cadastro ativa a conta somente após confirmar e exige novo código a cada login com 2FA', async () => {
  const {send, accounts, sentCodes, challenges} = testAuth();
  assert.equal((await send('/api/register', 'POST', {...registration, inviteCode:'incorreto'})).status, 403);
  assert.equal((await send('/api/register', 'POST', registration, undefined, {origin:'https://other.example.test'})).status, 403);
  assert.equal(sentCodes.length, 0);

  const signup = await send('/api/register', 'POST', registration);
  assert.equal(signup.status, 202);
  assert.ok(signup.body.requiresCode);
  assert.equal(signup.headers['Set-Cookie'], undefined);
  assert.equal(accounts.size, 0);
  const signupCode = sentCodes[0].code;
  assert.match(signupCode, /^\d{6}$/);
  assert.equal(sentCodes[0].email, 'ana@example.test');
  const pending = challenges.get(signup.body.challengeId);
  assert.ok(pending.digest !== signupCode);
  assert.ok(!JSON.stringify(pending).includes(registration.password));

  const verify = {challengeId:signup.body.challengeId, code:signupCode, kind:'register'};
  assert.equal((await send('/api/auth/verify', 'POST', {...verify, kind:'login'})).status, 400);
  const wrongCode = signupCode === '000000' ? '000001' : '000000';
  assert.equal((await send('/api/auth/verify', 'POST', {...verify, code:wrongCode})).status, 400);
  assert.equal(accounts.size, 0);
  const confirmed = await send('/api/auth/verify', 'POST', verify, undefined, {'x-forwarded-proto':'https'});
  assert.equal(confirmed.status, 200);
  assert.match(confirmed.headers['Set-Cookie'], /; Secure; Max-Age=2592000/);
  assert.deepEqual(confirmed.body, {ok:true, user:'ana@example.test', name:'Ana Teste'});
  assert.deepEqual((await send('/api/session', 'GET', undefined, cookie(confirmed))).body,
    {authenticated:true, user:'ana@example.test', name:'Ana Teste'});
  assert.equal((await send('/api/auth/verify', 'POST', verify)).status, 400);
  const login = await send('/api/login', 'POST', {username:registration.email, password:registration.password});
  assert.equal(login.status, 202);
  assert.equal(login.headers['Set-Cookie'], undefined);
  assert.equal(sentCodes[1].kind, 'login');
  const loggedIn = await send('/api/auth/verify', 'POST', {challengeId:login.body.challengeId, code:sentCodes[1].code, kind:'login'});
  assert.equal(loggedIn.status, 200);
  assert.equal(loggedIn.body.name, registration.name);
  assert.doesNotMatch(loggedIn.headers['Set-Cookie'], /Max-Age/);
});

test('cadastro permanece fechado sem código e falhas de entrega eliminam o desafio', async () => {
  const disabled = testAuth({invitation:''});
  assert.deepEqual((await disabled.send('/api/auth/options')).body, {registrationEnabled:false});
  assert.equal((await disabled.send('/api/register', 'POST', registration)).status, 503);
  assert.equal(disabled.sentCodes.length, 0);

  const offline = testAuth({canSend:false});
  assert.equal((await offline.send('/api/register', 'POST', registration)).status, 503);
  assert.equal(offline.challenges.size, 0);
  assert.equal(offline.accounts.size, 0);
});

test('a configuração sem 2FA exige confirmação no cadastro e permite login direto com senha', async () => {
  const {send, accounts, sentCodes, challenges} = testAuth();
  const signup = await send('/api/register', 'POST', {...registration, twoFactor:false});
  assert.equal(signup.status, 202);
  assert.equal(accounts.size, 0);
  const proof = {challengeId:signup.body.challengeId, code:sentCodes[0].code, kind:'register'};
  challenges.get(proof.challengeId).expiresAt = new Date(0);
  assert.equal((await send('/api/auth/verify', 'POST', proof)).status, 400);
  challenges.get(proof.challengeId).expiresAt = new Date(Date.now()+10000);
  assert.equal((await send('/api/auth/verify', 'POST', proof)).status, 200);
  const signedIn = await send('/api/login', 'POST', {username:'ana@example.test', password:registration.password});
  assert.equal(signedIn.status, 200);
  assert.ok(signedIn.headers['Set-Cookie']);
  assert.equal(sentCodes.length, 1);
});

test('tentativas de senha repetidas são limitadas antes da validação', async () => {
  const {send} = testAuth();
  for (let i = 0; i < 10; i++) {
    assert.equal((await send('/api/login', 'POST', {...loginDetails, password:'incorreta'})).status, 401);
  }
  assert.equal((await send('/api/login', 'POST', loginDetails)).status, 429);
});
