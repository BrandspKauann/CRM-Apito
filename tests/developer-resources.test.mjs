import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {readDeveloperResource,writeDeveloperResource} from '../developer-resources.mjs';

const modulePath=process.env.CRM_TEST_PGLITE_MODULE;

test('recursos da API usam os cadastros e as transações do CRM',{
  skip:!modulePath && 'Defina CRM_TEST_PGLITE_MODULE para usar PostgreSQL isolado.',
},async t=>{
  const {PGlite}=await import(pathToFileURL(modulePath));
  const db=await PGlite.create();
  t.after(()=>db.close());
  const apply=async path=>db.exec(await readFile(new URL('../'+path,import.meta.url),'utf8'));
  await apply('schema.sql');
  for (const migration of ['008_commercial_workspace','013_whatsapp','015_website_lead_attribution','016_automation_flows','019_crm_accounts',
    '023_record_activity','024_deal_requires_link','025_task_reminders','026_task_outcome']) {
    await apply('migrations/'+migration+'.sql');
  }
  await db.exec('CREATE ROLE brain_crm; CREATE ROLE brain_owner; CREATE ROLE crm_web_vps; CREATE ROLE apito_whatsapp; BEGIN;');
  await apply('migrations/050_contact_identity.sql');
  await db.exec('COMMIT;');
  await db.exec(`
    ALTER TABLE crm.deals DROP CONSTRAINT deal_requires_link;
    INSERT INTO crm.deals(name,amount,stage,notes) VALUES('Registro legado',0,'Prospecção','');
    ALTER TABLE crm.deals ADD CONSTRAINT deal_requires_link CHECK (contact IS NOT NULL OR company IS NOT NULL) NOT VALID;
    INSERT INTO crm.automation_flows(name,status,trigger,steps,created_by) VALUES
      ('Entrada','active','{"event":"created"}','[]','system'),
      ('Proposta','active','{"event":"stage","stage":"Proposta"}','[]','system');
    INSERT INTO crm_auth.accounts(email,name,password_hash,two_factor)
    VALUES('equipe@example.test','Equipe Apito',repeat('A',32),false);
  `);
  const actor='integrador@example.test';
  const write=(resource,body,id)=>db.transaction(client=>writeDeveloperResource({
    resource,id,body,actor,query:client.query.bind(client),legacyUsers:[actor],
  }));
  const read=(resource,id,params='')=>readDeveloperResource({
    resource,id,searchParams:new URLSearchParams(params),query:db.query.bind(db),
  });
  const ledger=(dealId)=>db.query(`SELECT stage,created FROM crm.deal_stage_history
    WHERE deal_id=$1 ORDER BY id`,[dealId]).then(result=>result.rows);
  const runs=(dealId)=>db.query(`SELECT trigger->>'event' AS event FROM crm.automation_flow_runs
    WHERE deal_id=$1 ORDER BY id`,[dealId]).then(result=>result.rows);
  let company,contact,opportunity;

  await t.test('cria e consulta cadastros, pagina sem duplicar e valida vínculos',async()=>{
    company=await write('companies',{name:'Empresa Teste',city:'São Paulo'});
    const other=await write('companies',{name:'Empresa % literal'});
    assert.deepEqual(await read('companies',company.id),company);
    assert.deepEqual(await read('companies',null,'q=%25'),{items:[other],next_cursor:null});
    assert.deepEqual(await read('companies',null,'limit=1'),{items:[other],next_cursor:other.id});
    assert.deepEqual(await read('companies',null,'limit=1&cursor='+other.id),{items:[company],next_cursor:null});
    await assert.rejects(()=>read('companies',null,'limit=101'),{status:400});
    await assert.rejects(()=>read('companies',999),{status:404});
    contact=await write('contacts',{name:'João da Silva',email:'joao@example.test',company_id:company.id});
    assert.equal(contact.phone,'');
    const patch=await write('contacts',{phone:'+55 11 99999-0000'},contact.id);
    assert.deepEqual(patch,{...contact,phone:'+55 11 99999-0000'});
    assert.deepEqual(await read('contacts',null,'q=joao%40example.test&company_id='+company.id),
      {items:[patch],next_cursor:null});
    await assert.rejects(()=>write('contacts',{name:'Joao  da Silva',company_id:company.id}),
      {status:409,code:'duplicate_contact',details:{id:contact.id}});
    await assert.rejects(()=>write('contacts',{company_id:999},contact.id),{status:422,code:'invalid_reference'});
    assert.deepEqual(await read('contacts',contact.id),patch);
    assert.equal((await write('companies',{city:'Campinas'},company.id)).name,company.name);
  });

  await t.test('busca por dados adicionais, normaliza telefones e bloqueia duplicatas e contatos arquivados',async()=>{
    const methods={emails:['primeiro@example.test','outro@example.test'],phones:['(11) 3333-1010','+55 21 98888-0101']};
    const created=await write('contacts',{name:'Cadastro múltiplo',...methods});
    assert.equal(created.email,methods.emails[0]);
    assert.equal(created.phone,methods.phones[0]);
    assert.deepEqual(created.emails,methods.emails);
    assert.deepEqual(created.phones,methods.phones);
    for (const q of ['OUTRO@','21 98888-0101','5521988880101','98888-01','021988880101','1133331010']) {
      assert.deepEqual((await read('contacts',null,new URLSearchParams({q}))).items,[created]);
    }
    await assert.rejects(()=>write('contacts',{name:'Outro',company_id:company.id,phones:['21988880101']}),
      {status:409,code:'duplicate_contact'});
    await assert.rejects(()=>write('contacts',{emails:['joao@example.test','OUTRO@example.test']},contact.id),
      {status:409,code:'duplicate_contact'});
    await assert.rejects(()=>write('contacts',{phones:['sim']},created.id),{status:400});
    await assert.rejects(()=>write('contacts',{emails:['invalido']},created.id),{status:400});
    const changed=await write('contacts',{phone:'(11) 3333-2222'},created.id);
    assert.deepEqual(changed.phones,[changed.phone,methods.phones[1]]);
    const single=await write('contacts',{phones:[],emails:null},created.id);
    assert.equal(single.phones,null);
    assert.equal(single.emails,null);
    assert.equal(single.phone,changed.phone);
    assert.equal(single.email,created.email);
    await db.query('UPDATE brain.contacts SET merged_into=$1 WHERE id=$2',[contact.id,created.id]);
    assert.equal((await read('contacts',null,'q=primeiro')).items.length,0);
    await assert.rejects(()=>read('contacts',created.id),{status:404});
    await assert.rejects(()=>write('contacts',{phone:'11999990101'},created.id),{status:404});
    await assert.rejects(()=>write('opportunities',{name:'Teste',contact_id:created.id}),{status:422,code:'invalid_reference'});
    await assert.rejects(()=>write('tasks',{title:'Teste',contact_id:created.id}),{status:422,code:'invalid_reference'});
  });

  await t.test('preserva etapa, histórico, automações e rollback da oportunidade',async()=>{
    const {items:[pipeline]}=await read('pipelines');
    const {items:stages}=await read('stages');
    assert.deepEqual(stages,pipeline.stages.map(stage=>({...stage,pipeline_id:pipeline.id})));
    assert.deepEqual(await read('pipelines',pipeline.id),pipeline);
    await assert.rejects(()=>write('opportunities',{name:'Sem vínculo'}),{status:400});
    await assert.rejects(()=>write('opportunities',{stage:'Proposta'},1),{status:409,code:'opportunity_link_required'});
    opportunity=await write('opportunities',{name:'Evento Teste',contact_id:contact.id,amount:'1500.50',
      next_action:'Enviar proposta',follow_up_on:'2026-12-15'});
    assert.equal(opportunity.amount,1500.5);
    assert.equal(opportunity.stage,pipeline.stages[0].key);
    assert.equal(opportunity.pipeline_id,pipeline.id);
    assert.equal(opportunity.follow_up_on,'2026-12-15');
    assert.deepEqual(await ledger(opportunity.id),[{stage:opportunity.stage,created:true}]);
    assert.deepEqual(await runs(opportunity.id),[{event:'created'}]);
    await assert.rejects(()=>db.transaction(async client=>{
      await writeDeveloperResource({resource:'opportunities',id:opportunity.id,body:{stage:'Proposta'},
        actor,query:client.query.bind(client)});
      throw Error('falha após criar os eventos');
    }),/falha após criar os eventos/);
    assert.equal((await read('opportunities',opportunity.id)).stage,opportunity.stage);
    assert.equal((await ledger(opportunity.id)).length,1);
    assert.equal((await runs(opportunity.id)).length,1);
    await assert.rejects(()=>write('opportunities',{contact_id:null},opportunity.id),{status:400});
    const moved=await write('opportunities',{stage:'Proposta',company_id:company.id},opportunity.id);
    assert.deepEqual(moved,{...opportunity,company_id:company.id,stage:'Proposta'});
    assert.deepEqual(await ledger(opportunity.id),[
      {stage:opportunity.stage,created:true},{stage:'Proposta',created:false},
    ]);
    assert.deepEqual(await runs(opportunity.id),[{event:'created'},{event:'stage'}]);
    await write('opportunities',{stage:'Proposta',notes:'Revisar orçamento'},opportunity.id);
    assert.equal((await ledger(opportunity.id)).length,2);
    assert.equal((await runs(opportunity.id)).length,2);
    const page=await read('opportunities',null,'pipeline_id='+pipeline.id+'&stage=Proposta');
    assert.deepEqual(page.items.map(item=>item.id),[opportunity.id]);
  });

  await t.test('atribui tarefas a contas reais e preserva lembretes em edição parcial',async()=>{
    await assert.rejects(()=>write('tasks',{title:'Conta inválida',due_on:'2026-12-20',assignee_username:'ausente@example.test'}),
      {status:400});
    await assert.rejects(()=>write('tasks',{title:'Sem vínculo',due_on:'2026-12-20',responsible:'Equipe',opportunity_id:1}),
      {status:409,code:'opportunity_link_required'});
    await assert.rejects(()=>write('tasks',{title:'Lembrete pessoal',due_on:'2026-12-20',responsible:'Nome solto',reminder_time:'09:30'}),
      {status:400});
    const task=await write('tasks',{title:'Revisar proposta',due_on:'2026-12-20',assignee_username:'equipe@example.test',
      reminder_time:'09:30',opportunity_id:opportunity.id});
    assert.equal(task.created_by,actor);
    assert.equal(task.assignee_username,'equipe@example.test');
    assert.equal(task.responsible,'Equipe Apito');
    assert.equal(task.status,'pending');
    assert.equal(new Date(task.remind_at).toISOString(),'2026-12-20T12:30:00.000Z');
    const edited=await write('tasks',{notes:'Cliente confirmou',title:'Enviar proposta'},task.id);
    assert.equal(edited.reminder_time,task.reminder_time);
    assert.equal(edited.assignee_username,task.assignee_username);
    assert.equal(edited.opportunity_id,task.opportunity_id);
    const done=await write('tasks',{status:'not_done',not_done_reason:'Cancelar reunião'},task.id);
    assert.equal(done.status,'not_done');
    assert.ok(done.completed_at);
    assert.equal((await read('tasks',null,'status=not_done')).items[0].not_done_reason,'Cancelar reunião');
    const reassigned=await write('tasks',{status:'pending',assignee_username:actor},task.id);
    assert.equal(reassigned.status,'pending');
    assert.equal(reassigned.completed_at,null);
    assert.equal(reassigned.assignee_username,actor);
    assert.equal(reassigned.remind_at,null);
    assert.equal(reassigned.not_done_reason,null);
  });

  await t.test('registra entrada manual sem converter ou substituir a origem e o autor',async()=>{
    await assert.rejects(()=>write('leads',{title:'Origem inválida',source:'form'}),{status:400});
    await assert.rejects(()=>write('leads',{title:'Autor inválido',created_by:'outra-conta'}),{status:400});
    const lead=await write('leads',{title:'Pedido de orçamento',email:'lead@example.test'});
    assert.equal(lead.source,'manual');
    assert.equal(lead.origin_label,'Cadastro manual');
    assert.equal(lead.channel_label,'Cadastro manual');
    assert.equal(lead.campaign,null);
    assert.equal(lead.medium,null);
    assert.equal(lead.created_by,actor);
    assert.equal(lead.status,'new');
    assert.equal(lead.opportunity_id,null);
    assert.deepEqual(await read('leads',lead.id),lead);
    assert.deepEqual(await read('leads',null,'status=new'),{items:[lead],next_cursor:null});
    await assert.rejects(()=>write('leads',{title:'Editar'},lead.id),{status:405});
  });
  await t.test('expõe a origem e o canal reais sem compartilhar metadados da integração',async()=>{
    const lead=await write('leads',{title:'Demanda'});
    await db.query(`UPDATE crm.commercial_inbox SET source='kommo',attribution=$1::jsonb WHERE id=$2`,[
      JSON.stringify({channel:'whatsapp',utm_source:'google',utm_medium:'cpc',utm_campaign:'Equipe',
        kommo_lead_id:'oculto',history:['interno'],contact_id:321,conversation_id:123}),lead.id]);
    const expected={...lead,source:'kommo',origin_label:'Google Ads',channel_label:'Mensagem no WhatsApp',medium:'cpc',campaign:'Equipe'};
    assert.deepEqual(await read('leads',lead.id),expected);
    assert.deepEqual((await read('leads',null,'q=Demanda')).items,[expected]);
  });
});
