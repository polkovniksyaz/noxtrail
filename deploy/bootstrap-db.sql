-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Copyright 2026 polkovniksyaz
-- Compose's POSTGRES_USER is a cluster administrator. The application must
-- connect through a separate ordinary role so FORCE ROW LEVEL SECURITY applies.
-- psql quotes the password as a literal; it is never printed as a SQL result.
\getenv app_password PGPASSWORD
\getenv admin_role PGUSER
BEGIN;
SELECT format('CREATE ROLE noxtrail_app LOGIN PASSWORD %L', :'app_password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'noxtrail_app')
\gexec
ALTER ROLE noxtrail_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
SELECT format('ALTER ROLE noxtrail_app PASSWORD %L', :'app_password')
\gexec
GRANT ALL ON DATABASE :"DBNAME" TO noxtrail_app;
GRANT ALL ON SCHEMA public TO noxtrail_app;
CREATE EXTENSION IF NOT EXISTS citext;

-- Upgrade an existing Compose database without dropping data. Transfer only
-- application objects in public, never system catalogs or other databases.
SELECT format('ALTER %s %I.%I OWNER TO noxtrail_app',
    CASE c.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW'
      WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END, n.nspname, c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_roles r ON r.oid = c.relowner
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'S', 'v', 'm')
  AND r.rolname = :'admin_role'
ORDER BY CASE WHEN c.relkind = 'S' THEN 1 ELSE 0 END
\gexec
SELECT format('ALTER FUNCTION %I.%I(%s) OWNER TO noxtrail_app', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid))
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
JOIN pg_roles r ON r.oid = p.proowner
WHERE n.nspname = 'public' AND r.rolname = :'admin_role'
  AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
\gexec
SELECT format('ALTER TYPE %I.%I OWNER TO noxtrail_app', n.nspname, t.typname)
FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
JOIN pg_roles r ON r.oid = t.typowner
WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd') AND r.rolname = :'admin_role'
\gexec
COMMIT;
