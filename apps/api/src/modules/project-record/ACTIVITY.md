# Project activity: the job's event log (P0.2)

Read by the Activity screen (P2.4) and Project Brain (P2.3). Backend only.

## Where the events live

`project_events` (migration 0041, kinds widened by 0115, 0117, 0120 and 0122) is the event log of a
project-record job (`projects`, the homeowner and professional of one conversation). It already had
everything an activity feed needs, so P0.2 adds **no table and no migration**:

- one row per change, written **in the same transaction** as the change itself, by the services in
  this folder (and the deletion job in `apps/worker`); never by a client;
- append-only for the API (`GRANT SELECT, INSERT` to `tatva_app`);
- `project_id`, `kind` (enum `project_event_kind`), `actor_user_id` (NULL when the system wrote it),
  `payload jsonb`, `message_id` (the chat card, when one was posted), `created_at`;
- indexed on `(project_id, created_at)`.

Other tables were checked and are not the feed: `audit_log` has no project id and holds staff and
request data (IP, user agent); notifications are per recipient, not per project; `approvals` and
`analytics_events` would duplicate or leak beyond what the two people see.

## Reading it

`GET /api/v1/projects/{id}/activity?limit=1..50&cursor=...` (`ProjectActivityQuery` /
`ProjectActivityPage` / `ProjectActivityItem` in `packages/contracts/src/project-record.ts`;
service `project-activity.service.ts`).

- Newest first, ordered by `(created_at DESC, id DESC)`. The cursor is signed, carries the
  microsecond instant (rows of one transaction share `created_at`), and is bound to the job and the
  reader's side; reused elsewhere it answers 400 `INVALID_CURSOR`.
- Authorised exactly as `GET /projects/{id}`: either of the job's two people, with the active role
  matching their side (else 403 `ROLE_REQUIRED`); anyone else, an unknown id, or the switch
  `features.project_record` off answers 404 `NOT_FOUND`. Web member session allowed (read).
- Each row is rebuilt from an allowlist per kind (`ALLOWED`, keyed by every enum value so a new kind
  fails to compile until it is classified). Free text (reasons, notes, captions), approval and file
  ids, handover line keys and plan ids are never returned. Milestone and issue titles are read live
  from `project_milestones` / `project_issues`, which both sides can already read.

## Every kind, its writer, and what each side sees

| Kind | Group | Written by (apps/api/src/modules/project-record unless noted) | Row shows | Homeowner | Professional |
|---|---|---|---|---|---|
| `project_updated` (`change: created`) | project | `ProjectRecordService.create` | fields `['created']` | yes | yes |
| `project_updated` (`fields: title, board`) | project | `ProjectRecordService.patch` | fields | yes | yes |
| `project_updated` (`fields: design`) | project | `ProjectRecordService.linkDesign` | fields, version = design version | yes | yes |
| `project_updated` (`change: estimate_filled_from_plan`) | project | `ProjectRecordService.fillFromPlan` | fields `[change]` | **no** (draft work) | yes |
| `project_updated` (`change: estimate_recalculated_from_plan`) | project | `ProjectRecordService.recalculateFromPlan` | fields `[change]` | **no** (draft work) | yes |
| `project_proposed` | estimate | `ProjectRecordService.send` (version 1) | version | yes | yes |
| `estimate_sent` | estimate | `ProjectRecordService.send` (later version, nothing agreed) | version | yes | yes |
| `change_sent` | estimate | `ProjectRecordService.send` (after an agreed version) | version | yes | yes |
| `estimate_accepted` | estimate | `ProjectRecordService.accept` | version | yes | yes |
| `change_accepted` | estimate | `ProjectRecordService.accept` (a change) | version | yes | yes |
| `estimate_declined` | estimate | `ProjectRecordService.decline` | version | yes | yes |
| `project_cancelled` | project | `ProjectRecordService.cancel`; `apps/worker/src/jobs/deletion.ts` (account closed, no actor) | cancel_code | yes | yes |
| `milestone_started` | milestone | `ProjectMilestonesService.start` | milestone | yes | yes |
| `milestone_submitted` | milestone | `ProjectMilestonesService.submit` | milestone (not the note) | yes | yes |
| `milestone_date_moved` | milestone | `ProjectMilestonesService.move` | milestone, from_date, to_date (not the reason) | yes | yes |
| `milestone_confirmed` | milestone | `ProjectMilestonesService.confirm` | milestone | yes | yes |
| `evidence_added` | milestone | `ProjectMilestonesService.addEvidence` | milestone (if any; not the caption or file) | yes | yes |
| `issue_raised` | issue | `ProjectIssuesService.raise` | issue, from/to status | yes | yes |
| `milestone_issue_raised` | issue | `ProjectIssuesService.raise` (on a submitted milestone) | milestone, issue | yes | yes |
| `issue_updated` | issue | `ProjectIssuesService.patch`, `.start` | issue, from/to | yes | yes |
| `issue_fixed` | issue | `ProjectIssuesService.fix` (raw insert) | issue, from/to (not the resolution note) | yes | yes |
| `issue_accepted` | issue | `ProjectIssuesService.accept` | issue, from/to | yes | yes |
| `issue_reopened` | issue | `ProjectIssuesService.reopen` (raw insert) | issue, from/to (not the reason) | yes | yes |
| `handover_requested` | handover | `ProjectHandoverService.request` | version, from/to job status | yes | yes |
| `handover_line_checked` | handover | `ProjectHandoverService.checkLine` | from/to line result (not the line key or note) | yes | yes |
| `handover_withdrawn` | handover | `ProjectHandoverService.withdraw` | from/to | yes | yes |
| `handover_returned` | handover | `ProjectIssuesService.raise` (homeowner snag during handover) | issue, from/to | yes | yes |
| `project_closed` | handover | `ProjectCloseService.close` | version, from/to (not the approval id) | yes | yes |

## Adding a kind

1. Add the enum value in a new additive migration and in `ProjectEventKind` (contracts).
2. Write the row in the same transaction as the change, through `ProjectRecordService.history` (no
   chat card) or `.card` (posts a `project_event` card too).
3. Classify it in `ALLOWED` in `project-activity.service.ts` (the compiler insists) and add a row to
   the table above. If the other side must not see it, filter it for that side in both
   `activityItem` and the SQL `hidden` clause, and add a unit test.

## Not covered yet (gaps for P2.3 / P2.4)

- The reference Activity screen (026) also shows plan versions saved, comments and people joining.
  Those belong to the homeowner's **home project** (`/home-projects/{id}`), not to a job, and have no
  rows in `project_events`. A home-project feed would read the jobs hanging from it
  (`projects.home_project_id`) through this service, filtered to jobs the reader is a party to, plus
  sources of its own; not built here.
- Chat messages are not events; they stay in the conversation.
