import { chmod, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import makeWASocket, { DisconnectReason, generateMessageIDV2 } from '@whiskeysockets/baileys';
import { Pool } from 'pg';
import QRCode from 'qrcode';
import pino from 'pino';
import { openAuth } from './auth.mjs';
import { downloadAudio, downloadDocument } from './audio.mjs';
import { accountIdOf, numberOf, toMessage } from './messages.mjs';
import { createWhatsAppSender } from './outbound.mjs';
import { createWhatsAppProfilePhotoWorker } from './profile-photos.mjs';
import { ingestWhatsAppMessage } from '../../whatsapp-store.mjs';
import { claimWhatsAppText, finishWhatsAppText, recoverWhatsAppOutbox } from '../../whatsapp-outbox.mjs';

const stateDirectory = '/state';
const pairingWindowMs = 120_000;
const qrLifetimeMs = 45_000;
const heartbeatMs = 15_000;
const logger = pino({ level: 'silent' });
const terminalReasons = new Set([
  DisconnectReason.loggedOut, DisconnectReason.badSession, DisconnectReason.multideviceMismatch,
  DisconnectReason.connectionReplaced, DisconnectReason.forbidden
]);

process.umask(0o077);
if (!process.env.DATABASE_URL) throw Error('Configure DATABASE_URL para a conexão PostgreSQL.');
await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
await chmod(stateDirectory, 0o700);
const auth = openAuth(join(stateDirectory, 'whatsapp.sqlite'));
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  application_name: 'crm-apito-whatsapp',
  max: 3,
  connectionTimeoutMillis: 8000,
  query_timeout: 10000
});
pool.on('error', () => console.error('Falha em uma conexão ociosa com o PostgreSQL.'));
const owner = await pool.connect();
const { rows: [lock] } = await owner.query('SELECT pg_try_advisory_lock(24277518, 1) AS acquired');
if (!lock?.acquired) throw Error('Já existe um serviço WhatsApp ativo.');
owner.on('error', () => process.exit(1));
await recoverWhatsAppOutbox(owner.query.bind(owner));

let socket;
let stopping = false;
let pairingUntil = 0;
let lastPairRequest = auth.disabledAt() ?? 0;
let retryAt = 0;
let retries = 0;
let mode = auth.state.creds.me?.id ? 'disconnected' : 'idle';
let lastHeartbeat = 0;
let lifecycle = Promise.resolve();
let draining;
let nextDrainAt = 0;
let queueWarned = false;
let sending;
let nextSendAt = 0;
let checkingPhoto;
let nextProfileCheck = 0;

function socketAccount(current) {
  return accountIdOf(auth.state.creds.me?.id) || accountIdOf(current.user?.id);
}

function activeConnection() {
  const current = socket;
  if (stopping || mode !== 'connected' || !current?.ws.isOpen) return null;
  const accountId = socketAccount(current);
  return accountId ? {socket:current, accountId} : null;
}

const sendNext = createWhatsAppSender({
  connection: activeConnection,
  claim: accountId => claimWhatsAppText(pool.query.bind(pool), accountId),
  finish: (id, status, providerId) => finishWhatsAppText(pool.query.bind(pool), id, status, providerId),
  messageId: current => generateMessageIDV2(current.user?.id)
});

const checkNextProfilePhoto = createWhatsAppProfilePhotoWorker({
  connection: activeConnection,
  query: pool.query.bind(pool)
});

function refreshProfilePhoto() {
  if (checkingPhoto || stopping || Date.now() < nextProfileCheck) return;
  nextProfileCheck = Date.now() + 5000;
  checkingPhoto = checkNextProfilePhoto().catch(() => {
    nextProfileCheck = Date.now() + 60_000;
    console.error('A atualização de foto de perfil do WhatsApp será retomada em 60 segundos.');
  }).finally(() => { checkingPhoto = undefined; });
}

async function transaction(operation) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function status(state, { qr = null, expires = null, phone = '', accountId = null } = {}) {
  const result = await owner.query(
    `UPDATE crm.whatsapp_connection
     SET state=$1,qr_png=$2,qr_expires_at=$3,connected_phone=$4,connected_account_id=$5,updated_at=clock_timestamp()
     WHERE id=1`,
    [state, qr, expires, phone, accountId]
  );
  if (result.rowCount !== 1) throw Error('Registro de conexão WhatsApp indisponível.');
  mode = state;
  lastHeartbeat = Date.now();
}

function schedule(action) {
  const result = lifecycle.then(() => stopping ? undefined : action());
  lifecycle = result.catch(() => {
    console.error('Não foi possível atualizar a conexão WhatsApp.');
    process.exit(1);
  });
  return lifecycle;
}

function stopSocket() {
  const current = socket;
  socket = undefined;
  current?.end(undefined);
}

function drainQueue() {
  if (draining || stopping || Date.now() < nextDrainAt) return;
  draining = (async () => {
    for (const { seq, message } of auth.queued()) {
      if (stopping) break;
      const { audioSource, documentSource, ...packet } = message;
      if (audioSource || documentSource) {
        if (audioSource) packet.audio = await downloadAudio(audioSource);
        if (documentSource) packet.document = await downloadDocument(documentSource);
        if (stopping) break;
        auth.updateQueued(seq, packet);
      }
      await ingestWhatsAppMessage(transaction, packet);
      auth.complete(seq);
      queueWarned = false;
    }
  })().catch(() => {
    nextDrainAt = Date.now() + 30_000;
    console.error('Mensagens preservadas na fila local. Nova tentativa de gravação em 30 segundos.');
  }).finally(() => { draining = undefined; });
}

function drainOutbound() {
  if (sending || stopping || Date.now() < nextSendAt) return;
  sending = sendNext().catch(() => {
    nextSendAt = Date.now() + 15_000;
    console.error('O processamento da fila de envio será retomado em 15 segundos.');
  }).finally(() => { sending = undefined; });
}

function receive(current, messages, { historical = false } = {}) {
  if (current !== socket || stopping || !Array.isArray(messages)) return;
  const accountId = socketAccount(current);
  const captureSince = auth.sessionStart();
  if (!captureSince || !accountId) return;
  const batch = messages.map(message => toMessage(message, { accountId, captureSince, historical })).filter(Boolean);
  if (!batch.length) return;
  try {
    if (!auth.enqueue(batch) && !queueWarned) {
      console.error('Fila de mensagens acima do limite.');
      queueWarned = true;
    }
  } catch {
    console.error('Não foi possível persistir a fila local.');
    process.exit(1);
  }
  drainQueue();
}

async function onConnection(current, update) {
  if (current !== socket) return;
  if (update.qr) {
    if (!pairingUntil || Date.now() >= pairingUntil) {
      stopSocket();
      auth.disable(Date.now());
      console.warn('WhatsApp solicitou novo vínculo fora da janela de pareamento.');
      await status('disconnected');
      return;
    }
    const expires = new Date(Math.min(Date.now() + qrLifetimeMs, pairingUntil));
    const qr = (await QRCode.toBuffer(update.qr, { type: 'png', width: 320, margin: 2 })).toString('base64');
    await status('pairing', { qr, expires });
  }
  if (update.connection === 'open') {
    pairingUntil = 0;
    retries = 0;
    await status('connected', {phone:numberOf(current.user?.id), accountId:socketAccount(current) || null});
  }
  if (update.connection === 'close') {
    socket = undefined;
    const code = update.lastDisconnect?.error?.output?.statusCode;
    const paired = Boolean(auth.state.creds.me?.id);
    if (terminalReasons.has(code) || (!paired && Date.now() >= pairingUntil)) {
      auth.disable(Date.now());
      console.warn('WhatsApp encerrou a sessão. Código informado:', Number.isInteger(code) ? code : 'indisponível');
      pairingUntil = 0;
      await status('disconnected');
      return;
    }
    retries++;
    retryAt = Date.now() + (code === DisconnectReason.restartRequired ? 250 : Math.min(30_000, 1000 * 2 ** Math.min(retries, 5)));
    await status(paired ? 'disconnected' : 'pairing');
  }
}

async function startSocket() {
  if (!auth.sessionStart()) auth.setSessionStart(Date.now());
  const current = makeWASocket({
    auth: auth.state,
    logger,
    syncFullHistory: false,
    markOnlineOnConnect: false,
    connectTimeoutMs: 20_000,
    qrTimeout: qrLifetimeMs,
    shouldIgnoreJid: jid => /@(?:g\.us|broadcast|newsletter)$/.test(jid)
  });
  socket = current;
  current.ev.on('creds.update', update => {
    if (current === socket) {
      try { auth.saveCreds(update); }
      catch {
        console.error('Não foi possível persistir a sessão WhatsApp.');
        process.exit(1);
      }
    }
  });
  current.ev.on('messages.upsert', ({ type, messages }) => {
    if (type === 'notify' || type === 'append') receive(current, messages);
  });
  current.ev.on('messaging-history.set', ({ messages }) => {
    receive(current, messages, { historical: true });
  });
  current.ev.on('connection.update', update => void schedule(() => onConnection(current, update)));
}

async function tick() {
  const { rows: [row] } = await owner.query(
    'SELECT pair_requested_at, qr_expires_at FROM crm.whatsapp_connection WHERE id=1'
  );
  if (!row) throw Error('Registro de conexão WhatsApp indisponível.');
  const now = Date.now();
  const requestedAt = row.pair_requested_at?.getTime() ?? 0;
  if (requestedAt > lastPairRequest) {
    lastPairRequest = requestedAt;
    if (now - requestedAt < pairingWindowMs && mode !== 'connected') {
      if (auth.disabledAt() || !auth.state.creds.me?.id) {
        stopSocket();
        auth.reset();
        // Use second precision, the same as WhatsApp message timestamps.
        auth.setSessionStart(Math.floor(now / 1000) * 1000);
      }
      pairingUntil = requestedAt + pairingWindowMs;
      retryAt = 0;
      retries = 0;
      await status('pairing');
    }
  }
  if (pairingUntil && now >= pairingUntil && !auth.state.creds.me?.id) {
    stopSocket();
    auth.disable(now);
    pairingUntil = 0;
    await status('disconnected');
  }
  if (!socket && !auth.disabledAt() && now >= retryAt && (auth.state.creds.me?.id || pairingUntil > now)) {
    await startSocket();
  }
  if (now - lastHeartbeat >= heartbeatMs || (row.qr_expires_at && +row.qr_expires_at <= now)) {
    await owner.query(
      `UPDATE crm.whatsapp_connection
       SET qr_png=CASE WHEN qr_expires_at<=clock_timestamp() THEN NULL ELSE qr_png END,
           qr_expires_at=CASE WHEN qr_expires_at<=clock_timestamp() THEN NULL ELSE qr_expires_at END,
           updated_at=clock_timestamp()
       WHERE id=1`
    );
    lastHeartbeat = now;
  }
}

async function shutdown() {
  if (stopping) return;
  stopping = true;
  stopSocket();
  await lifecycle;
  await status(auth.state.creds.me?.id ? 'disconnected' : 'idle').catch(() => {});
  await Promise.all([draining, sending, checkingPhoto]);
  owner.release();
  auth.close();
  await pool.end();
}

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());

await status(mode);
console.log('Serviço WhatsApp pronto para solicitação do CRM.');
while (!stopping) {
  await schedule(tick);
  drainQueue();
  drainOutbound();
  refreshProfilePhoto();
  if (!stopping) await delay(2000);
}
