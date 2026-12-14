-- Run manually inside BEGIN after 050. Inspect counts and ROLLBACK before approval.
-- No deletes on contacts. Exclude conflicts, retain identifiers and archive membership.
SET LOCAL lock_timeout='4s';
SET LOCAL statement_timeout='45s';
CREATE TEMP TABLE candidates ON COMMIT DROP AS
WITH bound AS (
 SELECT contact id FROM crm.deals UNION SELECT contact_id FROM crm.staffing_assignments
 UNION SELECT contact_id FROM crm.commercial_profiles UNION SELECT contact_id FROM crm.commercial_profile_notes
 UNION SELECT contact_id FROM crm.commercial_tasks UNION SELECT contact_id FROM crm.operation_events
 UNION SELECT contact_id FROM crm.staffing_cast UNION SELECT contact_id FROM crm.event_proposals
 UNION SELECT contact_id FROM crm.automation_email_outbox UNION SELECT contact_id FROM crm.mail_queue
 UNION SELECT automation_contact_id FROM crm.whatsapp_outbox
)
SELECT c.id,c.company,c.address_book_id,c.email,c.phone,c.name,
  b.id IS NOT NULL AS bound,brain.phone_key(c.phone) AS p,brain.method_key('email',c.email) AS e,
  regexp_replace(translate(lower(trim(c.name)),'áàãâéèêíóõôúüç','aaaaeeeiooouuc'),'[^a-z0-9]+',' ','g') AS n,
  c.id=ANY(coalesce(string_to_array(nullif(current_setting('crm.verified_ids',true),''),',')::int[],ARRAY[]::int[])) AS verified
FROM brain.contacts c LEFT JOIN bound b USING(id)
WHERE c.merged_into IS NULL AND c.emails IS NULL AND c.phones IS NULL;
CREATE INDEX ON candidates (id);
CREATE INDEX ON candidates (n,p);
CREATE INDEX ON candidates (n,e);
ANALYZE candidates;
CREATE TEMP TABLE pairs ON COMMIT DROP AS
SELECT a.id x,b.id y FROM candidates a JOIN candidates b ON a.n=b.n AND a.id<>b.id
WHERE a.verified=b.verified AND a.n ~ '^[a-z]{2,} [a-z]{2,}' AND a.n !~ '^(contato|cliente|sem nome|teste|lead|nao informado|empresa|comercial|financeiro|atendimento|orcamento|novo) '
  AND ((a.p=b.p AND length(a.p)>=10 AND (a.e=b.e OR nullif(a.email,'') IS NULL OR nullif(b.email,'') IS NULL))
    OR (a.e=b.e AND split_part(a.e,'@',1) !~ '^(contato|financeiro|comercial|rh|atendimento|vendas|eventos|info|faleconosco)$'))
UNION SELECT a.id,b.id FROM candidates a JOIN candidates b ON a.id<>b.id WHERE a.verified AND b.verified;
CREATE INDEX ON pairs (x);
ANALYZE pairs;
CREATE TEMP TABLE merge_plan ON COMMIT DROP AS
WITH RECURSIVE reach(x,y) AS (
  SELECT x,y FROM pairs UNION SELECT r.x,p.y FROM reach r JOIN pairs p ON p.x=r.y
), roots AS (SELECT x AS id,min(y) AS root FROM reach GROUP BY x),
eligible AS (
 SELECT r.root,(array_agg(c.id ORDER BY c.bound DESC,(c.address_book_id IS NOT NULL) DESC,
    (c.company IS NOT NULL) DESC,(c.e IS NOT NULL) DESC,(c.p IS NOT NULL) DESC,c.id))[1] AS target
 FROM roots r JOIN candidates c USING(id) GROUP BY r.root
 HAVING count(*) BETWEEN 2 AND 12 AND count(DISTINCT company)<=1 AND count(address_book_id)<=1
    AND count(*) FILTER (WHERE bound)<=1 AND (count(DISTINCT e)<=1 OR bool_and(verified))
)
SELECT r.id,e.target FROM roots r JOIN eligible e USING(root);
CREATE UNIQUE INDEX ON merge_plan(id);
ANALYZE merge_plan;

LOCK TABLE brain.contacts IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM merge_plan m JOIN candidates old ON old.id=m.id LEFT JOIN brain.contacts c ON c.id=m.id
   WHERE c.id IS NULL OR c.merged_into IS NOT NULL OR c.emails IS NOT NULL OR c.phones IS NOT NULL
      OR (old.name,old.company,old.phone,old.email,old.address_book_id) IS DISTINCT FROM (c.name,c.company,c.phone,c.email,c.address_book_id))
 THEN RAISE EXCEPTION 'Dados alterados durante a análise'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS brain.contact_consolidations (
  original_id int PRIMARY KEY, target_id int NOT NULL, consolidated_at timestamptz DEFAULT now(),
  snapshot jsonb NOT NULL, sources jsonb NOT NULL, conversations jsonb NOT NULL
);
REVOKE ALL ON brain.contact_consolidations FROM PUBLIC,brain_crm,crm_web_vps,brain_readonly,brain_editor,mcp_brain_reader;
INSERT INTO brain.contact_consolidations(original_id,target_id,snapshot,sources,conversations)
SELECT m.id,m.target,to_jsonb(c),
 coalesce((SELECT jsonb_agg(jsonb_build_array(source,source_id)) FROM crm_enrichment.crm_contact_sources s WHERE s.contact_id=m.id),'[]'),
 coalesce((SELECT jsonb_agg(id) FROM crm.whatsapp_conversations w WHERE w.contact_id=m.id),'[]')
FROM merge_plan m JOIN brain.contacts c USING(id);
-- Internally rebuild only the identity index. Keep the contact webhooks off
-- during this one-time maintenance transaction, and restore them before COMMIT.
ALTER TABLE brain.contacts DISABLE TRIGGER developer_webhooks;
ALTER TABLE brain.contacts DISABLE TRIGGER index_contact;
UPDATE brain.contacts c SET merged_into=m.target FROM merge_plan m WHERE c.id=m.id AND m.id<>m.target;
WITH rolls AS (
 SELECT m.target,max(c.company) company,array_agg(c.email ORDER BY c.id) emails,array_agg(c.phone ORDER BY c.id) phones
 FROM merge_plan m JOIN brain.contacts c ON c.id=m.id GROUP BY 1
) UPDATE brain.contacts c SET company=r.company,emails=r.emails,phones=r.phones FROM rolls r WHERE c.id=r.target;
UPDATE crm_enrichment.crm_contact_sources s SET contact_id=m.target FROM merge_plan m WHERE s.contact_id=m.id AND m.id<>m.target;
UPDATE crm.whatsapp_conversations w SET contact_id=m.target FROM merge_plan m WHERE w.contact_id=m.id AND m.id<>m.target;
DELETE FROM brain.contact_identities i USING merge_plan m WHERE i.contact_id=m.id;
INSERT INTO brain.contact_identities(contact_id,kind,key,shared)
SELECT k.contact_id,k.kind,k.key,(count(*) OVER(PARTITION BY k.kind,k.key)>1 OR EXISTS(
 SELECT FROM brain.contact_identities e WHERE e.kind=k.kind AND e.key=k.key))
FROM brain.contact_keys k JOIN merge_plan m ON m.target=k.contact_id AND m.id=m.target;
ALTER TABLE brain.contacts ENABLE TRIGGER index_contact;
ALTER TABLE brain.contacts ENABLE TRIGGER developer_webhooks;
DO $$ BEGIN
 IF EXISTS(SELECT FROM candidates c JOIN merge_plan m USING(id)
     WHERE (c.p IS NOT NULL AND NOT EXISTS (SELECT FROM brain.contact_identities WHERE contact_id=m.target AND kind='phone' AND key=c.p))
        OR (c.e IS NOT NULL AND NOT EXISTS (SELECT FROM brain.contact_identities WHERE contact_id=m.target AND kind='email' AND key=c.e)))
 THEN RAISE EXCEPTION 'Um método de contato deixaria de ser pesquisável'; END IF;
END $$;
SELECT count(DISTINCT target) profiles, count(*) FILTER(WHERE id<>target) archived FROM merge_plan;
