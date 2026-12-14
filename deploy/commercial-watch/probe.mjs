// Loaded by the VPS supervisor through docker exec. Never opens a WhatsApp socket.
import {DatabaseSync} from 'node:sqlite';
import {Client} from 'pg';
import {createInterface} from 'node:readline';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const sender=process.argv[1];
if(!/^55\d{11}$/.test(sender)) throw Error('account');
const supported=[
  ['worker.mjs','c9dcf7689576acebfc62236ef827893b0bab971433025ba651048a5dc0567b6d'],
  ['auth.mjs','069e8ab1f6b56fc4560a524a4aedab0a7ec8f4713c78619c53044377cd798b6f']
].every(([file,hash])=>createHash('sha256').update(readFileSync(file,'utf8').replaceAll('\r\n','\n')).digest('hex')===hash);
const pg=new Client({connectionString:process.env.DATABASE_URL,application_name:'apito-commercial-watch',
  connectionTimeoutMillis:5000,query_timeout:6000,statement_timeout:5000});
pg.on('error',()=>process.exit(1));
process.stdin.on('end',()=>process.exit(0));
const statusSql=`SELECT state,connected_account_id=$1 AS correct,
  updated_at BETWEEN now()-interval '45 seconds' AND now()+interval '2 seconds' AS fresh,
  coalesce(pair_requested_at>now()-interval '130 seconds',false) OR
  coalesce(qr_expires_at>now(),false) AS pairing
  FROM crm.whatsapp_connection WHERE id=1`;
const status=async()=> (await pg.query(statusSql,[sender])).rows[0];
const offline=s=>s.fresh && !s.pairing && s.state==='disconnected';
const identity=`EXISTS(SELECT 1 FROM state WHERE key='credentials'
  AND json_extract(value,'$.me.id') LIKE ?
  AND length(json_extract(value,'$.account.details'))>0)`;
function disabledAt(){
  const db=new DatabaseSync('/state/whatsapp.sqlite',{readOnly:true,timeout:500});
  try{
    const flag=db.prepare("SELECT value FROM state WHERE key='disabledAt' AND "+identity)
      .get(sender+':%@s.whatsapp.net');
    return flag ? Number(flag.value) : null;
  }finally{db.close()}
}
async function retry(stamp){
  if(!supported || !Number.isSafeInteger(stamp) || stamp<=0 || !offline(await status())) return false;
  const db=new DatabaseSync('/state/whatsapp.sqlite',{timeout:500});
  try{
    // The existing worker reads this pause flag from SQLite every two seconds.
    // Never clear credentials, change the pairing timestamp or issue a second login.
    return db.prepare("UPDATE state SET value='0' WHERE key='disabledAt' AND value=? AND "+identity)
      .run(String(stamp),sender+':%@s.whatsapp.net').changes===1;
  }finally{db.close()}
}
const seen=new Map();
async function inspect(){
  const {rows}=await pg.query(`SELECT o.id,o.status FROM crm.whatsapp_outbox o
    JOIN crm.whatsapp_conversations w ON w.id=o.conversation_id
    WHERE w.account_id=$1 AND o.updated_at>=now()-interval '2 minutes'
      AND o.status IN ('accepted','failed','unknown') ORDER BY o.updated_at`,[sender]);
  const outcomes={accepted:0,failed:0,unknown:0};
  for(const row of rows){
    if(seen.get(row.id)!==row.status) outcomes[row.status]++;
    seen.set(row.id,row.status);
  }
  const recent=new Set(rows.map(r=>r.id));
  for(const id of seen.keys()) if(!recent.has(id)) seen.delete(id);
  const s=await status();
  const state=!s.fresh?'stale':s.pairing?'pairing':s.state==='connected'&&!s.correct?'different':s.state;
  return {state,outcomes,supported,stamp:supported&&offline(s)?disabledAt():null};
}
async function inbound(){
  const {rows:[row]}=await pg.query(`SELECT total,texts,audio,last_age_seconds
    FROM crm.whatsapp_inbound_health WHERE account_id=$1`,[sender]);
  const db=new DatabaseSync('/state/whatsapp.sqlite',{readOnly:true,timeout:500});
  try{return {...row,pending:Number(db.prepare('SELECT count(*) AS count FROM pending').get().count)}}
  finally{db.close()}
}
await pg.connect();
const input=createInterface({input:process.stdin,terminal:false});
let inboundNext=0;
for await(const cmd of input){
  if(cmd==='check') {
    const result=await inspect();
    if(Date.now()>=inboundNext){
      inboundNext=Date.now()+30000;
      try { result.inbound=await inbound(); }
      catch { result.inbound={unavailable:true}; }
    }
    console.log(JSON.stringify(result));
  }
  else if(/^resume \d{13}$/.test(cmd)) console.log(JSON.stringify({resumed:await retry(Number(cmd.slice(7)))}));
  else process.exit(2);
}
