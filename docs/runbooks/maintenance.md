# Runbook: maintenance mode and settings

**Status: for founder review.** Source: D-P14-07, 08 row 42. Owner: Super admin.

## Maintenance mode

Use it when the app must stop taking changes, for example during a database repair.

1. Open **Today**. Super admins see the maintenance control.
2. Choose **Turn on**, write the reason (at least 10 characters) and confirm. Within 60 seconds both phone apps show the maintenance screen and the console shows a banner to every staff member.
3. When the work is done, turn it **off** with a reason. The apps return on their next check.

The same switch by command:

```
railway ssh --service api -- node dist/cli/settings.js get --by <your email> --key maintenance
railway ssh --service api -- node dist/cli/settings.js set --by <your email> --key maintenance --value '{"enabled":true,"message_key":null,"starts_at":null,"ends_at":null}' --reason "<at least 10 characters>"
```

## Other settings

Read any setting (Ops, Super admin):

```
railway ssh --service api -- node dist/cli/settings.js get --by <your email> [--key moderation.sla_hours]
```

Change one (Super admin; the value is checked before it is saved; AI settings are changed in the console's AI screen instead):

```
railway ssh --service api -- node dist/cli/settings.js set --by <your email> --key <key> --value '<JSON>' --reason "<text>"
```

Limits, the verification standard, the deletion grace period and maintenance need a reason of at least 10 characters. Running servers pick up a change within 60 seconds.

## Checking what staff did

Super admin only:

```
railway ssh --service api -- node dist/cli/audit.js --by <your email> --reason "<text>" [--action user.suspend] [--from 2026-11-01T00:00:00Z] [--limit 50]
```

Your own query is recorded too.
