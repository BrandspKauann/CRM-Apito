import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const source=readFileSync(0,'utf8');
const tickSource=source.slice(source.indexOf('async function tick'),source.indexOf('\ntry {')).replaceAll('crm.mail_', 'mail_test_044.mail_').replaceAll('brain.contacts','mail_test_044.contacts');
import pg from 'pg';
const client=new pg.Client({connectionString:readFileSync('/run/secrets/database_url','utf8').trim()});
const query=client.query.bind(client);
await client.connect();
try{
 await query(`BEGIN; SET LOCAL search_path=mail_test_044; CREATE TABLE mail_test_044.mail_campaigns AS SELECT * FROM crm.mail_campaigns WHERE false;
 CREATE TABLE mail_test_044.mail_optouts(email text);
 CREATE TABLE mail_test_044.contacts(id int,email text);
 CREATE TABLE mail_test_044.mail_queue AS SELECT * FROM crm.mail_queue WHERE false;
 INSERT INTO mail_campaigns VALUES(gen_random_uuid(),'test','test',false,now());
 INSERT INTO contacts VALUES(1,'a@example.org'),(2,'b@example.org');
 INSERT INTO mail_optouts VALUES('a@example.org');
 INSERT INTO mail_queue SELECT c.id,b.id,b.email,'pending',null FROM mail_campaigns c CROSS JOIN contacts b;`);
 let sent=[];
 const fake=async()=>({username:'test',transport:{options:{host:'smtp.gmail.com'},verify:async()=>{},sendMail:async m=>{sent.push(m.to);return {accepted:[m.to]}}}});
 const tick=Function('query','openAutomationSmtp','sender','secret','isAutomationEmail',tickSource+';return tick')(query,fake,'test',()=>'',()=>true);
 await tick();assert.equal(sent.length,0);
 await query('UPDATE mail_campaigns SET active=true');
 await tick();assert.equal(sent.length,0);
 await query("INSERT INTO mail_queue SELECT id,3,'x'||i,'accepted',now()-interval '1 hour' FROM mail_campaigns,generate_series(1,300)i");
 await tick();assert.equal(sent.length,0);
 await query('DELETE FROM mail_queue WHERE contact_id=3');
 await tick();await tick();assert.deepEqual(sent,['b@example.org']);
 console.log('OK');
}finally{await query('ROLLBACK');await client.end()}

