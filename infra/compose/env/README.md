The deploy step writes `api.env`, `worker.env`, `web.env` and `migrate.env` (the migration
owner's `DATABASE_URL`, used only by the one-off `migrate` and `seed` services) here from AWS Secrets Manager
(`DATABASE_URL` with `sslmode=require`, `SENTRY_DSN`, host names). They are gitignored and
never committed. See `apps/*/.env.example` for the variable names.
