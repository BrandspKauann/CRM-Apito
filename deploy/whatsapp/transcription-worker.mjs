import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool} from 'pg';
import {transcribeAudio} from './transcription.mjs';

const config=(await readFile('/run/secrets/database_url','utf8')).trim();
if (!config) throw Error('Configure uma conexão privada para a transcrição.');
const pool=new Pool({connectionString:config,max:1,application_name:'crm-apito-transcricao',
  connectionTimeoutMillis:6000,query_timeout:10000});
pool.on('error',()=>console.error('Conexão ociosa da transcrição foi encerrada.'));
const stop=new AbortController();
for (const signal of ['SIGTERM','SIGINT']) process.once(signal,()=>stop.abort());

async function runNext() {
  const {rows:[job]}=await pool.query('SELECT * FROM crm.claim_whatsapp_transcription()');
  if (!job) return false;
  let status='unavailable',text=null;
  try {
    text=await transcribeAudio({content:job.content,mimeType:job.mime_type},{signal:stop.signal});
    status=text ? 'done' : 'unavailable';
  } catch (error) {
    if (!error?.permanent) status='retry';
  }
  await pool.query('SELECT crm.finish_whatsapp_transcription($1,$2,$3,$4,$5)',
    [job.conversation_id,job.provider_id,job.attempt,status,text || null]);
  return true;
}

console.log('Fila de transcrição do WhatsApp iniciada.');
try {
  while (!stop.signal.aborted) {
    let wait=6000;
    try {
      if (await runNext()) wait=1500;
    } catch {
      console.error('A fila de transcrição será retomada em 20 segundos.');
      wait=20000;
    }
    await delay(wait,undefined,{signal:stop.signal}).catch(error=>{
      if (!stop.signal.aborted) throw error;
    });
  }
} finally { await pool.end(); }
