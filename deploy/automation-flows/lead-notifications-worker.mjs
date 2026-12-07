import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool} from 'pg';
import {createLeadNotificationTransport} from '../../lead-notification-evolution.mjs';
import {runWebsiteLeadNotification} from '../../website-lead-notifications.mjs';

const shutdown = new AbortController();
process.once('SIGINT', () => shutdown.abort());
process.once('SIGTERM', () => shutdown.abort());

async function loadConfiguration() {
  try {
    const config = JSON.parse(await readFile('/run/secrets/lead_whatsapp', 'utf8'));
    if (typeof config.enabled !== 'boolean') throw Error();
    return {enabled:config.enabled, transport:createLeadNotificationTransport(config)};
  } catch {
    throw new Error('Confira o arquivo privado do WhatsApp de avisos internos.');
  }
}

async function run({enabled, transport}) {
  const connectionString = (await readFile('/run/secrets/database_url', 'utf8')).trim();
  if (!/^postgres(?:ql)?:\/\//.test(connectionString)) throw Error('Conexão PostgreSQL dos avisos inválida.');
  const pool = new Pool({
    connectionString, application_name:'crm-apito-lead-notifications', max:1,
    connectionTimeoutMillis:8_000, query_timeout:15_000, statement_timeout:12_000, keepAlive:true,
  });
  pool.on('error', () => console.error('A conexão ociosa dos avisos foi encerrada.'));
  let lastState, ready = false, nextCheck = 0;
  const query = pool.query.bind(pool);
  try {
    while (!shutdown.signal.aborted) {
      let state;
      try {
        if (Date.now() >= nextCheck) {
          ready = await transport.check();
          nextCheck = Date.now() + 30_000;
        }
        state = ready ? 'disponível' : 'aguardando o pareamento ou o grupo do Central Suporte';
        if (ready && enabled) {
          const notice = await runWebsiteLeadNotification({query, send:transport.send});
          if (notice?.state === 'deferred') {
            ready = false;
            nextCheck = Date.now() + 10_000;
          }
        }
        if (!enabled) state += ' (envio desativado)';
      } catch {
        state = 'com falha temporária';
      }
      if (state !== lastState) console.log('WhatsApp de avisos internos: %s.', state);
      lastState = state;
      await delay(enabled ? 8_000 : 30_000, undefined, {signal:shutdown.signal}).catch(error => {
        if (error.name !== 'AbortError') throw error;
      });
    }
  } finally {
    await pool.end();
  }
}

await run(await loadConfiguration());
