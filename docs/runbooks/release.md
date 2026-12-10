# Runbook: production release

**Status: draft for founder review (MVP-T56, 10 Dec 2026). Not yet dry-run on staging.** Owner: the developer on duty, with the founder's go-ahead. Items marked **[PROPOSED]** still need a decision. The backup and restore steps are placeholders until MVP-T31 and gate G4 (a production database plan with backups, D-SB-03) are done.

This is the one page that says how to release Tatva to production, how to undo a release, and what to watch for the first 48 hours. It ties together [deploy.md](../deploy.md) (how the services are built and deployed), [pre-merge-checklist.md](pre-merge-checklist.md), [maintenance.md](maintenance.md), [provider-outage.md](provider-outage.md), [queue-failure.md](queue-failure.md), [key-rotation.md](key-rotation.md) and [storage-restore.md](storage-restore.md).

## What "a release" is today

- **Server and web.** Production deploys from `main`: a merged pull request starts a Railway deploy of `api`, `worker`, `web` and the edge. Confirm the deploy source in Railway (production service settings, "Source") before each release, because D-RW-06 records it and `deploy.md` still describes a `production` branch as PROPOSED.
- **Database.** The `api` pre-deploy command migrates, creates the login roles and seeds. If it fails, the deploy stops and the previous release keeps serving. Migrations are expand-only: a release adds tables and columns and never drops or renames in the same release, so the previous release still runs against the new schema.
- **Phone app.** Store builds come from the EAS `production` profile (channel `production`). Small JavaScript changes can ship as an over-the-air (OTA) update on the `production` channel. Every installed version must stay reachable by push (FCM and APNs).
- **Switches.** New features ship switched off in production and are turned on separately (`docs/feature-switches.md`). Turning a switch on is a release decision of its own.

`GET /api/v1/version` on each edge host answers the deployed commit and the latest migration, for example `{"commit":"553da6b…","migration":{"version":"0127",…}}`. It is the check used at every step below.

- Staging: `https://edge-staging-32ac.up.railway.app/api/v1/version`
- Production: `https://edge-production-3bc2733e.up.railway.app/api/v1/version`

## 1. Go or no-go

Checks C1 to C10 below are this runbook's own numbers, not the founder gates G1 to G8. Answer every line with evidence (a link, a command result, a screenshot). Any "no" on a mandatory line means **No-go**, whatever the date. Record the answers in the release record (section 6).

| # | Mandatory check | How to check |
|---|---|---|
| C1 | The founder has said yes to this release, in writing | Message or note with the date |
| C2 | Every pull request in the release has all CI checks green (`ci` and `images`) | The PR pages |
| C3 | Staging runs the exact commit being released, and staging and production differ only by that release | `/api/v1/version` on both hosts |
| C4 | The staging smoke passed on that commit: sign-in, home, a project, a message, the console Today page | [PROPOSED] the steps in section 2.3, run on staging |
| C5 | The migration list is reviewed: every new migration is additive and states its reverse steps in a comment | `git diff --stat <production commit>..<release commit> -- packages/db/migrations` |
| C6 | **Backup taken and confirmed before the release** | **PENDING MVP-T31 and gate G4** (the production backup plan). Until G4 is recorded, a release with a migration is **No-go**. **[PROPOSED]** The founder may accept the risk in writing for one named release |
| C7 | No open severity-1 defect; any severity-2 has a written workaround | The defect list |
| C8 | Switch changes in this release are listed, each with its owner and its "off" step | `docs/feature-switches.md` and the console Feature status page |
| C9 | Keys used by the release are present and not about to expire | The console Tatva AI settings page (shows "Set up" or "Not set up", never a value); [key-rotation.md](key-rotation.md) for dates |
| C10 | Someone can watch production for the next 2 hours, and the founder is reachable | Named person and phone |

Phone releases add: the store build or OTA update was installed and walked on the founder's iPhone (TestFlight) and the low-end Android phone. Never on a laptop simulator.

## 2. Release steps

### 2.1 Before

1. Read `/api/v1/version` on production and write the commit and migration down. This is the **rollback target**.
2. Take and confirm the backup. **PENDING MVP-T31 and G4**: the steps go here once the production database has a backup plan. Until then see C6.
3. Tell the team the release window. **[PROPOSED]** Release between 10:00 and 16:00 IST on a working day, never on a Friday evening or before a holiday.

### 2.2 Deploy

1. Merge the pull request on GitHub (`gh pr merge <n> --merge`). Never force-push `main`.
2. Watch the Railway deploys for `api`, `worker` and `web` in the production environment. The `api` pre-deploy (migrate, roles, seed) must finish; if it fails, nothing changed for members: stop here and read its log.
3. When the deploys are live, read `/api/v1/version` on production until it shows the new commit and, if the release had one, the new migration.

### 2.3 Check (smoke)

On production, read-only where possible:

1. `GET /api/v1/health/ready` answers 200.
2. `GET /api/v1/app/features` answers and every switch is in the state the release planned.
3. The website home page and one public profile open.
4. The console signs in and **Today** loads.
5. **[PROPOSED]** A staff test account signs in on the phone and opens Home.
6. For a phone OTA update: the EAS dashboard shows the update on the `production` channel, and a test phone shows the change after the app is opened twice (an update downloads on one open and applies on the next).

If any check fails, go to section 3.

## 3. Rollback

Decide fast: if a smoke check fails or members are hurt, roll back first and investigate after. Tell the founder at once.

### 3.1 Server and web (most releases)

1. In Railway, production environment, open each changed service's **Deployments** and **Redeploy** the previous successful deployment (the rollback target from 2.1). Do `api` and `worker` together.
2. Or revert in code: `git revert -m 1 <merge commit>` on a new branch, open a PR, merge it when CI is green. This is slower but keeps `main` and production the same.
3. Read `/api/v1/version` until it shows the rollback target commit.

### 3.2 A migration

- Do **not** edit or delete a merged migration, and never drop a table to roll back.
- Because migrations are expand-only, the previous release runs against the new schema. Roll the code back (3.1) and leave the schema.
- If data itself is wrong, fix it forward with a new corrective migration in a new PR.
- **Restore from backup is the last resort**, only after the founder approves, into a scratch project first. **PENDING MVP-T31 and G4**: the restore steps go here. Today, see [storage-restore.md](storage-restore.md) for files and the "Restore" section of [deploy.md](../deploy.md).

### 3.3 A switch

Turn the switch off in the console (Feature status or settings) or as `docs/feature-switches.md` says for that switch. Most feature rollbacks need no deploy.

### 3.4 Phone

- OTA update: republish the previous update on the `production` channel in EAS (EAS dashboard, Updates, or `eas update:republish`). Check on a test phone that the change is gone after two opens.
- Store build: you cannot pull a version from phones. Ship a fixed build, or turn the feature off with its switch.

### 3.5 When members are affected and the fix is not quick

Turn on maintenance mode ([maintenance.md](maintenance.md)). Both apps show the maintenance screen within 60 seconds.

## 4. The first 48 hours

| When | Look at | Act when |
|---|---|---|
| First 2 hours, every 15 minutes | Sentry new issues (api and worker today; web and phone once MVP-T30 is done); Railway service health and restarts; `/api/v1/health/ready` | A new error type repeats, a service restarts, or health fails: section 3 |
| First 2 hours | Console **Queues** and the failed-jobs list | Failed jobs grow: [queue-failure.md](queue-failure.md) |
| Hours 2 to 24, every 2 hours in working hours | Same as above, plus the support inbox and the console Reports | Members report the same problem twice: open a defect, decide on rollback |
| Day 1 and day 2, once each | The console Tatva AI spend and Feature status pages; verification queue age on **Today** | Tatva AI spend jumps or a provider fails: [provider-outage.md](provider-outage.md) |
| Day 2 end | Write the release record's "after 48 hours" line | |

**[PROPOSED]** Severity: 1 = members cannot sign in, lose data or see someone else's data (roll back now); 2 = a main journey is broken with no workaround (roll back or fix within the day); 3 = everything else (normal fix).

## 5. Staging dry run

This runbook counts as tested only after one full dry run on staging: sections 1 to 3, including a redeploy of the previous deployment and a switch turned off and on, with the times written down. **Not done yet**: the dry run waits on the backup steps (MVP-T31, G4) so that it covers them too.

## 6. Release record

Keep one entry per release in the execution checkpoints folder (outside this repository):

- date and time, who released, the founder's yes;
- release commit and migration; rollback target commit and migration;
- each go or no-go line with its evidence;
- smoke result; any rollback, with the reason and the time it took;
- the line after 48 hours: quiet, or what happened.
