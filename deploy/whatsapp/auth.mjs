import { DatabaseSync } from 'node:sqlite';
import { BufferJSON, initAuthCreds, proto } from '@whiskeysockets/baileys';

export function openAuth(filename) {
  const database = new DatabaseSync(filename);
  database.exec(`
    PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS pending (seq INTEGER PRIMARY KEY, key TEXT UNIQUE NOT NULL, value TEXT NOT NULL);
  `);
  const select = database.prepare('SELECT value FROM state WHERE key=?');
  const upsert = database.prepare('INSERT INTO state VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const remove = database.prepare('DELETE FROM state WHERE key=?');
  const queueSize = database.prepare('SELECT count(*) AS count FROM pending');
  const enqueue = database.prepare('INSERT INTO pending(key,value) VALUES (?,?) ON CONFLICT(key) DO NOTHING');
  const next = database.prepare('SELECT seq,value FROM pending ORDER BY seq LIMIT 50');
  const updateQueued = database.prepare('UPDATE pending SET value=? WHERE seq=?');
  const complete = database.prepare('DELETE FROM pending WHERE seq=?');
  const read = key => {
    const row = select.get(key);
    return row && JSON.parse(row.value, BufferJSON.reviver);
  };
  const write = (key, value) => upsert.run(key, JSON.stringify(value, BufferJSON.replacer));
  const signalKey = (category, id) => JSON.stringify([category, id]);
  const creds = read('credentials') ?? initAuthCreds();
  const keys = {
    async get(category, ids) {
      return Object.fromEntries(ids.map(id => {
        const value = read(signalKey(category, id));
        return [id, category === 'app-state-sync-key' && value
          ? proto.Message.AppStateSyncKeyData.fromObject(value)
          : value];
      }));
    },
    async set(changes) {
      database.exec('BEGIN IMMEDIATE');
      try {
        for (const [category, values] of Object.entries(changes)) {
          for (const [id, value] of Object.entries(values)) {
            const key = signalKey(category, id);
            if (value == null) remove.run(key);
            else write(key, value);
          }
        }
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    }
  };

  return {
    state: { creds, keys },
    saveCreds: update => {
      Object.assign(creds, update);
      write('credentials', creds);
    },
    sessionStart: () => read('captureSince'),
    setSessionStart: value => write('captureSince', value),
    disabledAt: () => read('disabledAt'),
    disable: time => write('disabledAt', time),
    enqueue: messages => {
      let slots = 4000 - queueSize.get().count;
      for (const message of messages) {
        if (slots <= 0) return false;
        const key = JSON.stringify([message.accountId, message.chatId, message.messageId]);
        slots -= Number(enqueue.run(key, JSON.stringify(message)).changes);
      }
      return true;
    },
    queued: () => next.all().map(({ seq, value }) => ({ seq, message: JSON.parse(value, BufferJSON.reviver) })),
    updateQueued: (seq, message) => updateQueued.run(JSON.stringify(message, BufferJSON.replacer), seq),
    complete: seq => complete.run(seq),
    reset: () => {
      database.exec('DELETE FROM state');
      for (const key of Object.keys(creds)) delete creds[key];
      Object.assign(creds, initAuthCreds());
    },
    close: () => database.close()
  };
}
