import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as wait} from 'node:timers/promises';
import {Pool} from 'pg';
import {recoverWhatsAppOutbox} from '../../whatsapp-outbox.mjs';
import {createClient} from './client.mjs';
import {createOutbound} from './outbound.mjs';
import {createSync} from './sync.mjs';

process.umask(0o077);
const secret=name=>readFileSync('/run/secrets/'+name+'.key','utf8').trim();
const accountId=secret('account'),instanceId=secret('id'),captureSince=Number(secret('since'));
const api=createClient({token:secret('evolution'),instanceId,accountId});
const pool=new Pool({password:secret('pg'),max:6,connectionTimeoutMillis:5000,
  application_name:'apito-evolution-commercial',statement_timeout:10000,query_timeout:12000});
const query=pool.query.bind(pool);
async function transaction(fn){
  const client=await pool.connect();
  try{await client.query('BEGIN');const r=await fn(client);await client.query('COMMIT');return r;}
  catch(e){await client.query('ROLLBACK').catch(()=>{}); throw e;}
  finally{client.release();}
}
let stop=false,ready=false,healthy=0,lastCheck=0,lastWrite=0,lastQrCall=0,lastRecover=0;
let prev='',qr=null,deadline=0,everOpen=false;
const online=()=>!stop&&ready&&Date.now()-lastCheck<20000;
const spool=new DatabaseSync('/app/spool/receipts.sqlite');
const sync=createSync({spool,api,accountId,instanceId,captureSince,transaction,online});
async function selected(){
  const {rows:[row]}=await query("SELECT transport,commercial_suffix,evolution_requested_at FROM crm.whatsapp_connection WHERE id=1");
  if(row?.transport!=='evolution'||row.commercial_suffix!==accountId.slice(-4)) throw Error('Transporte inativo.');
  return row;
}
async function connected(){
  if(!online())return false;
  await selected();
  const current=await api.inspect();
  return current.ready && online();
}
const out=createOutbound({query,accountId,request:api.request,connected});
async function publish(state,wrong=false){
  const now=Date.now();
  const signature=[state,wrong,deadline].join('/');
  if(signature===prev&&now-lastWrite<12000)return;
  const active=state==='connected';
  const result=await query(`UPDATE crm.whatsapp_connection SET state=$1,connected_phone=$2,
     connected_account_id=$3,qr_png=$4,qr_expires_at=$5,evolution_wrong=$6,updated_at=clock_timestamp()
     WHERE id=1 AND transport='evolution' AND commercial_suffix=$7`,
    [state,active?accountId:'',active?accountId:null,state==='pairing'?qr:null,
      state==='pairing'&&qr?new Date(deadline):null,wrong,accountId.slice(-4)]);
  if(result.rowCount!==1)throw Error('Transporte não selecionado.');
  if (signature!==prev) console.info(JSON.stringify({state,wrongAccount:wrong,qrAvailable:Boolean(qr&&state==='pairing')}));
  lastWrite=now;prev=signature;
}
async function supervise(){
  let nextCheck=0;
  while(!stop){
    try{
      const selectedRow=await selected();
      const now=Date.now();
      const until=Number(selectedRow.evolution_requested_at)+120000;
      const pairing=Number.isFinite(until)&&now<until&&!ready;
      if(now>=nextCheck||pairing){
        const current=await api.inspect();
        lastCheck=Date.now();
        nextCheck=lastCheck+(current.ready?6000:10000);
        ready=current.ready;
        if(current.ready || current.mismatch || !pairing){
          qr=null;deadline=0;
          if(current.ready) everOpen=true;
          await publish(ready?'connected':'disconnected',current.mismatch);
          if(everOpen && !current.mismatch && current.verified && current.live==='close' &&
             ![401,403,411,440].includes(current.reason) && now-lastRecover>60000){
            lastRecover=now;
            await api.request('/instance/connect/{instance}');
          }
        }else{
          if(now>=deadline)qr=null;
          if(current.live!=='open' && now-lastQrCall>=4500){
            lastQrCall=now;
            const code=await api.qr();
            if(code && code!==qr){qr=code;deadline=Math.min(until,Date.now()+18000);}
          }
          await publish('pairing');
        }
      }
      healthy=Date.now();
    }catch(e){
      ready=false;nextCheck=0;qr=null;deadline=0;
      await publish('disconnected').catch(()=>{});
      console.warn('Verificação comercial indisponível',e.status||e.code||'');
      await wait(3500);
    }
    await wait(1800);
  }
}
async function loop(name,ms,fn){
  while(!stop){
    try{if(online())await fn();}
    catch(e){console.warn(name,'será verificado novamente',e.status||e.code||'');await wait(3000);}
    await wait(ms);
  }
}
function quit(){stop=true;ready=false;}
process.on('SIGTERM',quit);process.on('SIGINT',quit);
pool.on('error',()=>console.error('Falha de conexão ociosa.'));
async function start(){
  const owner=await pool.connect();
  owner.on('error',()=>process.exit(1));
  if(!(await owner.query("SELECT pg_try_advisory_lock(24277518,2) AS acquired")).rows[0].acquired)throw Error('Outro serviço ativo.');
  await selected();
  await recoverWhatsAppOutbox(query);
  const server=createServer((req,res)=>res.writeHead(Date.now()-healthy<40000?200:503).end());
  server.listen(9091,'127.0.0.1');
  await Promise.all([supervise(),loop('Entrada',3500,sync),loop('Foto',10000,out.photoNext),
    loop('Saída',1600,async()=>{
      const {rows:[row]}=await query(`SELECT EXISTS(SELECT FROM crm.whatsapp_outbox o
        JOIN crm.whatsapp_conversations c ON c.id=o.conversation_id
        WHERE c.account_id=$1 AND o.status IN ('queued','sending')) AS tasks`,[accountId]);
      if(row.tasks){
        const result=await out.sendNext();
        if(result) console.info('Saída comercial',result.status,result.httpStatus||'');
      }
    })]);
  await publish('disconnected').catch(()=>{});
  server.close();spool.close();owner.release();await pool.end();
}
start().catch(e=>{console.error('Inicialização comercial interrompida',e.code||e.status||'');process.exit(1);});
