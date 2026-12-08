-- 0126 MVP-T11: the API reads its own migration level. GET /api/v1/version shows the newest row of
-- the migrator's ledger, `schema_migrations` (created by packages/db/src/migrator.ts before any
-- migration runs), so anyone can see which schema level staging or production has. The API logs in
-- as `tatva_api` (groups tatva_app and tatva_admin), which had no grant on the ledger. This grants
-- SELECT only, to tatva_app: no INSERT, UPDATE or DELETE, so only the migrator still writes it. The
-- rows are file versions, names, checksums and times: nothing personal and nothing secret.
--
-- Rollback (forward-only migrator; a later migration would): REVOKE SELECT ON schema_migrations FROM tatva_app;
-- The route then answers with migration null instead of failing.

GRANT SELECT ON schema_migrations TO tatva_app;
