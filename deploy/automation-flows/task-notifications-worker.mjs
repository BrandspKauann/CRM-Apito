import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool} from 'pg';
import * as webPush from 'web-push';
import {createTaskPushTransport, runTaskPushWork} from '../../task-push-delivery.mjs';

const shutdown = new AbortController();
process.once('SIGINT', () => shutdown.abort());
process.once('SIGTERM', () => shutdown.abort());

async function loadTransport() {
  try {
    const config = JSON.parse(await readFile('/run/secrets/task_web_push','utf8'));
    return createTaskPushTransport(config, {webPush});
  } catch {
    throw Error('Configure o arquivo privado de chaves Web Push para os lembretes.');
  }
}

await run(await loadTransport());

async function run(send) {
  const connectionString = (await readFile('/run/secrets/database_url','utf8')).trim();
  if (!/^postgres(?:ql)?:\/\//.test(connectionString)) throw Error('Configure a conexão PostgreSQL dos lembretes.');
  const pool = new Pool({
    connectionString, application_name:'crm-apito-task-notifications', max:1,
    connectionTimeoutMillis:8_000, query_timeout:15_000, statement_timeout:12_000, keepAlive:true,
  });
  const query = pool.query.bind(pool);
  pool.on('error', () => console.error('A conexão ociosa dos lembretes foi encerrada.'));
  let previous;
  try {
    while (!shutdown.signal.aborted) {
      let ready = true;
      try { await runTaskPushWork({query, send, signal:shutdown.signal}); }
      catch { ready = false; }
      if (ready !== previous) console.log(ready ? 'Processamento dos lembretes disponível.' : 'Falha temporária nos lembretes.');
      previous = ready;
      await delay(ready ? 8_000 : 30_000, undefined, {signal:shutdown.signal}).catch(error => {
        if (error.name !== 'AbortError') throw error;
      });
    }
  } finally {
    await pool.end();
  }
}
