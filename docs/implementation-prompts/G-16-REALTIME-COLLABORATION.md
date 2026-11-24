# G-16: Realtime collaboration on the Canvas

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-16-realtime-collaboration` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-16` |
| Depends on | G-15 (roles, shares, comments, versions on the Canvas) |
| Gate | **D-G-06**: a new always-on realtime service with a running cost. The founder must approve it, in chat, and the approval must be recorded in `docs/00_MASTER_PLAN.md` section 8 |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: expect one migration (`ydoc_state`, tickets if stored), one seed (settings, flag), contracts minor bump |
| Flags | `features.canvas_realtime`, seeded off, on for local and staging only (staging only after the service is deployed with the founder's go-ahead) |
| Docs to read | `docs/09_CANVAS.md` sections 9, 10, 11; `docs/13_BACKEND.md` sections 1, 6; `docs/reverse-engineering/TECHNICAL_DEBT.md` TD-11; `docs/deploy.md` (service table, variables); G-13 and G-15 records; `docs/database/DATA_MODEL.md` section 5 (`ydoc_state`); `docs/api/API_PLAN.md` section 5 (`POST /realtime/tickets`); `docs/testing/TEST_STRATEGY.md` section 3 (G-16 row); `docs/15_QA_DEPLOYMENT.md` section 2 |

## 1. Objective
Two or more people editing one canvas see each other's changes, cursors and selections live, without a refresh and without the conflict dialog for ordinary edits. Postgres stays the durable store; the realtime service only relays and persists through the same write path the API uses. When the service is down, the canvas falls back to the G-15 save and merge path with a visible note.

## 2. Inspect first
- `docs/00_MASTER_PLAN.md` section 8 row D-G-06: is approval recorded, with what cost ceiling and host? If not, go to section 3 now.
- The G-13 canvas write path: batch ops, `base_version`, field-level merge, where element rows are written (service file and function). The realtime service must call this code, not a copy.
- `packages/core`: the canvas scene model and reducers from G-13 (element shape, fractional `z`, parent ids).
- Session and ticket patterns: `apps/api/src/modules/auth/session.service.ts`, `apps/api/src/common/access/access.guard.ts`.
- Deploy: `docs/deploy.md`, `infra/compose/Dockerfile.node`, `infra/railway/Caddyfile` (WebSocket upgrade through the edge; `/api/*` goes to the API today).
- Polling hooks to retire later: `apps/web/src/components/ai-workspace/useWorkspaceProject.ts`, `apps/mobile/src/lib/use-polling.ts` (TD-11); G-12 may have added a shared job-status hook.
- Licences of Yjs, Hocuspocus and y-protocols at the versions you would install (record each licence as read from the package, not from memory).
- Record: approval state, write-path function names, edge WebSocket support, licences.

## 3. Dependencies and gates
- **If D-G-06 is not recorded as approved: skip the whole prompt and list it** in `00_RUN_ORDER.md` sections 2 and 3. Write no service code, no ticket route and no client code (rule 6: no placeholder features). The canvas keeps working through G-15.
- If approved: build and test everything locally and in CI-style local runs. **Creating the Railway service, setting its variables and routing the edge to it is a separate step that needs the founder's explicit go-ahead in chat** (stop-and-explain point, section 13).
- Stop if G-15 is not DONE.

## 4. Tasks
1. **Service app** `apps/realtime` (Node, TypeScript, same lint and typecheck setup as `apps/worker`): Hocuspocus server with Yjs, one document per canvas id, `/healthz` endpoint, pino logs, Sentry with the same scrubbing as the worker.
2. **Document mapping** in `packages/core`: a pure function pair `sceneToYDoc` and `yDocChangesToOps` that maps a `Y.Map` of elements keyed by element id to the G-13 batch ops. Tested without a network.
3. **Authentication**: `POST /api/v1/realtime/tickets` on the API returns a short-lived signed ticket bound to user id, canvas id and role. The service verifies the ticket signature (shared secret in an env variable, never sent to clients) in `onAuthenticate`; it never reads member sessions itself.
4. **Authorisation per message**: viewers and commenters are read-only in the service (`readOnly` connection flag); edits from them are dropped and logged.
5. **Persistence**: on debounced store, the service applies ops through the G-13 write path (an internal library call or an internal API route with service authentication) inside one transaction, bumps `version`, and stores `canvas_documents.ydoc_state bytea` for fast load. On load, it builds the Y.Doc from `ydoc_state` if its version matches, otherwise from `canvas_elements`.
6. **Presence** via Yjs awareness: display name, a colour from tokens, cursor position, selection ids. Nothing else.
7. **Client** (web Canvas): connect when the flag is on and a ticket is issued; apply remote updates to the in-memory scene; show avatars, cursors and selection outlines; undo stays per user (Yjs `UndoManager` scoped to local origin).
8. **Fallback**: if the socket fails to connect or drops for longer than a setting, show "Live editing paused. Your changes still save." and use the G-15 save path; reconnect with backoff.
9. **Comments push** (optional, only if cheap): broadcast a "threads changed" signal so clients refetch comments instead of polling.
10. **Local run**: add the service to `infra/local` scripts or a dev command (`pnpm --filter @tatva/realtime dev`).
11. **Measure**: memory per open document and per connection, message sizes, reconnect time, on local; record figures as measured, not targets.

Files likely touched (confirm in section 2; names are proposals):
- New `apps/realtime/` (`package.json`, `src/server.ts`, `src/auth.ts`, `src/persist.ts`, `src/health.ts`, tests, `.env.example` with variable names only).
- `packages/core/src/canvas/ydoc-map.ts` and test.
- `apps/api/src/modules/realtime/` (ticket controller and service), contracts `realtime.ts`, OpenAPI register.
- `packages/db/migrations/<next>_canvas_ydoc_state.sql`; `schema.ts` mirror.
- Web Canvas: a `useRealtimeCanvas` hook, presence layer, status chip.
- `infra/local/` dev script, `infra/railway/Caddyfile` (prepared, not deployed), `docs/deploy.md` (service row marked "proposed, not created").

Settings (values from local measurement, written with a comment): `realtime.ticket_ttl_seconds`, `realtime.idle_disconnect_seconds`, `realtime.max_message_bytes`, `realtime.max_connections_per_document`, `realtime.fallback_after_seconds`.

## 5. Front end
- Avatars row in the canvas top bar (up to a few faces, then "+n"); hover shows the name and role.
- Remote cursors with name tags; selection outlines in the person's colour; a person editing text shows a caret.
- Status chip: "Live", "Reconnecting", "Live editing paused" (each with icon and words, never colour alone).
- Viewers see live changes but no edit tools.
- Screens at 375, 768, 1280 px. Touch: no cursors on touch devices; selections still shown.

## 6. Back end and database
- Migration: `canvas_documents.ydoc_state bytea`, `ydoc_version int`. No second schema for elements.
- Route: `POST /api/v1/realtime/tickets` with `@Access({realm: 'app', auth: 'session'})` and `@WebSession()`, role checked through `projectAccess`; `@RateLimit` bucket `realtime.ticket.create`.
- Settings: ticket lifetime, idle disconnect, max message bytes, max connections per document; values set at build from measurement and written in the seed with a comment saying so.
- Deletion: `ydoc_state` lives on `canvas_documents`, so J-10 coverage is inherited; confirm in the J-10 test.
- Deploy files prepared but not applied: a Dockerfile target or reuse of `Dockerfile.node`, a Caddy route for the WebSocket path, variable names listed in `docs/deploy.md`.

## 7. AI or provider
None. No outside vendor: the service is self-hosted under D-G-06.

## 8. Security and privacy
- Tickets: short TTL, single canvas, role inside the signature; replay after expiry refused.
- The service holds only the canvas document and presence; no phone numbers, no emails.
- Origin check on the WebSocket upgrade against `PUBLIC_ORIGINS`.
- Message size cap and per-connection rate cap; oversize messages close the connection with a logged reason.
- Revoking a share or removing a project member disconnects that person within the ticket lifetime (record the measured delay).

## 9. Errors and edge cases
Service down at load (fallback path); two people move the same element (Yjs last writer per field; no dialog); one person offline for a long time then reconnects (Yjs merge; if the server version moved past a restore, the client reloads from the server and keeps local unsynced ops as a new version); document deleted while open (close with "This canvas was deleted"); ticket expired mid-session (silent refresh); role downgraded mid-session (reconnect read-only).

## 10. Tests
- Core: `packages/core/src/canvas/ydoc-map.test.ts` (round trip scene to Y.Doc to ops; concurrent edits converge). `pnpm --filter @tatva/core test -- ydoc`.
- Realtime: `apps/realtime/src/*.test.ts` with two in-process clients: auth refused without ticket, viewer edit dropped, persistence writes rows through the shared write path. `pnpm --filter @tatva/realtime test`.
- API: `apps/api/test/realtime-tickets.e2e.test.ts` (role matrix, expiry). `pnpm --filter @tatva/api test -- realtime`.
- Web: Playwright `apps/web/e2e/canvas-realtime.spec.ts` with two browser contexts against a local service (skipped with a recorded reason if the stub API setup cannot host it).
- Route coverage, rate-limit coverage and OpenAPI updated.

## 11. Acceptance
Done when (local, or staging after the founder's go-ahead):
1. Two browsers on one canvas see each other's edits, cursors and selections without refresh.
2. Killing the service shows "Live editing paused" and edits still save through G-15; restarting it resumes live mode.
3. A viewer cannot change anything, proven by the service test and the e2e.
4. Element rows in Postgres match the live document after a session (compare test).
5. Measured memory and message figures are written in the record.
6. Screenshots at 375, 768 and 1280 px.

## 12. Out of scope
Phone realtime (G-17 may add it later); voice or video calls; realtime for Plan Studio; push of AI job status beyond the optional comments signal.

## 13. Stop-and-explain points
- **Before deploying**: creating the Railway service, its variables, its edge route and any plan upgrade needs the founder's approval of D-G-06 and an explicit go-ahead in chat. Write a short note first: what runs, measured memory, the hosting plan it needs, and how to turn it off.
- If the G-13 write path cannot be shared with the service without a second copy of the schema, stop and write the options.

## 14. Reporting
Technical report, then "What happened, in plain words" per `/Volumes/Crucial/Tatva/CLAUDE.md`. Update the G-16 row (or its SKIPPED line) in `docs/implementation-prompts/00_RUN_ORDER.md`; mark TD-11 realtime part if closed. Record numbers in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Merge into local `main` only; never push without the founder's explicit go-ahead, because a push to GitHub `main` is a staging deploy once CI passes.
