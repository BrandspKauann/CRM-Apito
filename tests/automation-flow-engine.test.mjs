import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import {
  changeAutomationFlow, listAutomationFlows, runAutomationWork, saveAutomationFlow, simulateAutomationFlow,
} from '../automation-flow-engine.mjs';

const connectionString = process.env.AUTOMATION_TEST_DATABASE_URL;

test('automation flows persist waits, detect active conflicts and resume without repeating tasks', {
  skip: !connectionString && 'Set AUTOMATION_TEST_DATABASE_URL to a disposable automation_* database with CRM migrations.',
}, async () => {
  const testDatabase = new URL(connectionString).pathname;
  assert.match(testDatabase, /^\/automation_[a-z0-9_]+$/i);
  const pool = new pg.Pool({connectionString});
  const query = (sql, args) => pool.query(sql, args);
  const transaction = async operation => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const response = await operation(client);
      await client.query('COMMIT');
      return response;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  };
  const db = {query, transaction};
  const flowIds = [];
  const dealIds = [];
  let company, contact, listOid, retryConstraint;
  const change = (id, action, options) => changeAutomationFlow(db, id, action, options);
  const save = async (definition, action = 'draft') => {
    const flow = await saveAutomationFlow(db, definition, {action, actor: 'Verificação local'});
    flowIds.push(flow.id);
    return flow;
  };
  const deal = async (stage, person = null) => {
    const {rows: [result]} = await query(`INSERT INTO crm.deals(name,contact,company,amount,stage,notes)
      VALUES ('Oportunidade de verificação',$1,$2,0,$3,'') RETURNING id`, [person,company,stage]);
    dealIds.push(result.id);
    return result.id;
  };
  const task = {id:'task',type:'task',config:{title:'Revisar proposta',dueDays:2},next:'update'};
  const trigger = {event:'stage',stage:'Proposta'};
  try {
    const {rows: [employer]} = await query("INSERT INTO brain.companies(name,city) VALUES ('Verificação local','São Paulo') RETURNING id");
    company = employer.id;
    const {rows: [person]} = await query(`INSERT INTO brain.contacts(name,company,email,phone)
      VALUES ('Verificação local',$1,'contato@example.test','') RETURNING id`, [company]);
    contact = person.id;
    const definition = {name:'Acompanhar proposta',trigger,steps:[
      {id:'wait',type:'wait',config:{amount:2,unit:'days'}},
      {id:'condition',type:'condition',config:{stage:'Proposta'},yes:'task',no:'end'},
      task,
      {id:'update',type:'update',config:{stage:'Ganho'},next:null},
      {id:'end',type:'end',config:{}},
    ]};
    const primary = await save(definition);
    const other = await save({name:'Revisão duplicada',trigger,steps:[{...task,next:null}]});
    const won = await save({name:'Ganho manual',trigger:{event:'stage',stage:'Ganho'},steps:[{...task,next:null}]}, 'activate');
    assert.equal((await change(primary.id, 'activate')).status, 'active');
    await assert.rejects(change(other.id,'activate'), error => error.status === 409 && error.conflict.id === primary.id);
    const startAt = new Date(Date.now()+86400000).toISOString();
    assert.equal((await change(other.id,'schedule',{startAt})).status,'scheduled');

    const opportunity = await deal('Prospecção',contact);
    await query("UPDATE crm.deals SET stage='Proposta' WHERE id=$1",[opportunity]);
    const simulation = await simulateAutomationFlow(db, definition, {dealId:opportunity});
    assert.equal(simulation.matched,true);
    assert.deepEqual(simulation.steps.map(step => step.id),['wait','condition','task','update']);
    assert.equal(simulation.steps[1].outcome,'yes');
    assert.equal((await runAutomationWork(db)).steps,1);
    let {rows:[pending]} = await query("SELECT status,due_at FROM crm.automation_flow_runs WHERE flow_id=$1",[primary.id]);
    assert.equal(pending.status,'waiting');
    assert.ok(+pending.due_at > Date.now()+86400000);
    await query("UPDATE crm.automation_flows SET next_check_at=NOW() WHERE id=$1",[other.id]);
    assert.equal((await runAutomationWork(db)).activated,1);
    const blocked = (await listAutomationFlows(db)).find(flow => flow.id === other.id);
    assert.equal(blocked.status,'scheduled');
    assert.match(blocked.lastError,/Acompanhar proposta/);

    await assert.rejects(change(primary.id,'delete'), error => error.status === 409);
    await change(primary.id,'pause');
    await query("UPDATE crm.automation_flow_runs SET due_at=NOW() WHERE flow_id=$1",[primary.id]);
    assert.equal((await runAutomationWork(db)).steps,0);
    await change(primary.id,'resume');
    await Promise.all([runAutomationWork(db),runAutomationWork(db)]);
    assert.equal((await runAutomationWork(db)).steps,0);
    ({rows:[pending]} = await query("SELECT status FROM crm.automation_flow_runs WHERE flow_id=$1",[primary.id]));
    assert.equal(pending.status,'done');
    const {rows:[updated]} = await query(`SELECT
      (SELECT count(*)::integer FROM crm.commercial_tasks WHERE deal_id=$1) AS tasks,
      (SELECT stage FROM crm.deals WHERE id=$1) AS stage,
      (SELECT count(*)::integer FROM crm.deal_stage_history WHERE deal_id=$1 AND stage='Ganho') AS history,
      (SELECT count(*)::integer FROM crm.automation_flow_runs WHERE flow_id=$2) AS recursive`,[opportunity,won.id]);
    assert.deepEqual(updated,{tasks:1,stage:'Ganho',history:1,recursive:0});

    await change(primary.id,'pause');
    await change(primary.id,'delete');
    const existing = await deal('Proposta');
    await query("UPDATE crm.automation_flows SET next_check_at=NOW() WHERE id=$1",[other.id]);
    assert.equal((await runAutomationWork(db)).activated,1);
    const {rows:[batch]} = await query("SELECT status FROM crm.automation_flow_runs WHERE flow_id=$1 AND deal_id=$2",[other.id,existing]);
    assert.equal(batch.status,'done');

    const {rows:[object]} = await query("SELECT lo_from_bytea(0,$1::bytea)::integer AS id",[Buffer.from(JSON.stringify({
      name:'Verificação da lista',criteria:{kind:'',origin:'',profile:'email',from:'',to:''},
    }))]);
    listOid = object.id;
    await query(`COMMENT ON LARGE OBJECT ${listOid} IS 'crm-apito/contact-segment/v1'`);
    const segment = await save({name:'Contato com e-mail',trigger:{event:'segment',segmentId:'lo-'+listOid},
      steps:[{...task,next:null}]},'activate');
    await query('SELECT lo_unlink($1::oid)',[listOid]);
    listOid = null;
    const matching = await deal('Prospecção',contact);
    const skipped = await deal('Prospecção');
    await runAutomationWork(db);
    const {rows:segmentRuns} = await query(`SELECT deal_id,status FROM crm.automation_flow_runs
      WHERE flow_id=$1 AND deal_id=ANY($2::integer[]) ORDER BY deal_id`,[segment.id,[matching,skipped]]);
    assert.deepEqual(segmentRuns,[{deal_id:matching,status:'done'},{deal_id:skipped,status:'skipped'}]);

    await query(`ALTER TABLE crm.commercial_tasks ADD CONSTRAINT automation_test_retry
      CHECK (title <> 'Validar nova tentativa') NOT VALID`);
    retryConstraint = true;
    const retry = await save({name:'Nova tentativa',trigger:{event:'stage',stage:'Em contato'},
      steps:[{...task,config:{title:'Validar nova tentativa'},next:null}]},'activate');
    const retried = await deal('Em contato');
    await runAutomationWork(db);
    const {rows:[failure]} = await query(`SELECT f.status,r.status AS run_status,r.attempts,r.error
      FROM crm.automation_flow_runs r JOIN crm.automation_flows f ON f.id=r.flow_id
      WHERE f.id=$1 AND r.deal_id=$2`,[retry.id,retried]);
    assert.equal(failure.status,'active');
    assert.equal(failure.run_status,'retry');
    assert.equal(failure.attempts,1);
    assert.match(failure.error,/23514/);
    await query('ALTER TABLE crm.commercial_tasks DROP CONSTRAINT automation_test_retry');
    retryConstraint = false;
    await query('UPDATE crm.automation_flow_runs SET due_at=NOW() WHERE flow_id=$1',[retry.id]);
    await runAutomationWork(db);
    const {rows:[success]} = await query(`SELECT r.status,(SELECT count(*)::integer FROM crm.commercial_tasks
      WHERE deal_id=$2 AND title='Validar nova tentativa') AS tasks FROM crm.automation_flow_runs r
      WHERE r.flow_id=$1 AND r.deal_id=$2`,[retry.id,retried]);
    assert.deepEqual(success,{status:'done',tasks:1});
  } finally {
    try {
      if (retryConstraint) await query('ALTER TABLE crm.commercial_tasks DROP CONSTRAINT automation_test_retry');
      if (listOid) await query('SELECT lo_unlink($1::oid)',[listOid]);
      await query('DELETE FROM crm.automation_flows WHERE id=ANY($1::integer[])',[flowIds]);
      await query('DELETE FROM crm.commercial_tasks WHERE deal_id=ANY($1::integer[])',[dealIds]);
      await query('DELETE FROM crm.deals WHERE id=ANY($1::integer[])',[dealIds]);
      if (contact) await query('DELETE FROM brain.contacts WHERE id=$1',[contact]);
      if (company) await query('DELETE FROM brain.companies WHERE id=$1',[company]);
    } finally {
      await pool.end();
    }
  }
});
