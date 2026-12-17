BEGIN;
CREATE TABLE IF NOT EXISTS crm.whatsapp_folders(
 id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 owner_name text NOT NULL,
 name text NOT NULL CHECK(length(btrim(name)) between 1 and 60),
 members integer[] NOT NULL DEFAULT '{}',
 revision integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_folder_name ON crm.whatsapp_folders(owner_name,lower(name));
REVOKE ALL ON crm.whatsapp_folders FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON crm.whatsapp_folders TO brain_crm;
COMMIT;
