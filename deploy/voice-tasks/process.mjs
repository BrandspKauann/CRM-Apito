import pg from 'pg';
import {processVoiceRequest} from '../../voice-tasks.mjs';
const options={legacyAccounts:JSON.parse(process.env.VOICE_LEGACY_USERS_JSON||'[]'),accountAliases:JSON.parse(process.env.VOICE_ACCOUNT_ALIASES_JSON||'{}')};
const db=new pg.Client({connectionString:process.env.DATABASE_URL,application_name:'apito_voice_tasks'});
try {
 await db.connect();
 for(let i=0;i<80;i++){
  await db.query('BEGIN');
  try{
   const result=await processVoiceRequest(db.query.bind(db),options);
   await db.query('COMMIT');
   if(!result)break;
   console.log('Solicitação de voz processada',result.id,result.state);
  }catch(error){await db.query('ROLLBACK');throw error;}
 }
}catch(error){console.error('Falha ao processar solicitações de voz.',error.code||error.name);process.exitCode=1;}
finally {await db.end();}
