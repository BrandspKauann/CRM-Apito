# Run on the database host. Read only the event, order and calendar exports.
from pathlib import Path
import sys, json, glob, collections, datetime
from collections import Counter
folder=Path(sys.argv[1])
assert folder.is_dir()
def rows(name):
    files=list(folder.glob(name+'-*.json'))
    if not files: raise ValueError(name)
    return [d for f in files for d in json.loads(f.read_text('utf8'))]
e,o,c=rows('events'),rows('orders'),rows('calendar')
byid={str(x['id']):x for x in e if x['status']=='Eventos Anteriores'}
past=[x for x in o if str(x['id_evento']) in byid]
fmt=datetime.datetime.fromisoformat
groups=collections.defaultdict(set)
for x in c:
 k=str(x['id'])
 if x['tipo']=='evento' and k in byid and x['datahora'][:10]==byid[k]['dataevento']:
  groups[k].add((x['datahora'],x['datahorafim']))
vals={}
for k,r in groups.items():
 if len(r)!=1:continue
 b0,b1=next(iter(r))
 if not b0 or not b1:continue
 try:m=(fmt(b1)-fmt(b0)).total_seconds()/60
 except:continue
 if 0<m<=720:vals[k]=int(m)
prod=collections.defaultdict(set)
for x in past:prod[str(x['id_evento'])].add(str(x['id_produto']))

facts=json.loads(Path(__file__).with_name('references.json').read_text('utf8'))
assert len(set(f['id'] for f in facts))==len(facts) and len(vals)>0
catalog={x['id'][1:]:x['topic'] for x in facts if x['id'].startswith('p') and x['id'][1:].isdigit()}
frequencies=Counter((topic,minutes) for k,minutes in vals.items()
  for topic in {catalog[p] for p in prod[k] if p in catalog})
assert frequencies
print('BEGIN; SET LOCAL lock_timeout=\'4s\';')
print(Path(__file__).with_name('reference.sql').read_text('utf8'))
def as_json(value):
    return "'"+json.dumps(value,ensure_ascii=True).replace("'","''")+"'::jsonb"
print("""
WITH f AS (SELECT * FROM jsonb_to_recordset("""+as_json(facts)+""") AS x(id text, topic text, fact text, source text))
INSERT INTO crm.apitinho_reference(fact_id,topic,fact,source,fingerprint)
SELECT f.id,f.topic,f.fact,f.source,
CASE WHEN f.id ~ '^p[0-9]+$' THEN (SELECT md5(concat_ws('|',c.name,c.description)) FROM crm.operation_catalog c WHERE 'p'||c.source_id=f.id)
     WHEN f.id ~ '^v[0-9]+$' THEN (SELECT md5(concat_ws('|',v.name,v.city,v.state)) FROM crm.operation_venues v WHERE 'v'||v.source_id=f.id) END
FROM f
ON CONFLICT(fact_id) DO UPDATE SET topic=excluded.topic, fact=excluded.fact, source=excluded.source, fingerprint=excluded.fingerprint,reviewed_at=now();
DELETE FROM crm.apitinho_agenda_sample;
INSERT INTO crm.apitinho_agenda_sample SELECT * FROM jsonb_to_recordset("""+as_json([dict(topic=t,minutes=m,n=n) for (t,m),n in frequencies.items()])+""") AS x(topic text,minutes int,n int);
DO $$ BEGIN IF EXISTS (SELECT FROM crm.apitinho_reference WHERE fact_id~'^[pv][0-9]+$' AND fingerprint IS NULL) THEN RAISE EXCEPTION 'Source mismatch'; END IF; END $$;
SET LOCAL ROLE apitinho_worker;
SELECT count(*),count(*) filter(where id~'^p[0-9]+$'),count(*) filter(where id~'^v[0-9]+$') FROM crm.apitinho_reference_read;
SELECT id,fact FROM crm.apitinho_reference_read where id like 'agenda-%';
""")
print('COMMIT;' if '--apply' in sys.argv else 'ROLLBACK;')
