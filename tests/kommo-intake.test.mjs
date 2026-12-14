import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {kommoLead,enrichKommo,enrichKommoBatch,syncKommoInbox,backfillKommoInbox} from '../kommo-intake.mjs';
import {runKommoIncremental} from '../kommo-incremental.mjs';

const modulePath=process.env.CRM_TEST_PGLITE_MODULE;
const postgres={skip:!modulePath && 'Defina CRM_TEST_PGLITE_MODULE para usar PostgreSQL isolado.'};
const account=42, now=Math.floor(Date.now()/1000)-600;
const phone='+55 11 95234-1223';
const lead={account_id:account,uid:'in-123',created_at:now,category:'chats',
  metadata:{service:'com.amocrm.amocrmwa',client:{name:'Contato no chat'},from:'9999999912',to:'5511999990101'},
  _embedded:{contacts:[{id:3}],leads:[{id:5}]}};
const field=(field_code,...values)=>({field_code,values:values.map(value=>({value}))});
const contact={id:3,account_id:account,name:'Cliente teste',
  custom_fields_values:[field('PHONE','000',phone),field('EMAIL','invalido','cliente@example.org')]};
const linkedLead={account_id:account,id:5,name:'Atividade',created_at:now,_embedded:{contacts:[{id:3}]},
  custom_fields_values:[field('UTM_SOURCE','search'),field('UTM_MEDIUM','google-ads'),field('UTM_CAMPAIGN','teste'),field('GCLID','a-123')]};

test('distingue WhatsApp do canal de aquisição e ignora números de roteamento',()=>{
  const row=kommoLead(lead,{contact,linkedLead});
  assert.equal(row.source_ref,'42:in-123');
  assert.equal(row.title,'Atividade');
  assert.equal(row.phone,phone);
  assert.equal(row.email,'cliente@example.org');
  assert.equal(row.attribution.channel,'whatsapp');
  assert.equal(row.attribution.source,'Google Ads');
  assert.equal(row.attribution.campaign,'teste');
  assert.equal(row.attribution.gclid,'a-123');
  assert.equal(row.attribution.paid,true);
  assert.equal(kommoLead(lead).phone,'');
  assert.equal(kommoLead(lead,{contact:{...contact,account_id:81}}).phone,'');
  assert.equal(kommoLead(lead,{contact:{...contact,id:4}}).phone,'');
});

test('chat genérico e fbclid não são prova de WhatsApp nem de tráfego pago',()=>{
  const row=kommoLead({...lead,metadata:{origin:{ref:'https://example.org/?fbclid=abc&UTM_SOURCE=facebook'}}},{contact});
  assert.equal(row.attribution.channel,'chat');
  assert.equal(row.attribution.paid,undefined);
  assert.equal(row.attribution.utm_source,'facebook');
  assert.deepEqual(row.attribution.click_signals,['fbclid']);
  assert.equal(kommoLead({...lead,metadata:{service:'instagram_business'}}).attribution.channel,'instagram');
});

test('recupera remetente de e-mail, campos de telefone do lead e origem Meta Ads',()=>{
  const mail=kommoLead({...lead,category:'mail',metadata:{from:{name:'Pessoa',email:'pessoa@example.org'}}});
  assert.equal(mail.email,'pessoa@example.org');
  assert.equal(mail.attribution.channel,'email');
  const row=kommoLead({...lead,_embedded:[lead._embedded]},{linkedLead:{...linkedLead,custom_fields_values:[
    {field_name:'Telefone - N8N',values:[{value:phone}]},field('UTM_SOURCE','meta'),field('UTM_MEDIUM','paid_social')
  ]}});
  assert.equal(row.phone,phone);
  assert.equal(row.attribution.source,'Meta Ads');
});

async function fixture(t) {
  const {PGlite}=await import(pathToFileURL(modulePath));
  const db=await PGlite.create();
  t.after(()=>db.close());
  for (const name of ['001_kommo_import.sql','030_kommo_incremental.sql']) {
    await db.exec(await readFile(new URL('../migrations/'+name,import.meta.url),'utf8'));
  }
  await db.exec(`
    CREATE SCHEMA brain; CREATE SCHEMA crm; CREATE SCHEMA crm_enrichment;
    CREATE TABLE brain.contacts(id int PRIMARY KEY,name text,email text,phone text);
    CREATE TABLE crm_enrichment.crm_contact_sources(source text,source_id text,contact_id int);
    CREATE TABLE brain.contact_identities(kind text,key text,contact_id int);
    CREATE FUNCTION brain.phone_key(text) RETURNS text LANGUAGE sql AS $$
      SELECT nullif(regexp_replace($1,'[^0-9]','','g'),'') $$;
    CREATE TABLE crm.whatsapp_conversations(id integer,phone text);
    CREATE TABLE crm.whatsapp_outbox(conversation_id integer,status text,author text,created_at timestamptz);
    CREATE TABLE crm.commercial_inbox(id serial PRIMARY KEY,title text,source text,source_ref text,
      contact_name text DEFAULT '',phone text DEFAULT '',email text DEFAULT '',notes text DEFAULT '',
      attribution jsonb DEFAULT '{}',created_at timestamptz DEFAULT now(),created_by text,status text DEFAULT 'new',
      converted_deal_id int,UNIQUE(source,source_ref));
    INSERT INTO kommo_import.sync_state(account_id,stream,cursor,status)
      VALUES(42,'@source','{"origin":"https://fixture.kommo.com"}','complete');
  `);
  const insert=async(kind,data)=>db.query('INSERT INTO kommo_import.records(account_id,kind,source_id,payload) VALUES($1,$2,$3,$4)',
    [account,kind,String(data.id),data]);
  await insert('leads',linkedLead);
  await insert('contacts',contact);
  const inbox=async()=>(await db.query('SELECT * FROM crm.commercial_inbox ORDER BY id')).rows;
  const sync=rows=>db.transaction(client=>syncKommoInbox(client,account,rows));
  const refresh=()=>db.transaction(client=>backfillKommoInbox(client,account));
  return {db,inbox,sync,insert,refresh};
}
function event(entity_id=5,id='e',origin='waba',at=now) {
  return {id,type:'incoming_chat_message',entity_type:'lead',entity_id,created_at:at,value_after:[{message:{origin}}]};
}

test('resolve IDs da mesma conta, preserva a ficha antiga e só enriquece campos ausentes uma vez',postgres,async t=>{
  const {db,inbox,sync}=await fixture(t);
  assert.equal((await enrichKommo(db,account,lead)).contact_name,'Cliente teste');
  const batch=await enrichKommoBatch(db,account,[lead,{...lead,uid:'a'},lead]);
  assert.deepEqual(batch.map(row=>row.source_ref),['42:in-123','42:a','42:in-123']);
  await db.exec(`INSERT INTO crm.commercial_inbox(title,source,source_ref,status,converted_deal_id,email,created_at)
    VALUES('Título manual','kommo','42:in-123','converted',999,'manual@example.org','2025-01-01T00:00:00Z')`);
  assert.deepEqual(await sync([lead]),{scanned:1,added:0,updated:1});
  assert.deepEqual(await sync([lead]),{scanned:1,added:0,updated:0});
  const [item]=await inbox();
  assert.equal(item.title,'Título manual');
  assert.equal(item.email,'manual@example.org');
  assert.equal(item.phone,phone);
  assert.equal(item.attribution.received_at,new Date(now*1000).toISOString());
  assert.equal(item.created_at.toISOString(),'2025-01-01T00:00:00.000Z');
  assert.equal(item.converted_deal_id,999);
  assert.equal(item.status,'converted');
  await assert.rejects(sync([{...lead,account_id:63}]),/outra conta/);
});

test('backfill usa criação real, ignora respostas tardias e mantém o mesmo registro ao chegar o unsorted',postgres,async t=>{
  const {inbox,insert,sync,refresh}=await fixture(t);
  await insert('events',event());
  await insert('events',event(5,'e2'));
  await insert('leads',{...linkedLead,id:7,created_at:now-5*86400});
  await insert('events',event(7,'e3'));
  await insert('leads',{...linkedLead,id:8});
  await insert('events',event(8,'e4','instagram_business'));
  await insert('leads',{...linkedLead,id:9});
  await insert('events',{...event(9,'e5'),type:'outgoing_chat_message'});
  assert.deepEqual(await refresh(),{scanned:1,added:1,updated:0});
  assert.deepEqual(await refresh(),{scanned:1,added:0,updated:0});
  assert.equal((await sync([lead])).added,0);
  const rows=await inbox();
  assert.equal(rows.length,1);
  assert.equal(rows[0].created_at.toISOString(),new Date(now*1000).toISOString());
  assert.equal(rows[0].attribution.channel,'whatsapp');
  assert.equal(rows[0].attribution.kommo_ref,'42:in-123');
});

test('apenas um evento WhatsApp inequivocamente associado pode receber dados sem perder sua origem',postgres,async t=>{
  const {db,inbox,sync}=await fixture(t);
  await db.exec(`INSERT INTO crm.commercial_inbox(title,source,source_ref,phone,attribution)
    VALUES ('WhatsApp','whatsapp','11','5511952341223','{"source":"Instagram","channel":"whatsapp"}')`);
  assert.deepEqual(await sync([lead]),{scanned:1,added:0,updated:1});
  assert.deepEqual(await sync([lead]),{scanned:1,added:0,updated:0});
  const [row]=await inbox();
  assert.equal(row.attribution.source,'Instagram');
  assert.equal(row.attribution.utm_source,undefined);
  assert.equal(row.email,'cliente@example.org');
  assert.equal(row.source_ref,'11');
  await db.exec(`TRUNCATE crm.commercial_inbox;
    INSERT INTO crm.commercial_inbox(title,source,source_ref,phone) VALUES ('WhatsApp','whatsapp','12','5511952341223');
    INSERT INTO brain.contact_identities VALUES ('phone','5511952341223',1), ('phone','5511952341223',2)`);
  assert.equal((await sync([lead])).added,1);
  assert.equal((await inbox())[0].email,'');
});

test('incremental captura o lote atual, mantém vínculos e dados prévios, respeita Retry-After e não duplica',postgres,async t=>{
  const {db,inbox}=await fixture(t);
  const old={...lead,uid:'antigo',created_at:now-90*86400,_embedded:{contacts:[{id:3}],leads:[{id:808}]}};
  const direct={...linkedLead,id:9,updated_at:now};
  const run=(readKommo,seconds=0)=>runKommoIncremental({
    query:db.query.bind(db),transaction:db.transaction.bind(db),origin:'https://fixture.kommo.com',readKommo,
    now:()=>(now+240+seconds)*1000,withInbox:true
  });
  const requests=[];
  const reader=async path=>{
    requests.push(path);
    const stream=path.split('?')[0].split('/').at(-1);
    const rows={
      unsorted:[lead,old],leads:[{id:5,updated_at:now,name:'Atividade revisada'},direct],events:[event(9)]
    }[stream];
    return rows ? {status:200,payload:{_page:1,_embedded:{[stream]:rows}}} : {status:204,payload:null};
  };
  const initial=await run(reader);
  assert.equal(initial.status,'idle');
  assert.equal(initial.inbox.intake.added,1);
  assert.equal(initial.inbox.direct.added,1);
  assert.ok(requests.some(path=>path.startsWith('/api/v4/leads/unsorted?')));
  const saved=await inbox();
  assert.equal(saved.length,2);
  assert.equal(saved.find(row=>row.source_ref==='42:in-123').attribution.utm_campaign,'teste');
  assert.equal(saved.find(row=>row.source_ref==='42:lead:9').phone,phone);
  const links=await db.query("SELECT * FROM kommo_import.edges WHERE to_kind='contacts' OR from_kind='events'");
  assert.equal(links.rows.length,3);
  assert.equal((await run(reader,1)).inbox.intake.added,0);
  assert.equal((await inbox()).length,2);
  const limited=await run(async path=>{
    if (path.includes('/leads/unsorted?')) throw Object.assign(Error('limite'),{status:429,retryAfterMs:90000});
    return reader(path);
  },2);
  assert.equal(limited.status,'backoff');
  assert.equal(limited.inbox.code,'source_rate_limited');
  assert.equal((await run(async()=>assert.fail('não acessar durante a pausa'),3)).processed,0);
});
