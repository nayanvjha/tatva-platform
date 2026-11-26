# Runbook: restoring the database or stored files

Written for G-26 (26 Nov 2026). The Railway Postgres point-in-time recovery state and the Valkey persistence policy must be read from the Railway dashboard by the founder (TD-64); they are not recorded here as facts.

## Database (local drill, done the same way on a copy)
1. Take a dump: `pg_dump --format=custom --no-owner "$DATABASE_URL" > tatva.dump`.
2. Create an empty database and restore: `createdb tatva_restore && pg_restore --no-owner --dbname=tatva_restore tatva.dump`.
3. Point a local API at it (`DATABASE_URL=postgres://.../tatva_restore`) and run `node packages/db/dist/cli.js migrate`: it must report every migration as already applied.
4. Spot-check counts: users, home_projects, ai_runs, files.
5. On Railway, prefer the Postgres service's own backups or point-in-time restore into a new service, then switch `DATABASE_URL` only after the checks pass.

## Stored files
- Files are in the S3-compatible bucket; the database holds only keys. A restored database points at files by key, so restore the bucket from its own versioning or backup first, then the database.
- Never make a private bucket public to "test" a restore.
