import { createHash } from 'node:crypto';
import { createInbound } from './inbound.mjs';

// Keep only hashed receipt keys. The CRM retains the messages, Evolution retains the source.
export function createSync({spool,api,accountId,instanceId,captureSince,transaction,online}) {
  const input=createInbound({transaction,accountId,captureSince,downloadMedia:api.downloadMedia});
  spool.exec('CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, at INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS sync (id INTEGER PRIMARY KEY, last INTEGER NOT NULL)');
  const seen=spool.prepare('SELECT 1 FROM receipts WHERE id=?');
  const done=spool.prepare('INSERT OR IGNORE INTO receipts(id,at) VALUES(?,?)');
  const watermark=spool.prepare('SELECT last FROM sync WHERE id=1');
  const commit=spool.prepare('INSERT OR REPLACE INTO sync(id,last) VALUES(1,?)');
  const retry=new Map();
  let nextAudit=0;
  return async function sync(){
    const start=Date.now();
    const audit=start>nextAudit;
    const until=audit?captureSince:Math.max(captureSince,(watermark.get()?.last||captureSince)-120000);
    const rows=[];
    let page=1;
    do {
      const {messages:part}=await api.request('/chat/findMessages/{instance}',{where:{},offset:50,page});
      if (!Array.isArray(part?.records)||Number(part.currentPage)!==page||!Number.isSafeInteger(Number(part.pages))) throw Error('Página inválida.');
      if (!part.records.length) break;
      let oldest=Infinity;
      for (const r of part.records) {
        if (r.instanceId!==instanceId) throw Error('Origem inválida.');
        const stamp=Number(r.messageTimestamp)*1000;
        if (!Number.isFinite(stamp)||stamp>start+300000||!r.key?.id) continue;
        oldest=Math.min(oldest,stamp);
        if (stamp<captureSince || stamp<until) continue;
        const hash=createHash('sha256').update(JSON.stringify([r.key.id,r.key.remoteJid,r.key.fromMe])).digest('hex');
        if (!seen.get(hash) && (retry.get(hash)?.after||0)<=start) rows.push({r,hash,stamp});
      }
      if (page>=Number(part.pages)||oldest<until) break;
      if (++page>120 || !online()) throw Error('Sincronização interrompida.');
    }while(true);
    if(!online())return;
    let total=0, failures=0;
    // Work in chronological order. Text ingestion does not depend on media downloads.
    rows.sort((a,b)=>a.stamp-b.stamp);
    async function write({r,hash,stamp}){
      if (!online()) return;
      try{
        const [result]=await input.processRecords([r],{historical:false});
        if(result?.inserted)total++;
        done.run(hash,stamp);
        retry.delete(hash);
      }catch{
        failures++;
        const tries=(retry.get(hash)?.tries||0)+1;
        retry.set(hash,{tries,after:start+Math.min(600000,5000*2**Math.min(tries,7))});
      }
    }
    const media=x=>/audio|document/i.test(x.r.messageType||'');
    async function drain(list){for(const row of list) await write(row);}
    await Promise.all([drain(rows.filter(x=>!media(x))),drain(rows.filter(media))]);
    if(online()) commit.run(start);
    if(audit)nextAudit=start+30*60_000;
    if(failures||retry.size)nextAudit=Math.min(nextAudit,start+60_000);
    if(total||failures)console.log(JSON.stringify({ingested:total,failures}));
  };
}
