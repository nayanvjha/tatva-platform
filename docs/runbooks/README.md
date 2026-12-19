# Operations runbooks

**Status: for founder review (P14 7.10, P14.7-3).** Written from `TATVA-DOCS/14-MVP-DEFINITION/12-TATVA-MVP-ADMIN.md` §4 (SOPs) and §8.2, and from the console and CLI as built in Part 7. Nothing here is approved policy until the founder signs it off; items marked **[PROPOSED]** come from the spec's own proposals and still need a decision.

These are for the person running Tatva day to day, not for a developer. Each step names the console screen to open, or the exact command to type.

| Runbook | Covers | Owner |
|---|---|---|
| [release.md](release.md) | Releasing to production: go or no-go list, release steps, rollback, the first 48 hours (draft, MVP-T56, 10 Dec 2026; backup steps wait on MVP-T31 and G4; staging dry run not done) | Developer, founder |
| [professional-onboarding.md](professional-onboarding.md) | Bringing one professional from "agreed to join" to verified: the app steps, portfolio photo help, the console steps (added MVP-T27, 10 Dec 2026; documents section waits on G3) | Ops |
| [verification.md](verification.md) | Checking a professional's documents and deciding the case | Ops |
| [moderation.md](moderation.md) | The reports queue, held images, copyright, possibly illegal content | Ops, Support |
| [suspension.md](suspension.md) | Suspending and reinstating an account, publishing suspension, appeals | Ops |
| [data-requests.md](data-requests.md) | Deletion requests, exceptions, legal holds, restoring an account in its grace period | Ops, Super admin |
| [support.md](support.md) | Answering the support inbox, finding a member, forced sign-out | Support |
| [maintenance.md](maintenance.md) | Turning maintenance mode on and off, reading and changing settings | Super admin |
| [studio-curation.md](studio-curation.md) | Studio designs and categories, the content library, rights, takedown of library images, the switch-on gates (added TC3.7, 6 Nov 2026) | Ops, Super admin |
| [security-review.md](security-review.md) | The Track C security review: each item with its test and result, and the accepted risks awaiting initials (added TC14.4, 6 Nov 2026) | Founder, developer |
| [geometry-executor.md](geometry-executor.md) | 3D preview jobs, the Manifold engine, Tatva AI furniture part proposals and the monthly Tatva AI limit: the switches, signals, prepared alerts, checksum mismatch, engine bump and rollback (added AHS-P11.3, 13 Dec 2026; alerts not created) | Ops, developer |

## Before you start

- **The console.** Staging: `https://edge-admin-staging-990c.up.railway.app`. Production: `https://admin.tatvaenvironment.com` (D-RW-15). You sign in with your email, your password and the six-digit code from your authenticator app. The console signs you out after a period without activity and warns you first.
- **Your role.** Ops, Support or Super admin. A button you may not use is shown greyed out with the reason. Super admin can do everything Ops can.
- **Reasons.** Every look at private data and every change asks for a reason. Write something a colleague could check later, for example "Support ticket 1482" or "Report 77, abusive messages". Destructive actions (suspend, maintenance on, legal hold) need at least 10 characters. Every reason is kept in the audit log, which nobody can edit or delete.
- **Commands.** A few jobs have no screen yet. They run as commands in the `api` service through the Railway command line on your own laptop:

  ```
  railway ssh --service api -- node dist/cli/<command>.js ... --by <your staff email>
  ```

  You need the Railway command line signed in to the Tatva project, the `staging` environment linked, and an SSH key on your Railway account (D-P6-116). A command prints a plain result. A refusal prints `CODE: message` and changes nothing.
- **Never** ask a member for their sign-in code, a password or an ID number, and never change an account because an email asked you to.

G-26 (26 Nov 2026) added: `queue-failure.md`, `provider-outage.md`, `key-rotation.md` (the staging Anthropic key expires 20 Dec 2026), `storage-restore.md`, and `pre-merge-checklist.md` (while CI is off).

AHS-P11.3 (13 Dec 2026) added `geometry-executor.md` and `sql/ahs-health.sql` (the AHS health numbers for staff without the console), and AHS sections in `queue-failure.md`, `provider-outage.md` and `security-review.md`.
