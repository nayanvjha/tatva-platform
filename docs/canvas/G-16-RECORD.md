# G-16 record: Realtime collaboration on the Canvas

Branch `claude/track-g-16-canvas-realtime`, cut from `main` `a8d83755` on 26 Nov 2026, in the single Track G session. Migration 0081, seed 078, contracts 0.149.0.

## 1. Gate and inspect-first answers

- **D-G-06 approval.** Master plan section 8.1 (24 Nov 2026) records it as decided by the founder's blanket decision, with one limit: "the realtime service code is built and tested locally, but no new Railway service is created or deployed." So the code below is built and tested locally only.
  - Creating the Railway service, its variables and the edge route still needs the founder's explicit go-ahead in chat. The note for that step is in `docs/deploy.md`, "Realtime canvas service (G-16): proposed, not created".
  - No cost ceiling or host is recorded beyond "Railway" in the D-G-06 row.
- **Write path.** The service never touches the database. It loads and saves through two internal API routes (`GET` and `POST /api/v1/internal/realtime/canvas/{id}`, `RealtimeService`).
  - A save calls `CanvasDocumentsService.applyBatch`, the same function the editor's own saves use, as the member who last edited. Their role is checked again on every save, so a removed member's late edits are refused.
  - So there is no second copy of the schema or of the write rules.
- **Edge WebSocket support.** Caddy proxies WebSockets with `reverse_proxy`. The route is prepared in `docs/deploy.md`, not added to `infra/railway/Caddyfile`, because an unset upstream would stop the edge from starting on the next deploy.
- **Licences.** Each was read from the installed package's `package.json`.

  | Package | Version | Licence |
  |---|---|---|
  | `yjs` | 13.6.33 (23 Sep 2026) | MIT |
  | `@hocuspocus/server` | 4.8.0 (28 Oct 2026) | MIT |
  | `@hocuspocus/provider` | 4.8.0 (28 Oct 2026) | MIT |
  | `y-protocols` | 1.0.7 | MIT |

  Version 4.9.0 (20 Nov 2026) was not used: it is newer than two weeks.
- **TD-11 (polling).** Not changed. The web job-status hook from G-12 and the phone's `use-polling.ts` still poll. The optional "comments changed" push was not built.

## 2. How it is built

- **`@tatva/core` `scene` (`ydoc.ts`).** A canvas is a Yjs document with one map per element and one entry per field, so edits to different fields both win and the same field resolves last-writer-wins, with no dialog.
  - `sceneToYDoc`, `yDocToElements`, `applyOpsToYDoc` and `diffScenes`. The last of these turns "what changed since the last save" into G-13 op batches: parents are created first, only changed fields are updated, and only the top-most removed element is deleted.
  - Yjs is imported for types only. The core package is CommonJS, and Yjs refuses objects from a second copy of itself (found by the service test), so new maps are made with the class of the document's own root map.
- **`apps/realtime`** (ESM; Hocuspocus 4).
  - Tickets the API signed are checked with HMAC-SHA256 and the shared `REALTIME_SECRET`; the service never reads sessions.
  - A read ticket (viewer or commenter) makes the connection read-only, and the server drops its edits.
  - Further checks: the origin on upgrade, a message size cap that closes the connection, and a connection cap per canvas.
  - A debounced save of about 1 s, at most 5 s. `/healthz`. pino logs, and Sentry with request and user data removed.
- **API.**
  - `POST /api/v1/realtime/tickets`: owner and editor get `edit`, commenter and viewer get `read`; the ticket lasts 120 s and the client gets a fresh one on every reconnect. Without `REALTIME_SECRET` and `REALTIME_PUBLIC_URL` (staging today) it answers 503 and the canvas stays on the G-15 save path.
  - The internal routes answer 404 without the service token.
  - If a live save clashes with a save made outside the live session, the live document wins: it is retried on the current version, as "keep mine".
- **Web.** `useRealtimeCanvas` asks for a ticket, connects, and passes the editor the status, the people present and a `send` function. While live:
  - local ops go to the live document instead of the save path;
  - remote changes replace the scene, and any local op not yet sent is laid on top;
  - the top bar shows up to 4 faces and then "+n", and a status chip in words with an icon: "Live", "Reconnecting", or "Live editing paused. Your changes still save.";
  - other people's cursors (with their name) and selection outlines are drawn in their colour, and touch shares selections only.

  Undo stays each person's own: the editor's history holds only local steps. Yjs `UndoManager` is not used.
- **Content-Security-Policy.** The web app adds `REALTIME_ORIGIN` (a `wss://` origin; plain `ws://` only locally) to `connect-src`. The first browser run found the connection blocked without it.
- **Fallback.** With no connection for `fallback_after_seconds` (5 s), the editor reads the server's rows, sends the difference (local wins) and carries on with the save path. When the connection returns, the live document is rebuilt from the rows, because the saved Yjs state is only used while its version matches.
- **Migration 0081.** `canvas_documents.ydoc_state bytea` and `ydoc_version`, capped at 8 MB. Deletion is covered by the document row.
- **Seed 078.**
  - `features.canvas_realtime`, stored off.
  - `realtime`: ticket 120 s, idle disconnect 600 s, message cap 1 MB, 20 connections per canvas, fallback after 5 s.

  The fallback delay and the message cap are set from the measurement below. The other three values are estimates.

## 3. Measured (local, MacBook, one process; not targets)

Taken from `apps/realtime/src/server.test.ts`, which prints `G16-MEASURE` lines.

| Measurement | Value |
|---|---|
| A small canvas (two elements): Yjs state | 515 bytes |
| A small canvas: heap growth with the server and three clients in one process | about 0.7 MB |
| A 2,000-element canvas: Yjs state | 537,735 bytes (about 0.54 MB, under the 1 MB message cap) |
| A 2,000-element canvas: first sync | about 1.9 s |
| A 2,000-element canvas: heap growth with the server and one client in one process | about 20 MB |
| Reconnect to synced after a clean drop | 65 ms |
| Delay before a removed member is cut off | up to one ticket life (120 s) for new connections |

Their saves are refused on the next save, because the API checks the role each time. An open connection is not cut at once; that needs a server push, which is not built.

## 4. Tests

- Core, `ydoc.test.ts` (4): round trip; the diff; local ops including deletes of descendants; two people converge on different and on the same field.
- Realtime, `server.test.ts` (6) with two or three in-process clients:
  - a bad ticket and a ticket for another canvas are refused;
  - `/healthz` answers;
  - live edits reach the other client, a viewer's edit is dropped, and saves reach the API as G-13 ops from the editor;
  - the rows match the live document after a session (acceptance 4);
  - an oversize message closes the connection;
  - reconnect and the 2,000-element figures are measured.
- API, `realtime-tickets.e2e.test.ts` (5):
  - the switch, and the role matrix (edit, edit, read, none);
  - the signature checks and the expiry is the setting;
  - the service routes refuse no token, a member token and an expired token;
  - a save goes through the write path as the member and stores the state, which is dropped once a save outside the session moves the version;
  - a live save that clashes wins;
  - a viewer's and a stranger's saves are refused.
- Route coverage and rate-limit coverage pass; contracts 524 pass.
- Web unit tests: `realtime.test.ts`.
- Browser, `canvas-realtime.spec.ts`: two browser contexts against the stub, which runs the real service (the built `apps/realtime`) in its own process. Result in the run-order row. Screenshots are in `docs/canvas/G-16-shots/`.

## 5. Not built yet, and why

- **Deploy:** the Railway service, its variables, the edge route and any plan change. These need the founder's go-ahead (D-G-06, section 13).
- **Not built:** the "comments changed" push, and retiring TD-11 polling.
- **Saves outside a live session:** a save made through the save path while others are live (by someone whose connection is paused) reaches live editors only when they reload or reconnect; the service does not re-read rows while a document is open.
- **Mid-session changes:** a canvas deleted while open does not show "This canvas was deleted" live, and a role downgrade during a session takes effect at the next ticket.
- **Who a save is recorded as:** a debounced save is recorded as the member who edited last in that window.
- **Phone:** phone realtime is G-17 or later, and at phone widths the live chip is hidden with the rest of the top bar.
- **Founder checks not done:** a walk with two devices, which needs the deployed service.
