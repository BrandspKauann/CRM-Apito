import {decodeMessageNode, jidNormalizedUser} from '@whiskeysockets/baileys';
import {accountIdOf, toMessage} from './messages.mjs';
import {downloadAudio, downloadDocument} from './audio.mjs';

// The campaign is persisted independently by finishWhatsAppText. Its local
// echoes would otherwise compete with inbound decryption on messageMutex.
export const socketOptions = {emitOwnEvents:false};

// Baileys 7 starts the first 100-item batch on offline_preview. A busy
// account may never reach live delivery until subsequent batches are read.
// Request only after a quiet period, and stop on completion or lack of progress.
export function resumeBatches(socket, {active, count, now=Date.now}) {
  let waiting=false, finished=false, inFlight=false, last=0, attempts=0, progress=0, empty=0;
  function preview() {
    if (finished || waiting || !active()) return;
    waiting=true;
    last=now();
    count('preview');
  }
  function seen(node) {
    if (!waiting || !['message','receipt','notification','call'].includes(node?.tag)) return;
    if (node.attrs?.offline == null) return;
    progress++;
    last=now();
  }
  function end() {
    if (finished) return;
    finished=true;
    waiting=false;
    socket.ws.off('frame',seen);
    socket.ws.off('CB:ib,,offline_preview',preview);
    socket.ws.off('CB:ib,,offline',complete);
  }
  function complete() { count('syncDone'); end(); }
  async function poll() {
    if (!waiting || inFlight || !active() || !socket.ws.isOpen || now()-last < 5000) return;
    if (attempts>=50 || (!progress && empty>=3)) {
      count('syncStalled');
      end();
      return;
    }
    if (progress) empty=0;
    else empty++;
    progress=0;
    attempts++;
    last=now();
    inFlight=true;
    try {
      await socket.sendNode({tag:'ib',attrs:{},content:[{tag:'offline_batch',attrs:{count:'100'}}]});
      count('nextBatch');
    } catch {
      count('batchError');
      end();
    } finally { inFlight=false; }
  }
  socket.ws.on('CB:ib,,offline_preview',preview);
  socket.ws.on('frame',seen);
  socket.ws.on('CB:ib,,offline',complete);
  socket.ev.on('connection.update', ({connection,receivedPendingNotifications})=>{
    if (connection==='close' || receivedPendingNotifications) end();
  });
  return poll;
}

// Track only the envelope of recent, direct messages. If the normal upsert
// never arrives, ask OUR linked phone for the original once. Never send an
// outbound chat, create a second socket, or persist ciphertext in logs.
export function observeInbox(socket, {me, active, captureSince, accept, count,
  now=Date.now, waitMs=35_000}) {
  const sync = resumeBatches(socket,{active,count,now});
  const pending = new Map();
  const attempted = new Map();
  let nextRecovery = 0;
  function observe(node) {
    if (!active() || !['text','media'].includes(node?.attrs?.type)) return;
    let info;
    try {
      const identity = me();
      info = decodeMessageNode(node, identity.id, identity.lid || '').fullMessage;
    } catch { count('invalidEnvelope'); return; }
    const {key,messageTimestamp} = info;
    if (key.fromMe || !accountIdOf(key.remoteJid) || !/^[\w.-]{1,160}$/.test(key.id) ||
        !Number.isSafeInteger(messageTimestamp) || messageTimestamp*1000 < captureSince ||
        messageTimestamp*1000 > now()+300000) return;
    count('direct');
    if (pending.size >= 256 || pending.has(key.id) || attempted.has(key.id)) return;
    const clean = {...key, remoteJid:jidNormalizedUser(key.remoteJid)};
    pending.set(key.id,{key:clean,messageTimestamp,due:now()+waitMs});
  }
  function consume(messages,historical=false) {
    if (!active() || !Array.isArray(messages)) return;
    const batch = [];
    const accountId = accountIdOf(me()?.id);
    if (!accountId || !captureSince) return;
    for (const message of messages) {
      const key = message?.key;
      if (!key) continue;
      if (message.message) pending.delete(key.id);
      try {
        const packet = toMessage(message,{accountId,captureSince,historical});
        if (packet) {
          batch.push(packet);
          if (packet.direction === 'inbound') count(historical ? 'history' : 'received');
        } else if (!key.fromMe && accountIdOf(key.remoteJid)) {
          count(message.message ? 'other' : 'placeholder');
        }
      } catch { count('invalidContent'); }
    }
    if (batch.length) accept(batch);
  }
  async function check() {
    const time = now();
    if (!active() || time < nextRecovery) return;
    for (const [id,expires] of attempted) if (expires <= time) attempted.delete(id);
    for (const [id,entry] of pending) {
      if (entry.due > time) break;
      pending.delete(id);
      if (time-entry.due > 300000) { count('expired'); continue; }
      nextRecovery = time+5000;
      attempted.set(id,time+600000);
      count('retry');
      const {key,messageTimestamp} = entry;
      try { await socket.requestPlaceholderResend(key,{key,messageTimestamp}); }
      catch { count('retryError'); }
      break;
    }
  }
  socket.ws.on('CB:message', observe);
  socket.ev.on('messages.upsert', ({messages,type}) => {
    if (type === 'notify' || type === 'append') consume(messages);
  });
  socket.ev.on('messages.update', changes => {
    if (!Array.isArray(changes)) return;
    consume(changes.filter(c=>c?.update?.message && c.update.messageTimestamp)
      .map(({key,update})=>({...update,key})));
  });
  socket.ev.on('messaging-history.set', ({messages}) => consume(messages,true));
  const timer = setInterval(()=>{ void sync(); void check(); },2000);
  timer.unref();
  socket.ev.on('connection.update', ({connection}) => {
    if (connection === 'close') {
      clearInterval(timer);
      socket.ws.off('CB:message',observe);
      pending.clear();
      attempted.clear();
    }
  });
  return check;
}

// Keep separate capacity for text and media. Neither lane awaits a campaign
// request. Failed entries stay in SQLite, without blocking unrelated entries.
export function inboxPump({auth,store,count,stopping,now=Date.now,
  audio=downloadAudio,document=downloadDocument}) {
  const running = new Map();
  const retry = new Map();
  async function persist(seq,message) {
    const {audioSource,documentSource,...packet}=message;
    if (audioSource || documentSource) {
      if (audioSource) packet.audio = await audio(audioSource);
      if (documentSource) packet.document = await document(documentSource);
      if (stopping()) return;
      if (!packet.audio && !packet.document) {
        count('mediaError');
        if ((retry.get(seq)?.tries ?? 0) < 2) throw Error('media');
      }
      auth.updateQueued(seq,packet);
    }
    const result = await store(packet);
    auth.complete(seq);
    retry.delete(seq);
    count(result.inserted ? 'stored' : 'duplicate');
  }
  function drain() {
    if (stopping()) return;
    const lanes = new Set(running.values().map(job=>job.lane));
    for (const {seq,message} of auth.queued()) {
      if (lanes.size===2) break;
      const lane = message.audioSource || message.documentSource ? 'media' : 'chat';
      if (lanes.has(lane) || running.has(seq) || retry.get(seq)?.after > now()) continue;
      lanes.add(lane);
      const task = persist(seq,message).catch(()=>{
        const tries = (retry.get(seq)?.tries ?? 0) + 1;
        retry.set(seq,{tries,after:now()+Math.min(30000,tries*5000)});
        count('deferred');
      }).finally(()=>{
        running.delete(seq);
        if (!stopping()) setImmediate(drain);
      });
      running.set(seq,{lane,task});
    }
  }
  return {drain, finish:()=>Promise.all([...running.values()].map(job=>job.task))};
}
