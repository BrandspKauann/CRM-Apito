import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {claimConnectorJob, getAuthorizedXml, getDraftIssues, issueDraft, readIssuanceOptions,
  reconcileDraft, reportConnectorJob} from '../nfse-issuance.mjs';

const modulePath = process.env.NFSE_TEST_PGLITE_MODULE;
const fiscal = {serviceMunicipalityCode:'3550308', testMarker:'fiscal'};
const actor = 'equipe-fiscal-teste';
const accessKey = '1'.repeat(50);
const config = {
  environment:'homologacao', transport:'a1', issuerTaxId:'12401276000160',
  issuerMunicipalityCode:'3550308', series:'9', startNumber:'21',
};

test('a emissão sem configuração fiscal falha antes de acessar o banco', async () => {
  assert.equal(readIssuanceOptions({}).available, false);
  await assert.rejects(
    issueDraft({draftId:1, revision:1, fiscal, actor, env:{},
      transaction:() => assert.fail('O banco não deve ser acessado sem configuração.')}),
    {status:503});
});

async function withDatabase(callback) {
  const {PGlite} = await import(pathToFileURL(modulePath));
  const db = await PGlite.create();
  try {
    await db.exec('CREATE ROLE brain_crm; CREATE ROLE brain_readonly');
    for (const migration of ['020_nfse_drafts.sql', '021_nfse_issuance.sql']) {
      await db.exec(await readFile(new URL('../migrations/' + migration, import.meta.url), 'utf8'));
    }
    await db.exec('SET ROLE brain_readonly');
    await assert.rejects(db.query('SELECT * FROM crm_fiscal.nfse_issuances'), {code:'42501'});
    await db.exec('SET ROLE brain_crm');
    const query = db.query.bind(db);
    const transaction = db.transaction.bind(db);
    const createDraft = async () => {
      const {rows:[draft]} = await query(`
        INSERT INTO crm_fiscal.nfse_drafts (
          customer_name, customer_tax_id, service_municipality, municipal_tax_code, competence,
          description, amount_cents, nbs, tax_code, created_by, updated_by)
        VALUES ('Tomador de teste','12345678901','São Paulo/SP','','2026-12-07',
          'Serviço fictício',100,'125022000','12.13.01',$1,$1)
        RETURNING id`, [actor]);
      return draft.id;
    };
    await callback({query, transaction, createDraft});
  } finally {
    await db.close();
  }
}

function fakeServices(settings, overrides = {}) {
  return {
    readSefinConfig: () => settings,
    prepareDps: (draft, data) => ({draft, data}),
    buildDps: ({draft}, {number}) => {
      const dpsId = 'DPS355030821240127600016000009' + number.padStart(15, '0');
      return {dpsId, xml:'<DPS id="' + dpsId + '">' + draft.revision + '</DPS>'};
    },
    signDps: (_, {xml}) => 'signed:' + xml,
    validateSignedDps: (signed, {unsignedXml}) => {
      if (signed !== 'signed:' + unsignedXml) throw Error('Assinatura de teste inválida.');
      return signed;
    },
    validateAuthorizedXml: (xml, {dpsId, accessKey:key}) => {
      if (xml !== 'authorized:' + dpsId) throw Error('XML de teste não corresponde à DPS.');
      return {xml, accessKey:key, number:'789'};
    },
    requestIssue: () => assert.fail('Nenhuma chamada externa real deve ser feita.'),
    reconcileDps: () => assert.fail('Nenhuma consulta externa real deve ser feita.'),
    ...overrides,
  };
}

test('uma resposta incerta exige consulta e o reenvio mantém o mesmo XML assinado',
  {skip:!modulePath}, async () => withDatabase(async ({query, transaction, createDraft}) => {
    const draftId = await createDraft();
    const submissions = [];
    const lookups = [];
    const dependencies = fakeServices(config, {
      async requestIssue(_, data) {
        submissions.push(data);
        const {rows:[stored]} = await query('SELECT signed_xml FROM crm_fiscal.nfse_issuances WHERE dps_id=$1', [data.dpsId]);
        assert.equal(stored.signed_xml, data.signedXml);
        if (submissions.length === 1) throw Error('Timeout simulado após o envio.');
        return {status:'authorized', xml:'authorized:' + data.dpsId, accessKey, number:'789'};
      },
      async reconcileDps(_, dpsId, options) {
        lookups.push(dpsId);
        assert.equal(options.unsignedXml, submissions[0].unsignedXml);
        return {status:'not_found'};
      },
    });
    const args = {query, transaction, draftId, revision:1, actor, fiscal, dependencies};
    await assert.rejects(issueDraft({...args, fiscal:undefined}), {status:422});
    const first = await issueDraft(args);
    assert.equal(first.status, 'pending');
    assert.equal(first.canRetry, false);
    await assert.rejects(issueDraft({...args, fiscal:{...fiscal, testMarker:'different'}}), {status:409});
    assert.equal((await issueDraft({...args, fiscal:{testMarker:'fiscal', serviceMunicipalityCode:'3550308'}})).status, 'pending');
    assert.equal(submissions.length, 1);
    assert.equal(await getAuthorizedXml(query, draftId), null);
    assert.equal((await reconcileDraft(args)).canRetry, true);
    assert.deepEqual(lookups, [first.dpsId]);
    const second = await issueDraft({...args, fiscal:undefined});
    assert.equal(second.status, 'authorized');
    assert.equal(second.dpsId, first.dpsId);
    assert.deepEqual(submissions[1], submissions[0]);
    assert.deepEqual(await getAuthorizedXml(query, draftId), {accessKey, xml:'authorized:' + first.dpsId});
    assert.equal('signedXml' in (await getDraftIssues(query))[0], false);
    assert.equal((await issueDraft(args)).status, 'authorized');
    assert.equal(submissions.length, 2);
    const {rows:[counter]} = await query('SELECT last_number::text AS number FROM crm_fiscal.nfse_dps_counters');
    assert.equal(counter.number, '21');
  }));

test('uma rejeição fiscal conclusiva libera apenas uma revisão nova e preserva o primeiro número',
  {skip:!modulePath}, async () => withDatabase(async ({query, transaction, createDraft}) => {
    const draftId = await createDraft();
    const dependencies = fakeServices(config, {
      requestIssue: () => ({status:'rejected', code:'E0717'}),
    });
    const args = {query, transaction, draftId, revision:1, actor, fiscal, dependencies};
    const first = await issueDraft(args);
    assert.equal(first.status, 'rejected');
    assert.equal(first.code, 'E0717');
    assert.equal((await issueDraft(args)).dpsId, first.dpsId);
    await query('UPDATE crm_fiscal.nfse_drafts SET revision=2 WHERE id=$1', [draftId]);
    const next = await issueDraft({...args, revision:2});
    assert.notEqual(next.dpsId, first.dpsId);
    const {rows} = await query('SELECT dps_number::text AS number, status FROM crm_fiscal.nfse_issuances ORDER BY id');
    assert.deepEqual(rows, [{number:'21', status:'rejected'}, {number:'22', status:'rejected'}]);
  }));

test('cliques simultâneos reservam uma DPS e uma resposta atrasada não sobrescreve a consulta',
  {skip:!modulePath}, async () => withDatabase(async ({query, transaction, createDraft}) => {
    const draftId = await createDraft();
    const submitted = Promise.withResolvers();
    const lateResponse = Promise.withResolvers();
    let submissions = 0;
    const dependencies = fakeServices(config, {
      requestIssue(_, {dpsId}) {
        submissions++;
        submitted.resolve(dpsId);
        return lateResponse.promise;
      },
      reconcileDps: (_, dpsId) => ({status:'authorized', accessKey, xml:'authorized:' + dpsId}),
    });
    const args = {query, transaction, draftId, revision:1, actor, fiscal, dependencies};
    const processing = issueDraft(args);
    try {
      const dpsId = await submitted.promise;
      const repeated = await issueDraft(args);
      assert.equal(repeated.status, 'submitting');
      assert.equal(repeated.dpsId, dpsId);
      assert.equal(submissions, 1);
      await assert.rejects(reconcileDraft(args), {status:409});
      await query("UPDATE crm_fiscal.nfse_issuances SET lease_expires_at=now() - interval '1 second' WHERE draft_id=$1", [draftId]);
      assert.equal((await reconcileDraft(args)).status, 'authorized');
    } finally {
      lateResponse.resolve({status:'rejected', code:'E0717'});
      await assert.rejects(processing, {status:409});
    }
    assert.equal((await getDraftIssues(query, [draftId]))[0].status, 'authorized');
  }));

test('uma queda do conector após assinar promove apenas consulta e preserva o XML original',
  {skip:!modulePath}, async () => withDatabase(async ({query, transaction, createDraft}) => {
    const draftId = await createDraft();
    const dependencies = fakeServices({...config, transport:'windows', environment:'producao'});
    const args = {query, transaction, draftId, revision:1, actor, fiscal, dependencies};
    assert.equal((await issueDraft(args)).status, 'queued');
    const job = await claimConnectorJob(args);
    assert.equal(job.action, 'submit');
    assert.equal(await claimConnectorJob(args), null);
    const jobArgs = {...args, jobId:job.jobId, leaseToken:job.leaseToken};
    await assert.rejects(reportConnectorJob({...jobArgs, result:{status:'signed', signedXml:'wrong'}}), {status:422});
    const signedXml = 'signed:' + job.xml;
    assert.equal((await reportConnectorJob({...jobArgs, result:{status:'signed', signedXml}})).status, 'submitting');
    const {rows:[stored]} = await query('SELECT signed_xml, lease_token_hash FROM crm_fiscal.nfse_issuances WHERE id=$1', [job.jobId]);
    assert.equal(stored.signed_xml, signedXml);
    assert.notEqual(stored.lease_token_hash, job.leaseToken);
    await query("UPDATE crm_fiscal.nfse_issuances SET lease_expires_at=now() - interval '1 second' WHERE id=$1", [job.jobId]);
    const lookup = await claimConnectorJob(args);
    assert.equal(lookup.action, 'lookup');
    assert.equal(lookup.dpsId, job.dpsId);
    assert.equal('xml' in lookup, false);
    await assert.rejects(reportConnectorJob({...jobArgs, result:{status:'pending'}}), {status:409});
    const notFound = await reportConnectorJob({...args, jobId:lookup.jobId, leaseToken:lookup.leaseToken,
      result:{status:'not_found'}});
    assert.equal(notFound.canRetry, true);
    assert.equal(await claimConnectorJob(args), null);
    assert.equal((await issueDraft({...args, fiscal:undefined})).status, 'queued');
    const retry = await claimConnectorJob(args);
    assert.equal(retry.action, 'submit');
    assert.equal(retry.signedXml, signedXml);
    assert.equal(retry.xml, job.xml);
    const completed = await reportConnectorJob({...args, jobId:retry.jobId, leaseToken:retry.leaseToken,
      result:{status:'authorized', accessKey, number:'789', xml:'authorized:' + retry.dpsId}});
    assert.equal(completed.status, 'authorized');

    const homologation = fakeServices(config, {
      requestIssue: (_, {dpsId}) => ({status:'authorized', accessKey, number:'789', xml:'authorized:' + dpsId}),
    });
    const testInvoice = await issueDraft({...args, dependencies:homologation});
    assert.equal(testInvoice.status, 'authorized');
    assert.equal(testInvoice.environment, 'homologacao');
    assert.equal((await getDraftIssues(query, [draftId])).length, 2);
    assert.deepEqual(await getAuthorizedXml(query, draftId, 'producao'), {accessKey, xml:'authorized:' + retry.dpsId});
  }));
