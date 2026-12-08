#!/usr/bin/env python3
"""Validate and install the CRM read-only catalog in the existing VPS MCP broker."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import os
from pathlib import Path
import stat
import tempfile

TARGET = Path("/opt/vps-mcp/brain_tools.py")
ROOT = Path(__file__).resolve().parent
BASELINE = "159845e2aeb6d33445f17fc5ebd0e0a05e52d0e49b36a0c48348ebc4863b12e2"
IMPORT = "from brain_insights_catalog import DATABASE, READ_VIEWS, READER_ROLE"
PROTECTED_SCHEMAS = ("crm", "crm_auth", "crm_developer", "crm_fiscal")


def digest(content):
    return sha256(content).hexdigest()


def candidate():
    manifest = (ROOT / "brain_insights_catalog.py").read_text(encoding="utf-8-sig")
    module = (ROOT / "brain_tools.py").read_text(encoding="utf-8-sig")
    if module.count(IMPORT) != 1:
        raise ValueError("O ponto de composição do catálogo mudou")
    text = module.replace(IMPORT, manifest.rstrip())
    compiled = compile(text, str(TARGET), "exec")
    namespace = {}
    exec(compiled, namespace)
    return text.encode("utf-8"), namespace


def current():
    if not TARGET.is_file() or TARGET.is_symlink():
        raise ValueError("O módulo esperado não é um arquivo regular")
    info = TARGET.stat()
    if info.st_uid != 0 or info.st_mode & (stat.S_IWGRP | stat.S_IWOTH):
        raise ValueError("O módulo atual precisa pertencer a root e não permitir escrita de terceiros")
    return TARGET.read_bytes(), info


def validate_database(code):
    run_query = code["run_query"]
    views = code["READ_VIEWS"]
    roles = run_query(
        "SELECT rolsuper, rolcreaterole, rolcreatedb, rolcanlogin, rolbypassrls"
        " FROM pg_roles WHERE rolname=current_user"
    )
    if len(roles) != 1 or any(roles[0].values()):
        raise ValueError("O papel de consulta não tem os privilégios esperados")
    protected = ",".join(code["literal"](name) for name in PROTECTED_SCHEMAS)
    forbidden = run_query(
        "SELECT EXISTS (SELECT FROM pg_namespace WHERE nspname IN (" + protected + ")"
        " AND has_schema_privilege(current_user,oid,'USAGE,CREATE')) AS schema_allowed,"
        " EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace"
        " WHERE n.nspname IN (" + protected + ") AND c.relkind IN ('r','p','v','m','f')"
        " AND has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE')) AS table_allowed"
    )
    if len(forbidden) != 1 or any(forbidden[0].values()):
        raise ValueError("O leitor tem acesso indevido a schemas ou tabelas internas")

    catalog = run_query(code["sql_for"]("catalog", {}))
    available = {row["esquema"] + "." + row["tabela"]: {column["nome"] for column in row["colunas"]}
                 for row in catalog}
    missing = [name for name, view in views.items() if available.get(name) != set(view["columns"])]
    if missing:
        raise ValueError("Confira a projeção e as migrações das views: " + ", ".join(missing))
    queries = []
    for name in views:
        sql = code["sql_for"]("information", {"table": name, "limit": 1})
        queries.append(f"SELECT {code['literal'](name)} AS view_name, count(*) AS sampled FROM ({sql}) tested")
    if len(run_query(" UNION ALL ".join(queries))) != len(views):
        raise ValueError("Não foi possível consultar todas as views autorizadas")
    return len(catalog), len(views)


def atomic_install(payload, info):
    descriptor, temporary = tempfile.mkstemp(prefix=".crm-insights-", dir=TARGET.parent)
    try:
        with os.fdopen(descriptor, "wb") as output:
            output.write(payload)
            os.fchown(output.fileno(), info.st_uid, info.st_gid)
            os.fchmod(output.fileno(), stat.S_IMODE(info.st_mode))
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, TARGET)
    finally:
        Path(temporary).unlink(missing_ok=True)


def backup(content):
    date = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    name = f"{TARGET.name}.pre-crm-insights-{date}-{os.getpid()}.bak"
    path = TARGET.with_name(name)
    descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "wb") as output:
        output.write(content)
        output.flush()
        os.fsync(output.fileno())
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--check", action="store_true", help="Valida a mudança sem instalar")
    action.add_argument("--apply", action="store_true", help="Instala o módulo sem reiniciar serviços")
    action.add_argument("--rollback", type=Path, metavar="BACKUP", help="Restaura o módulo original validado")
    args = parser.parse_args()
    if os.geteuid() != 0:
        raise ValueError("Use o acesso administrativo autorizado na VPS")

    replacement, code = candidate()
    installed, info = current()
    current_hash = digest(installed)
    replacement_hash = digest(replacement)
    if current_hash not in {BASELINE, replacement_hash}:
        raise ValueError("O conteúdo do broker mudou. Confira o arquivo atual antes de substituir")
    if args.rollback:
        previous = args.rollback.resolve(strict=True)
        if (previous.parent != TARGET.parent or not previous.name.startswith(TARGET.name + ".pre-crm-insights-")
                or not previous.name.endswith(".bak")):
            raise ValueError("Informe um backup criado pelo instalador no diretório do broker")
        payload = previous.read_bytes()
        if digest(payload) != BASELINE:
            raise ValueError("O backup não corresponde ao módulo original previsto")
        atomic_install(payload, info)
        print("Módulo original restaurado. Reinicie apenas vps-mcp-broker.service.")
        return

    total, new = validate_database(code)
    print(f"Banco e papel verificados. Catálogo com {total} tabelas ou views; {new} projeções verificadas.")
    if args.check or current_hash == replacement_hash:
        return
    if digest(TARGET.read_bytes()) != current_hash:
        raise ValueError("O arquivo atual mudou durante a validação")
    previous = backup(installed)
    atomic_install(replacement, info)
    print("Backup:", previous)
    print("Módulo instalado. Reinicie apenas vps-mcp-broker.service.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError) as error:
        raise SystemExit(str(error)) from None
