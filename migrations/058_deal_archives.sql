BEGIN;

-- A remoção do funil preserva o negócio original e todo o histórico vinculado.
-- O primeiro pedido registra a identidade da sessão e a etapa, mesmo com reenvio.
CREATE TABLE IF NOT EXISTS crm.deal_archives (
  deal_id integer PRIMARY KEY REFERENCES crm.deals(id) ON DELETE RESTRICT,
  stage text NOT NULL,
  archived_by text NOT NULL CHECK (btrim(archived_by) <> ''),
  archived_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON crm.deal_archives FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='brain_crm') THEN
    GRANT SELECT, INSERT ON crm.deal_archives TO brain_crm;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='brain_owner') THEN
    GRANT SELECT ON crm.deal_archives TO brain_owner;
  END IF;
END $$;
COMMIT;
