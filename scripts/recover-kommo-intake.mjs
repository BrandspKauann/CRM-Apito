import {transaction,closeDatabase} from '../db.mjs';
import {backfillKommoInbox,syncKommoInbox} from '../kommo-intake.mjs';

// No network calls to Kommo, no WhatsApp dispatch. Use --apply to commit.
const preview=Symbol('rollback');
try {
  await transaction(async client=>{
    const {rows:accounts}=await client.query(`
      SELECT account_id FROM kommo_import.sync_state s JOIN crm.integration_configs i
        ON i.provider='kommo' AND rtrim(i.base_url,'/')=rtrim(s.cursor->>'origin','/')
      WHERE s.stream='@source'`);
    if (accounts.length!==1) throw Error('Selecione uma única conta ativa da Kommo.');
    const account=accounts[0].account_id;
    const {rows}=await client.query(`
      SELECT r.payload FROM crm.commercial_inbox i JOIN kommo_import.records r
        ON i.source_ref=concat(r.account_id,':',r.source_id)
      WHERE r.kind='unsorted' AND r.account_id=$1 AND i.source='kommo'`,[account]);
    const run=async()=>({
      unsorted:await syncKommoInbox(client,account,rows.map(r=>r.payload)),
      direct:await backfillKommoInbox(client,account,{days:30})
    });
    const first=await run();
    const repeat=await run();
    if (Object.values(repeat).some(r=>r.updated || r.added)) throw Error('A repetição da sincronização alterou o resultado.');
    console.log({first,repeat});
    if (!process.argv.includes('--apply')) throw preview;
  });
  console.log('Sincronização confirmada.');
} catch(e) {
  if (e!==preview) {console.error('Falha na recuperação',e.code || e.name);process.exitCode=1;}
  else console.log('Prévia concluída. Nenhum registro mantido.');
} finally {await closeDatabase();}
