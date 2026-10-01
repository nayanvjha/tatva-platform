The deploy step writes `api.env`, `worker.env` and `web.env` here from AWS Secrets Manager
(`DATABASE_URL` with `sslmode=require`, `SENTRY_DSN`, host names). They are gitignored and
never committed. See `apps/*/.env.example` for the variable names.
