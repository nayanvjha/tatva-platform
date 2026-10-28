# Runbook: deletion and data requests

**Status: for founder review.** Source: 12 §4.8, §4.9; 08 §4.7.2. Owners: Ops; Super admin for cancellations, legal holds and manual completion.

These have no console screen yet. Every step is a command (see [README.md](README.md) for how to run them).

## How deletion works

The member asks in the app and confirms with a code. The account then waits for the grace period (`deletion.grace_days`). During it they can cancel by signing in. When it ends, the deletion job erases the account. It stops and records an **exception** instead when a report naming the member is still open, or when a legal hold is in place.

## Daily: look for exceptions

```
railway ssh --service api -- node dist/cli/data.js list --by <your email> --view exceptions
```

Other views: `in_grace` (waiting), `due` (should have run). Nothing about who asked is printed, only request ids, ages and states.

## Resolving

```
railway ssh --service api -- node dist/cli/data.js resolve --by <your email> --id <request id> --resolution <resolution> --reason "<text>"
```

| Resolution | When | Who | Reason |
|---|---|---|---|
| `resume` | The report that caused the exception is decided | Ops; a legal hold only by Super admin | any |
| `legal_hold` | Counsel advises keeping the data | Super admin on a pending request; Ops may keep an existing hold | at least 10 characters |
| `cancelled` | The deletion must not happen (the member is told) | Super admin | at least 10 characters |
| `completed_manually` | The erasure was finished by hand after a failure | Super admin | at least 10 characters |

**[PROPOSED]** Review every legal hold again after 7 days.

## Restoring an account in its grace period

When a member asks support to undo a deletion and cannot sign in to cancel it themselves:

```
railway ssh --service api -- node dist/cli/data.js restore --by <your email> --user <user id> --reason "<text>"
```

Support, Ops or Super admin. Only inside the grace period.

## Data export

Not built in this release (SC-25). Answer such requests through support and tell the founder.
