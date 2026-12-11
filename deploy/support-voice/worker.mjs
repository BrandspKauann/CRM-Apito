import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {Client} from 'pg';
import {authorizedAudio,evolution} from './evolution.mjs';
import {transcribeAudio} from '../whatsapp/transcription.mjs';

const read=name=>fs.readFileSync('/run/secrets/'+name,'utf8').trim();
const connection=JSON.parse(read('connection'));
const source=JSON.parse(read('source'));
if(source.groupId!==connection.groupId || connection.enabled!==true ||
 !source.accountId || !source.senderJid?.endsWith('@s.whatsapp.net') ||
 !Number.isFinite(Date.parse(source.enabledFrom))) throw Error('Configuração de origem inválida.');
const provider=evolution(connection.instanceToken);
const db=new DatabaseSync('/state/bridge.sqlite');
db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS pending(id TEXT PRIMARY KEY,stamp INTEGER NOT NULL,entry TEXT NOT NULL,attempts INTEGER DEFAULT 0,retry_at INTEGER DEFAULT 0,done INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS progress(id INTEGER PRIMARY KEY CHECK(id=1),stamp INTEGER NOT NULL);`);
const remember=db.prepare('INSERT OR IGNORE INTO pending(id,stamp,entry) VALUES(?,?,?)');
async function discover(){
  const now=Math.floor(Date.now()/1000),initial=Math.ceil(Date.parse(source.enabledFrom)/1000);
  const lower=Math.max(initial,Number(db.prepare('SELECT stamp FROM progress WHERE id=1').get()?.stamp||initial)-86400);
  for(let page=1;;page++) {
    const data=await provider.page(source.groupId,page);
    for(const row of data.records) {
      const audio=authorizedAudio(row,source);
      if(audio && audio.stamp>=lower) remember.run(audio.id,audio.stamp,JSON.stringify(audio));
    }
    if(page>=Number(data.pages) || !data.records.length || data.records.every(row=>Number(row.messageTimestamp)<lower))break;
  }
  db.prepare('INSERT OR REPLACE INTO progress VALUES(1,?)').run(now);
  db.prepare('DELETE FROM pending WHERE done=1 AND stamp<?').run(lower-86400);
}
async function deliver(entry){
  const audio=await provider.download(entry.key);
  const transcript=await transcribeAudio(audio);
  const client=new Client({connectionString:read('database_url'),connectionTimeoutMillis:6000});
  await client.connect();
  try{
    const result=await client.query('SELECT crm.receive_support_voice($1,$2,$3,$4,$5,$6,$7,$8) AS status',
      [source.groupId,source.senderJid,entry.id,new Date(entry.stamp*1000),transcript,audio.mimeType,audio.content,source.accountId]);
    if(!['queued','duplicate'].includes(result.rows[0]?.status))throw Error('Recepção recusada.');
  }finally{await client.end();}
}
let lastStatus='';
function logStatus(text){if(text!==lastStatus){console.log(text);lastStatus=text;}}
while(true) {
 try{
  if(await provider.online()) {
    await discover();logStatus('Escutando áudios autorizados do suporte.');
    for(const row of db.prepare('SELECT * FROM pending WHERE done=0 AND retry_at<=? ORDER BY stamp LIMIT 6').all(Date.now())) {
      try{await deliver(JSON.parse(row.entry));db.prepare('UPDATE pending SET done=1 WHERE id=?').run(row.id);}
      catch{db.prepare('UPDATE pending SET attempts=attempts+1,retry_at=? WHERE id=?').run(Date.now()+Math.min(21600000,60000*2**Math.min(row.attempts,9)),row.id);logStatus('Existe áudio aguardando nova tentativa.');}
    }
  }else{logStatus('Aguardando conexão da instância central-suporte-apito.');}
 }catch{logStatus('Consulta à origem indisponível. Nova tentativa agendada.');}
 await delay(20000);
}
