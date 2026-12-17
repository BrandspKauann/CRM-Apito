import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {verifyProposalSettings,getProposalSettings} from '../smtp-integration.mjs';
import {openProposalSmtp,readProposalMailbox} from '../automation-smtp.mjs';

const modulePath=process.env.CRM_TEST_PGLITE_MODULE;
test('SMTP de propostas valida, preserva a conta e reconecta sem repetir envio incerto',{skip:!modulePath},async t=>{
  const {PGlite}=await import(pathToFileURL(modulePath));
  const db=await PGlite.create();
  t.after(()=>db.close());
  process.env.CRM_AUTOMATION_SMTP_KEY=randomBytes(32).toString('hex');
  process.env.CRM_ADMIN_USER='admin-local';
  await db.exec('CREATE SCHEMA crm; CREATE ROLE brain_crm; GRANT USAGE ON SCHEMA crm TO brain_crm;');
  await db.exec(await readFile(new URL('../migrations/066_proposal_mail.sql',import.meta.url),'utf8'));
  await db.exec('SET ROLE brain_crm');
  const query=db.query.bind(db);
  const actor='contato@apitodemestre.com.br';
  const password=randomBytes(16).toString('hex');
  const input={host:'smtp.gmail.com',port:465,username:actor,revision:0,password};
  const createTransport=options=>({
    async verify(){
      assert.equal(options.auth.user,actor);
      assert.equal(options.tls.rejectUnauthorized,true);
      assert.equal(options.secure,options.port===465);
      assert.equal(options.requireTLS,options.port===587);
      if(options.auth.pass!==password)throw Object.assign(Error(),{code:'EAUTH'});
      return true;
    },
    close(){}
  });
  const save={actor,createTransport,save:true};
  assert.equal((await verifyProposalSettings(query,input,{actor,createTransport})).verified,true);
  assert.equal((await getProposalSettings(query,actor)).configured,false);
  const saved=await verifyProposalSettings(query,input,save);
  assert.equal(saved.revision,1);
  assert.ok(!(await readProposalMailbox(query)).password_encrypted.includes(password));
  assert.ok(!JSON.stringify(saved).includes('password'));
  await assert.rejects(verifyProposalSettings(query,input,save),{status:409});
  await assert.rejects(verifyProposalSettings(query,{...input,revision:1,password:'errada'},save),{status:422});
  assert.equal((await getProposalSettings(query,actor)).revision,1);
  assert.deepEqual(await getProposalSettings(query,'vendedor'),{configured:true,canConfigure:false});
  const updated=await verifyProposalSettings(query,{...input,revision:1,password:'',port:587},save);
  assert.equal(updated.revision,2);
  let attempts=0;
  const {transport}=await openProposalSmtp(query,options=>({
    async sendMail({fail}){
      assert.equal(options.auth.pass,password);
      attempts++;
      if(fail || attempts===1)throw Object.assign(Error(),{command:fail?'DATA':'CONN',code:'ESOCKET'});
      return true;
    },
    close(){}
  }));
  assert.ok(await transport.sendMail({}));
  await assert.rejects(transport.sendMail({fail:true}));
  assert.equal(attempts,3);
  transport.close();
});
