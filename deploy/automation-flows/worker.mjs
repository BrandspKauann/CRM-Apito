import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool, types } from 'pg';
import { runAutomationWork } from '../../automation-flow-engine.mjs';
import { runAutomationEmailWork } from '../../automation-email-outbox.mjs';

const pollIntervalMs = 5_000;
const maximumRetryMs = 60_000;
const shutdown = new AbortController();
const stop = () => shutdown.abort();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

types.setTypeParser(types.builtins.DATE, value => value);
const connectionString = (await readFile('/run/secrets/database_url', 'utf8')).trim();
if (!/^postgres(?:ql)?:\/\//.test(connectionString)) {
  throw new Error('Configure a conexão PostgreSQL no arquivo privado do serviço.');
}
const smtpKey = (await readFile('/run/secrets/smtp_key', 'utf8')).trim();
if (!/^[a-f0-9]{64}$/.test(smtpKey)) throw new Error('Configure o arquivo privado da chave SMTP.');
process.env.CRM_AUTOMATION_SMTP_KEY = smtpKey;
const pool = new Pool({
  connectionString,
  application_name: 'crm-apito-automation-flows',
  options: '-c search_path=crm,brain,public',
  max: 1,
  connectionTimeoutMillis: 8_000,
  keepAlive: true,
  query_timeout: 35_000,
  statement_timeout: 30_000,
  idle_in_transaction_session_timeout: 30_000
});

function errorCode(error) {
  return typeof error?.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(error.code)
    ? error.code
    : 'ERRO_INTERNO';
}

pool.on('error', error => console.error('Conexão ociosa encerrada (%s).', errorCode(error)));

async function transaction(operation) {
  const client = await pool.connect();
  let releaseError;
  try {
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      releaseError = rollbackError;
    }
    throw error;
  } finally {
    client.release(releaseError);
  }
}

let ready = false;
let nextDelayMs = pollIntervalMs;
try {
  while (!shutdown.signal.aborted) {
    try {
      await runAutomationWork({ transaction });
      await runAutomationEmailWork({transaction, query: pool.query.bind(pool)});
      if (!ready) console.log('Processamento de automações disponível.');
      ready = true;
      nextDelayMs = pollIntervalMs;
    } catch (error) {
      ready = false;
      console.error('Falha temporária no processamento de automações (%s).', errorCode(error));
      nextDelayMs = Math.min(nextDelayMs * 2, maximumRetryMs);
    }
    await delay(nextDelayMs, undefined, { signal: shutdown.signal }).catch(error => {
      if (error.name !== 'AbortError') throw error;
    });
  }
} finally {
  await pool.end();
}
