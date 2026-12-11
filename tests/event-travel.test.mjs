import test from 'node:test';
import assert from 'node:assert/strict';
import {travelInputs,travelLines} from '../event-travel.mjs';
const base={city:' Campinas ',km:3,night:150,meal:50,uplift:10,distance:200,nights:2,meals:2,fees:800};
test('orçamento usa distância total, diárias, alimentação e reajuste somente sobre os cachês',()=>{
 const v=travelInputs(base), rows=travelLines(v);
 assert.equal(v.city,'Campinas');
 assert.deepEqual(rows.map(r=>r.quantity*r.cost),[600,300,100,80]);
});
test('quantidades inválidas são rejeitadas e custos zerados não criam itens',()=>{
 assert.throws(()=>travelInputs({...base,distance:-1}));
 assert.throws(()=>travelInputs({...base,km:null}));
 assert.deepEqual(travelLines({...base,distance:0,nights:0,meals:0,fees:0}),[]);
});
