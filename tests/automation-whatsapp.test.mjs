import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import {
  automationWhatsAppPhone, getAutomationWhatsApp, getAutomationWhatsAppStatus, queueAutomationWhatsApp,
} from '../automation-whatsapp.mjs';
import {claimWhatsAppText, finishWhatsAppText, recoverWhatsAppOutbox} from '../whatsapp-outbox.mjs';

test('normaliza telefone de contato sem adivinhar DDD ou unir números', () => {
  assert.equal(automationWhatsAppPhone('(11) 99876-5432'), '5511998765432');
  assert.equal(automationWhatsAppPhone('+55 (11) 3456-7890'), '551134567890');
  assert.equal(automationWhatsAppPhone('005511998765432'), '5511998765432');
  assert.equal(automationWhatsAppPhone('+1 415 555 0132'), '14155550132');
  for (const phone of ['99876-5432', '(11) 12345-6789', '11998765432 / 11912345678', '11998765432 ramal 4']) {
    assert.equal(automationWhatsAppPhone(phone), null);
  }
});

const database = process.env.AUTOMATION_WHATSAPP_TEST_DATABASE_URL;
test('a fila de WhatsApp respeita conta, pausa, telefone atualizado e deduplica a etapa', {
  skip: !database && 'Use um banco automation_whatsapp_* isolado com as migrações 013, 014, 016, 017 e 018.',
}, async () => {
  assert.match(new URL(database).pathname, /^\/automation_whatsapp_[a-z0-9_]+$/i);
  const pool = new pg.Pool({connectionString:database});
  const leadPhone = '(11) 99876-5432';
  const account = '551155550000@s.whatsapp.net';
  const alternative = '551155550001@s.whatsapp.net';
  const setup = pool.query.bind(pool);
  const web = await pool.connect();
  const sender = await pool.connect();
  const automation = await pool.connect();
  try {
    await setup(`
      TRUNCATE crm.whatsapp_outbox,crm.whatsapp_messages,crm.whatsapp_conversations,crm.automation_email_outbox,crm.automation_flow_runs,
        crm.automation_flow_claims,crm.automation_flows RESTART IDENTITY
    `);
    const {rows:[contact]} = await setup("INSERT INTO brain.contacts(name,email,phone) VALUES ('Teste WhatsApp','',$1) RETURNING id", [leadPhone]);
    const {rows:[deal]} = await setup("INSERT INTO crm.deals(name,contact,amount,stage,notes) VALUES ('Negócio de teste',$1,0,'Proposta','') RETURNING id", [contact.id]);
    const {rows:[flow]} = await setup(`
      INSERT INTO crm.automation_flows(name,status,trigger,steps,created_by)
      VALUES('Fluxo de teste','active','{}','[]','Teste') RETURNING id
    `);
    const newRun = async () => (await setup(`
      INSERT INTO crm.automation_flow_runs(flow_id,deal_id,trigger,steps,status)
      VALUES($1,$2,'{}','[]','waiting') RETURNING id
    `, [flow.id, deal.id])).rows[0];
    const {id:runId} = await newRun();
    const input = {runId,stepIndex:0,contactId:contact.id,phone:leadPhone,message:'Mensagem fictícia',actor:'Teste'};
    const connection = async accountId => setup(`
      UPDATE crm.whatsapp_connection SET state=$1,connected_account_id=$2,updated_at=now() WHERE id=1
    `, [accountId ? 'connected' : 'disconnected', accountId]);
    const state = async value => setup('UPDATE crm.automation_flows SET status=$2 WHERE id=$1',[flow.id,value]);
    const browser = web.query.bind(web);
    const bridge = sender.query.bind(sender);
    const worker = automation.query.bind(automation);
    await web.query('SET ROLE brain_crm');
    await sender.query('SET ROLE apito_whatsapp');
    await automation.query('SET ROLE crm_automation_worker');

    await connection(null);
    assert.deepEqual(await getAutomationWhatsApp(browser), {connected:false});
    assert.equal((await queueAutomationWhatsApp(automation,input)).status,'disconnected');
    assert.equal(await getAutomationWhatsAppStatus(worker,input),null);
    await connection(account);
    assert.deepEqual(await getAutomationWhatsApp(browser), {connected:true});
    assert.deepEqual(await queueAutomationWhatsApp(automation,input), {status:'queued'});
    assert.deepEqual(await queueAutomationWhatsApp(automation,{...input,phone:null}), {status:'queued'});
    await setup("UPDATE crm.whatsapp_outbox SET created_at=now()-interval '1 day' WHERE automation_run_id=$1",[runId]);

    await state('paused');
    const {rows:[manual]} = await setup(`
      INSERT INTO crm.whatsapp_outbox(request_id,conversation_id,text,author)
      SELECT gen_random_uuid(),id,'Mensagem manual fictícia','Teste'
      FROM crm.whatsapp_conversations WHERE account_id=$1 RETURNING id
    `,[account]);
    await recoverWhatsAppOutbox(bridge);
    assert.equal((await claimWhatsAppText(bridge,account)).id,manual.id);
    await finishWhatsAppText(bridge,manual.id,'failed');
    assert.equal(await claimWhatsAppText(bridge,account),null);
    assert.equal((await getAutomationWhatsAppStatus(worker,input)).status,'queued');

    await connection(alternative);
    await state('active');
    assert.equal((await getAutomationWhatsAppStatus(worker,input)).status,'disconnected');
    assert.equal(await claimWhatsAppText(bridge,alternative),null);
    await connection(account);
    const locker = await pool.connect();
    try {
      await locker.query('BEGIN');
      await locker.query("SELECT id FROM crm.automation_flows WHERE id=$1 FOR NO KEY UPDATE",[flow.id]);
      assert.equal(await claimWhatsAppText(bridge,account),null);
    } finally {
      await locker.query('ROLLBACK');
      locker.release();
    }
    const job = await claimWhatsAppText(bridge,account);
    assert.equal(job.chatId,'5511998765432@s.whatsapp.net');
    assert.equal(job.text,'Mensagem fictícia');
    assert.equal(await claimWhatsAppText(bridge,account),null);
    await finishWhatsAppText(bridge,job.id,'accepted','receipt-test-only');
    assert.equal((await queueAutomationWhatsApp(automation,{...input,message:''})).status,'accepted');

    const stale = {...input,runId:(await newRun()).id};
    assert.equal((await queueAutomationWhatsApp(automation,stale)).status,'queued');
    await setup("UPDATE brain.contacts SET phone='(11) 91234-5678' WHERE id=$1",[contact.id]);
    assert.equal(await claimWhatsAppText(bridge,account),null);
    assert.equal((await getAutomationWhatsAppStatus(worker,stale)).status,'failed');
  } finally {
    web.release();
    sender.release();
    automation.release();
    await pool.end();
  }
});
