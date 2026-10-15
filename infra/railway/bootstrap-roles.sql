-- One-time, per environment, before or after the first migration (D-RW-05). Run as the Railway Postgres
-- owner inside the Postgres container (`railway ssh --service Postgres`, see docs/deploy.md),
-- with the two passwords passed as psql variables, never stored in the repository.
-- The API and the worker then connect as these login roles, which hold only the grants of the
-- NOLOGIN group roles created by migration 0001 (D-P1-07). Migrations keep using the owner.
\set ON_ERROR_STOP on
-- The NOLOGIN groups exactly as migration 0001 creates them (it skips existing ones), so this can
-- run before the first deploy and the API can start as `tatva_api` straight away.
SELECT 'CREATE ROLE tatva_app NOLOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tatva_app') \gexec
SELECT 'CREATE ROLE tatva_admin NOLOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tatva_admin') \gexec
SELECT 'CREATE ROLE tatva_worker NOLOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tatva_worker') \gexec
SELECT format('CREATE ROLE tatva_api LOGIN PASSWORD %L IN ROLE tatva_app, tatva_admin', :'api_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tatva_api') \gexec
SELECT format('CREATE ROLE tatva_worker_svc LOGIN PASSWORD %L IN ROLE tatva_worker', :'worker_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tatva_worker_svc') \gexec
ALTER ROLE tatva_api CONNECTION LIMIT 30;
ALTER ROLE tatva_worker_svc CONNECTION LIMIT 10;
