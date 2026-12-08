"""Bounded, read-only Brain Apito tools. No caller-provided SQL or shell."""
import json
import re
import subprocess

from brain_insights_catalog import DATABASE, READ_VIEWS, READER_ROLE

TABLES = {
    "brain": ["contacts", "companies", "contact_profiles", "contact_sources", "address_book_contacts", "kommo_contacts"],
    "address_book": ["contacts", "addresses", "dates", "emails", "enrichment_facts", "fields", "identity_links",
                     "links", "notes", "organizations", "phones", "duplicate_candidates", "same_name_candidates"],
    "kommo_import": ["companies", "contacts", "contact_match_candidates", "edges", "entity_timeline", "events",
                     "files", "local_files", "leads", "messages", "notes", "records", "relationships", "talks", "tasks"],
    "crm_enrichment": ["crm_contact_sources", "iphone_crosswalk", "lead_contact_context", "lead_iphone_context",
                       "meeventos_crosswalk"],
}
ALLOWED = {schema + "." + name for schema, tables in TABLES.items() for name in tables} | READ_VIEWS.keys()
SENSITIVE = re.compile(r"password|passwd|secret|token|api.?key|authorization|credential|private.?key", re.I)
RECENT_LEGACY = {
    "kommo_import.records": (("synced_at", True), ("account_id", True), ("kind", False), ("source_id", False)),
    "kommo_import.leads": (("synced_at", True), ("account_id", True), ("source_id", False)),
    "kommo_import.tasks": (("synced_at", True), ("account_id", True), ("source_id", False)),
    "kommo_import.entity_timeline": (
        ("occurred_at", True), ("account_id", True), ("entity_kind", False),
        ("entity_id", False), ("source_kind", False), ("source_id", False),
    ),
}


def literal(value):
    if not isinstance(value, str) or "\x00" in value or len(value) > 500:
        raise ValueError("Texto inválido ou maior que 500 caracteres")
    return "'" + value.replace("'", "''") + "'"


def identifier(name):
    if not re.fullmatch(r"[a-z_][a-z0-9_]*", name):
        raise ValueError("Identificador não autorizado")
    return '"' + name + '"'


def paging(limit, offset):
    if type(limit) is not int or not 1 <= limit <= 50 or type(offset) is not int or not 0 <= offset <= 1000000:
        raise ValueError("Use limite de 1 a 50 e deslocamento de 0 a 1000000")
    return f" LIMIT {limit+1} OFFSET {offset}"


def clean(value):
    if isinstance(value, dict):
        return {key: "[PROTEGIDO]" if SENSITIVE.search(key) else clean(item) for key, item in value.items()}
    if isinstance(value, list):
        return [clean(item) for item in value]
    if isinstance(value, str) and len(value) > 12000:
        return value[:12000] + " [campo truncado]"
    return value


def order_sql(sort):
    if not sort:
        return ""
    return " ORDER BY " + ", ".join(
        "t." + identifier(name) + (" DESC" if descending else " ASC") + " NULLS LAST"
        for name, descending in sort
    )


def catalog_sql():
    relation_key = "table_schema||'.'||table_name"
    names = ",".join(literal(name) for name in sorted(ALLOWED))
    insights = ",".join(literal(name) for name in sorted(READ_VIEWS))
    columns = ",".join(
        literal(table + "." + column)
        for table, entry in READ_VIEWS.items()
        for column in entry["columns"]
    )
    return (
        "SELECT table_schema AS esquema, table_name AS tabela,"
        " json_agg(json_build_object('nome',column_name,'tipo',data_type) ORDER BY ordinal_position) AS colunas"
        f" FROM information_schema.columns WHERE {relation_key} IN ({names})"
        f" AND ({relation_key} NOT IN ({insights}) OR {relation_key}||'.'||column_name IN ({columns}))"
        " GROUP BY 1,2 ORDER BY 1,2"
    )


def sql_for(kind, params):
    if kind == "catalog":
        return catalog_sql()
    if kind == "stats":
        return (
            "SELECT current_database() AS banco,"
            " (SELECT count(*) FROM brain.contacts) AS contatos,"
            " (SELECT count(*) FROM brain.companies) AS empresas,"
            " (SELECT count(*) FROM address_book.contacts) AS contatos_agenda,"
            " (SELECT count(*) FROM kommo_import.records) AS registros_originais,"
            " (SELECT count(*) FROM kommo_import.edges) AS relacionamentos,"
            " (SELECT count(*) FROM crm_insights.leads) AS leads_crm,"
            " (SELECT count(*) FROM crm_insights.website_leads) AS leads_formulario,"
            " (SELECT count(*) FROM crm_insights.opportunities) AS oportunidades_crm,"
            " (SELECT count(*) FROM crm_insights.tasks) AS tarefas_crm,"
            " (SELECT count(*) FROM crm_insights.opportunity_history) AS eventos_historico_crm"
        )
    if kind == "contact":
        return "SELECT * FROM brain.contact_profiles WHERE id::text=" + literal(params["contact_id"])
    if kind == "company":
        return (
            "SELECT c.*, (SELECT count(*) FROM brain.contacts x WHERE x.company=c.id) AS quantidade_contatos"
            " FROM brain.companies c WHERE c.id::text=" + literal(params["company_id"])
        )
    table = {"contacts": "brain.contacts", "companies": "brain.companies"}.get(kind, params.get("table", ""))
    if not isinstance(table, str) or table not in ALLOWED:
        raise ValueError("Tabela não autorizada; consulte brain_catalog")
    page = paging(params.get("limit", 20), params.get("offset", 0))
    query = params.get("query", "")
    term = literal(query)
    predicate = "strpos(lower(to_jsonb(t)::text), lower(" + term + "))>0"
    where = " WHERE " + predicate if query else ""
    schema, name = map(identifier, table.split("."))
    if kind == "contacts":
        if query:
            where += " OR strpos(lower(coalesce(c.name,chr(32))),lower(" + term + "))>0"
        return (
            "SELECT t.*, c.name AS company_name FROM brain.contacts t LEFT JOIN brain.companies c ON c.id=t.company"
            + where + " ORDER BY t.id" + page
        )
    view = READ_VIEWS.get(table)
    if view:
        # Project first so text search cannot use source columns outside the same allow-list.
        columns = ", ".join(map(identifier, view["columns"]))
        return (
            f"SELECT t.* FROM (SELECT {columns} FROM {schema}.{name}) t"
            + where + order_sql(view["sort"]) + page
        )
    order = " ORDER BY t.id" if kind == "companies" else order_sql(RECENT_LEGACY.get(table, ()))
    return f"SELECT t.* FROM {schema}.{name} t" + where + order + page


def run_query(sql):
    # Read-only transactions use the existing unprivileged reader from the exact Brain database.
    script = (
        f"BEGIN READ ONLY; SET LOCAL ROLE {READER_ROLE}; SET LOCAL search_path=pg_catalog;"
        " SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='1s';"
        " SET LOCAL standard_conforming_strings=on;"
        f" DO $$BEGIN IF current_database()<>'{DATABASE}' OR current_user<>'{READER_ROLE}'"
        " OR current_setting('transaction_read_only')<>'on' THEN"
        " RAISE EXCEPTION 'Escopo de leitura inválido'; END IF; END$$;"
        " SELECT coalesce(json_agg(r),'[]'::json)::text FROM (" + sql + ") r; COMMIT;"
    )
    args = [
        "docker", "exec", "-i", "apito-crm-postgres", "sh", "-c",
        'exec psql -X -q -A -t -U "$POSTGRES_USER" -d ' + DATABASE + " -v ON_ERROR_STOP=1",
    ]
    result = subprocess.run(args, input=script, capture_output=True, text=True, timeout=15)
    if result.returncode:
        raise ValueError("Consulta Brain não concluída no banco autorizado")
    return json.loads(result.stdout)


def brain_read(broker, actor, kind, params):
    try:
        rows = run_query(sql_for(kind, params))
        if kind == "catalog":
            for row in rows:
                entry = READ_VIEWS.get(row["esquema"] + "." + row["tabela"])
                if entry:
                    row["descricao"] = entry["description"]
                    row["ordenacao"] = [
                        {"campo": name, "direcao": "desc" if descending else "asc"}
                        for name, descending in entry["sort"]
                    ]
        limit = params.get("limit", 20)
        paged = kind not in ("catalog", "stats", "contact", "company")
        has_more = paged and len(rows) > limit
        if paged:
            rows = rows[:limit]
        result = {"database": DATABASE, "rows": clean(rows), "has_more": has_more}
        if paged:
            offset = params.get("offset", 0)
            result.update(offset=offset, next_offset=offset+limit if has_more else None)
        if len(json.dumps(result, ensure_ascii=False).encode()) > 512000:
            raise ValueError("Resultado muito grande; reduza o limite e refine a pesquisa")
        broker.audit(actor, "brain_read", kind=kind, table=params.get("table"), rows=len(rows), state="ok")
        return result
    except Exception:
        broker.audit(actor, "brain_read", kind=kind, state="failed")
        raise
