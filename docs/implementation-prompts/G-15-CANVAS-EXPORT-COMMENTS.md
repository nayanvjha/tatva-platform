# G-15: Canvas export, comments, versions and permissions

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-15-canvas-export-comments` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-15` |
| Depends on | G-13 (Canvas engine, `canvas_documents`, `canvas_elements`, `canvas_versions`); G-10 (project spine, `project_members`, `projectAccess`) |
| Gate | none |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: expect one migration (comments, exports, shares), one seed (settings and flags), contracts minor bump |
| Flags | `features.canvas_export`, `features.canvas_comments`, `features.canvas_sharing`; all seeded off, on for local and staging only. Check the ids do not clash with `design_exports`, `sharing` or `collections` in `packages/contracts/src/feature-flags.ts` |
| Docs to read | `docs/09_CANVAS.md` sections 5, 9, 10, 12, 13; `docs/13_BACKEND.md` sections 2, 3, 5, 8, 9; `docs/reverse-engineering/TECHNICAL_DEBT.md` rows TD-13, TD-36; the G-13 and G-10 records in `00_RUN_ORDER.md`; `docs/database/DATA_MODEL.md` sections 5 and 12; `docs/api/API_PLAN.md` sections 1 and 5; `docs/testing/TEST_STRATEGY.md` sections 3 and 7 |

## 1. Objective
A canvas owner can export a selection, a frame or a whole board as PNG, JPG or PDF; invite people with viewer, commenter or editor roles; let them leave pinned comment threads with mentions and resolve them; and save, list and restore named versions. Every export keeps "Made with AI" marks, product match labels and licence credits, and is registered as a project asset. Collaboration in this prompt is asynchronous; realtime is G-16.

## 2. Inspect first
- G-13 output: the canvas module folder and route prefix it chose, `canvas_documents`, `canvas_elements`, `canvas_versions` (if G-13 already built named versions, extend rather than duplicate), the batch-ops write path and its 409 merge rule (`09_CANVAS.md` section 9). Note: `apps/api/src/modules/canvas/` is the **Ideas "Canvas" feed** (Track C, D-TC-09, `GET /canvas/feed`); confirm G-13 did not put creative canvas routes there and record where they live.
- Plan comments to copy the pattern from: `apps/api/src/modules/plans/plan-comments.controller.ts`, `plan-comments.service.ts`, migration `packages/db/migrations/0054_plan_comments.sql` (`plan_threads`, `plan_comments`, `plan_comment_reads`).
- Shares and roles: the roles `editor`, `commenter`, `viewer` come from `packages/db/migrations/0053_plan_sharing.sql` (`plan_members`); `0065_sharing_and_projects.sql` adds named approval and view-only share links (`redesign_shares`); `0015_boards.sql` has `board_shares`. Also read `docs/database/DATA_MODEL.md` section 5 (canvas tables) and section 12 (deletion checklist); `apps/api/src/modules/plans/plan-shares.service.ts`; `apps/api/src/modules/boards/shares.service.ts`.
- Exports: `apps/api/src/modules/boards/exports.service.ts`, `apps/worker/src/jobs/board-export.ts`, `apps/worker/src/exports/board-pdf.ts`, `packages/pdf`, and the `exports` worker in `apps/worker/src/main.ts` (no `failed` handler; `ai`, `media` and `maintenance` have one near lines 500 to 540).
- AI marks: `apps/worker/src/media/ai-tag.ts`, `ai-output.ts` (tagged copy versus private master).
- Duplicate dialogs (TD-36): `apps/web/src/components/plan-studio/ExportDialog.tsx`, `apps/web/src/components/ai-workspace/ExportDialog.tsx`, `apps/web/src/components/plan-studio/share/ShareDialog.tsx`, `apps/web/src/components/ai-workspace/ShareDialog.tsx`. Check whether G-01 already merged them.
- Settings pattern for export links: `packages/db/seeds/017_a4_settings.sql` (`url_ttl_seconds`, `sweep_after_minutes`).
- Record: whether G-13 used the `/canvas/documents` prefix, whether `canvas_versions` exists, the queue choice (below), and the dialog state.

## 3. Dependencies and gates
- Stop if G-13 is not DONE. If G-10 `projectAccess` is missing, record it and use document-owner checks plus explicit `canvas_shares` only; do not invent a second role system.
- No founder gate. Notifications for mentions use the existing notification service; SMS is not used (MVP-D-018).

## 4. Tasks
1. **Queue choice.** `docs/13_BACKEND.md` section 5 proposes a new `canvas-export` queue (concurrency 1); `docs/09_CANVAS.md` section 12 says the `exports` queue. Default: new `canvas-export` queue so long PDF renders never block plan sheets. Record the choice. Whichever queue runs canvas exports must have a `failed` handler that reports to Sentry and marks the row `failed`; if you use `exports`, fix TD-13 here and mark the row closed early in the debt register.
2. **Migration.** `canvas_threads`, `canvas_comments`, `canvas_exports` exactly as sketched in `docs/database/DATA_MODEL.md` section 5 (threads anchored to `element_id` or `x, y`, `made_on_version`; exports with `format`, `scope jsonb`, status, stage, progress, `file_id`, `error_code`), plus `canvas_comment_reads` (as `plan_comment_reads`) and `canvas_shares` (token hash, role `viewer` or `commenter`, `expires_at`, `revoked_at`), which the data model does not list. Editors come from `project_members`, never from a link. Header states purpose, deletion coverage, rollback.
3. **File purpose** `canvas_export` (new enum value in its own migration file if the enum pattern needs it, as 0030 did).
4. **Contracts.** Zod schemas for threads, comments, exports, shares, versions; error codes `CANVAS_EXPORT_ACTIVE`, `CANVAS_COMMENT_NOT_ALLOWED`, `CANVAS_SHARE_REVOKED`, `CANVAS_VERSION_NOT_FOUND` (check `packages/contracts/src/errors.ts` for existing equivalents first).
5. **Export worker job** `canvas-export` (deterministic jobId `ce-{exportId}`): claim `queued` to `preparing`, load the version-pinned scene, render frames server side (reuse `@tatva/pdf` and `pdf-lib` as `board-pdf.ts` does; raster through sharp), always use the tagged AI copy, draw match labels and credit lines, check `cancelled` between frames, store the file, register a `project_assets` row of kind `export`.
6. **Client export** for a selection: Konva stage render at 1x or 2x, uploaded through `POST /files` as `canvas_export` only if the member saves it; a plain download needs no upload.
7. **Sweep** for old `canvas_exports` rows and files by `sweep_after_minutes`, on `maintenance`, as J-25's sweep does.
8. **Comments API and service**: create thread at a point or element, reply, edit own, delete own, resolve and reopen, read markers, mentions limited to project members (resolved server side by user id, never by phone).
9. **Named versions**: save, list, restore (restore writes a new version, never rewrites history), using the G-13 snapshot format.
10. **Share links and roles**: create, list, revoke; `GET` a shared canvas read-only by token; commenter links allow comments only.
11. **One export dialog and one share dialog** for the web, used by Canvas and, where cheap, by the two older callers (TD-36 part). Do not refactor Plan Studio export internals.
12. **Analytics events** `canvas_exported`, `canvas_comment_added`, `canvas_shared` in `packages/contracts/src/events.ts`.

Files likely touched (confirm in section 2; names are proposals):
- `packages/db/migrations/<next>_canvas_comments_exports.sql`; `packages/db/src/schema.ts` mirror.
- `packages/contracts/src/canvas.ts` (or the G-13 file) for thread, comment, export, share and version schemas; `errors.ts`; `events.ts`; an OpenAPI register file.
- The G-13 canvas API module: `canvas-comments.service.ts`, `canvas-exports.service.ts`, `canvas-shares.service.ts`, controllers.
- `apps/worker/src/jobs/canvas-export.ts`, `apps/worker/src/exports/canvas-pdf.ts`, `apps/worker/src/main.ts` (worker, failed handler, sweep schedule), `packages/storage/src/jobs.ts` (queue name).
- `apps/worker/src/jobs/deletion.ts` and its test.
- Web: the Canvas top bar, `ExportDialog` and `ShareDialog` in the shared primitives folder chosen by G-01, comments panel, versions panel, the shared viewer page under `apps/web/src/app/site/shared/`.

Settings added by the seed (values set at build, each with a comment on where the value came from): `features.canvas_export.url_ttl_seconds`, `features.canvas_export.sweep_after_minutes`, `canvas.export.max_pixels`, `canvas.comment.max_length` (the data model sketch says 2,000 characters), `canvas.share.default_expiry_days`, rate-limit keys for the three buckets.

## 5. Front end
- Canvas top bar: Share, Export, Versions, Comments toggle. Each shows only when its flag is on.
- Export dialog: scope (selection, frame list with checkboxes, whole board), format, scale, progress with stages, download, "Save to project". Error and retry states.
- Comments: C tool places a pin; side panel lists threads (open, resolved), each with replies and a resolve button; pins render above elements and hide in export. Touch: long press then "Comment".
- Versions panel: list with label, author, date; "Restore" opens a confirm dialog that says a new version will be made.
- Share dialog: invite project members by role; create a link (viewer or commenter), copy, revoke; "This link is private or has expired" for bad links.
- Shared viewer page on the public host: read-only canvas, comments if commenter, "Made with AI" marks visible.
- Use G-01 primitives and G-02 icons only.

## 6. Back end and database
- Routes follow `docs/api/API_PLAN.md` section 5 (prefix `/canvas/documents`; the existing `GET /canvas/feed` is unrelated and stays): `POST /canvas/documents/:id/exports`, `GET /canvas/exports/:exportId`, `POST /canvas/exports/:exportId/cancel`; `GET|POST /canvas/documents/:id/threads`, `POST /canvas/threads/:id/comments`, `PATCH|DELETE /canvas/comments/:id`, `POST /canvas/threads/:id/resolve`; `GET|POST /canvas/documents/:id/versions`, `POST /canvas/documents/:id/versions/:n/restore` (if G-13 did not already add them); `GET|POST /canvas/documents/:id/shares`, `DELETE /canvas/shares/:id`; `GET /shared/canvas/:token`. Shares are not in the API or data model plans: record them as an addition.
- Policies: member routes `@Access({realm: 'app', auth: 'session'})` plus `@WebSession()` where the web calls them, with a role check through `projectAccess` (viewer reads, commenter comments, editor edits, owner shares); shared route `auth: 'optional'` with token lookup. Use the shared policy module if G-26 has not built it yet; do not copy constants into a new file.
- Rate limits: `canvas.export.create`, `canvas.comment.write`, `canvas.share.create`, values in `settings.limits.rate`.
- Audit rows: share created and revoked, member role changed, comment deleted by an owner who is not the author.
- Deletion: J-10 deletes a member's comments (or anonymises authored comments on others' canvases, matching what J-10 does for `plan_comments`), shares and exports; J-15 purges `canvas_export` files.
- Update `apps/api/test/route-coverage.test.ts` and the OpenAPI register files.

## 7. AI or provider
None. Exports read existing AI outputs only and must keep their marks.

## 8. Security and privacy
- Share tokens stored as hashes; links expire per setting; revoked links return the same message as unknown ones.
- Signed export URLs are private, TTL from settings, `attachment` disposition.
- Comments never expose phone numbers; mentions resolve to display names only.
- A viewer link never returns element `props` that the viewer UI does not draw (no hidden notes).

## 9. Errors and edge cases
Export while another is active (409 `CANVAS_EXPORT_ACTIVE`); frame deleted after export queued (skip with note in the PDF); image file purged (draw a neutral placeholder with "Image no longer available"); comment on a deleted element (keep the thread at its last x, y); restore while another editor is saving (normal 409 merge); revoked link mid-session (viewer shows the expired message on next fetch); PDF larger than the file cap (fail with a clear reason).

## 10. Tests
- API: `apps/api/test/canvas-exports.e2e.test.ts`, `canvas-comments.e2e.test.ts`, `canvas-shares.e2e.test.ts`, `canvas-versions.e2e.test.ts` (role matrix: owner, editor, commenter, viewer, stranger). Command: `pnpm --filter @tatva/api test -- canvas-`.
- Worker: `apps/worker/src/jobs/canvas-export.test.ts` (page count equals frame count, AI mark present by pixel sample, failed handler marks the row). Command: `pnpm --filter @tatva/worker test -- canvas-export`.
- Web: Vitest for the dialogs; Playwright `apps/web/e2e/canvas-export.spec.ts`, `canvas-comments.spec.ts` against `e2e/stub-api.ts`. Command: `pnpm --filter @tatva/web e2e -- canvas-`.
- Deletion: extend the J-10 test for the new tables.
- Storage-bound API suites may not run while local SeaweedFS is broken (TD-70); record which.

## 11. Acceptance
Done when:
1. PNG, JPG and PDF exports of a selection, a frame and a whole board download and open; AI marks, match labels and credits are visible in each.
2. Every export appears as a project asset of kind `export`.
3. Owner, editor, commenter and viewer see and can do exactly what the role allows (API test matrix green).
4. Threads, replies, mentions, resolve and reopen work on web and survive reload.
5. A named version can be saved and restored; restore creates a new version.
6. The canvas export queue has a `failed` handler.
7. Screenshots of export dialog, comments panel, versions panel and share dialog at 375, 768 and 1280 px.

## 12. Out of scope
Realtime presence and cursors (G-16); phone canvas (G-17); public links that allow editing; video export of a canvas; Plan Studio export internals.

## 13. Stop-and-explain points
None expected. If the G-13 version format cannot restore without rewriting history, stop and write the options before changing it.

## 14. Reporting
Technical report, then "What happened, in plain words" per `/Volumes/Crucial/Tatva/CLAUDE.md`. Update the G-15 row in `docs/implementation-prompts/00_RUN_ORDER.md` (and TD-13, TD-36 state in the debt register if closed). Record numbers in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Merge into local `main` only; never push without the founder's explicit go-ahead, because a push to GitHub `main` is a staging deploy once CI passes.
