# G-15 record: Canvas export, comments, versions and permissions

Branch `claude/track-g-15-canvas-export`, cut from `main` `6ecb8f9b` on 26 Nov 2026, in the single Track G session under the founder's blanket authority of 24 Nov 2026.

Numbers:
- Migration 0078 is held by the unmerged live fix `files_not_moderated_ck`, so G-15 takes migrations **0079** (`file_purpose` value `canvas_export`) and **0080** (the six tables).
- Seed **077**.
- Contracts **0.148.0**.

No stop-and-explain point was reached: the G-13 element rows restore as new rows, so history is never rewritten.

## 1. Inspect-first answers (recorded as the prompt asks)

- **Where the G-13 routes live.** The Creative Canvas routes are under `/canvas/documents` in `apps/api/src/modules/canvas-documents/`. The Ideas feed (`GET /canvas/feed`, `apps/api/src/modules/canvas/`) is untouched.
- **`canvas_versions`.** G-13 did not create it; G-15 creates it in 0080. A version is a JSON snapshot of the live element rows, plus the list of picture files it shows (`file_ids`), so J-15 keeps those pictures while the version exists.
- **Queue choice.** A new `canvas-export` queue, concurrency 1 (13_BACKEND section 5), so a long PDF never holds board PDFs or plan sheets.
  - It has its own `failed` handler: it reports to Sentry and marks the row `failed` (`crashed`) after the last attempt.
  - TD-13 (the `exports` queue has no `failed` handler) is unchanged and stays open.
- **Dialogs (TD-36).** There is one export dialog and one share dialog for the canvas (`apps/web/src/components/canvas/`). The older Plan Studio and AI workspace dialogs are not merged into them, so TD-36 stays open.
  - The lint rule from the G-01 freeze warns that new dialogs belong in `packages/ui-web`. Both canvas dialogs reuse the canvas dialog styles instead. This is recorded as a gap.

## 2. Decisions and additions recorded at build

- **Share links and the shared viewer.** These routes are not in the API or data model plans, so they are recorded here as an addition:
  - `canvas_shares` and `canvas_comment_reads` (tables);
  - `GET /shared/canvas/{token}` (no sign-in) and its picture route;
  - two comment routes for a signed-in member holding a comment link;
  - `GET /canvas/documents/{id}/people` (the people a comment may mention).
- **Exports as project assets.** An export saved to a project is a `project_assets` row of kind `file` with source `canvas`, and its provenance names the export. The 0073 kind check has no `export` kind, and adding one would mean changing the typed-column check. Exports of canvases outside a project cannot be saved to a project; the API answers `VALIDATION_FAILED no_project`.
- **The export renderer** is `@tatva/core` `scene.canvasSvg`. It is shared by the worker (rasterised by sharp, light theme colours) and the shared viewer page (inline SVG).
  - Each format: PDF has one page per frame (or one for the board or the selection); PNG and JPG of several frames stack them top to bottom.
  - Every picture keeps its "Made with AI" mark (always drawn from the tagged display copy, never an AI master), every product card its match label and size line (never a price), and every imported picture its credit.
  - Comment pins are never drawn. A frame deleted after the request gives a page that says so. A picture whose file has gone gives "Image no longer available".
  - Rotation is drawn for an element itself; a rotated group's children are drawn unrotated.
- **Restore** removes the live elements and recreates the snapshot's elements with new ids, as one new document version. It then saves a new version row that names its source. Threads pinned to removed elements keep their x and y and read as "the item was removed".
- **Roles** come from G-10 `projectAccess`:
  - viewers read;
  - commenters comment;
  - editors save and restore versions and export;
  - the owner makes and revokes links and may remove anyone's comment (audited).

  Editors are never added by a link.
- **Link tokens** are 32 random bytes (43 characters, as other share links), stored as SHA-256 hashes. Unknown, expired and revoked links all answer the same `404 CANVAS_SHARE_REVOKED`. A view link drops import ids from element props.
- **Settings (seed 077).** Each value and its source:

  | Setting | Value | Source |
  |---|---|---|
  | `features.canvas_export` URL life | 600 s | copied from board export, seed 017 |
  | `features.canvas_export` sweep age | 30 min | copied from board export, seed 017 |
  | `canvas.collab.export_max_pixels` | 40,000,000 | estimate set at build |
  | `canvas.collab.comment_max_length` | 2,000 characters | DATA_MODEL and 0054 |
  | `canvas.collab.share_default_expiry_days` | 30 | estimate, PROPOSED |

  The prompt names separate keys; one `canvas.collab` object is used instead.
- **Rate limits** are targets set at build and kept in code, as G-13 did:
  - `canvas.export.create` 10 a minute;
  - `canvas.comment.write` 60;
  - `canvas.share.create` 20;
  - `canvas.version.write` 30;
  - `canvas.shared.read` 600 a minute per IP address.
- **Notifications.** A mention, a reply or a new thread sends NTF-89 (in-app, first names only, never the comment text).
- **Storage.** `signedRead` gains an `attachment` option, so PNG and JPG exports download instead of opening inline.

## 3. Built

- Database:
  - 0079 and 0080, with the `ai_file_is_owned_by_project` update.
  - The schema mirror, with `M42_CANVAS_COLLAB_TABLES`.
  - Seed 077.
- Contracts: `canvas-collab.ts` (versions, threads, comments, people, exports, shares, the shared canvas, settings), four error codes, three flags, three events, and the OpenAPI register `openapi/canvas-collab.ts`.
- API:
  - `canvas-collab.service.ts` (versions, comments, links, the shared viewer);
  - `canvas-exports.service.ts`;
  - `canvas-collab.controller.ts` (21 routes);
  - the `CANVAS_EXPORT_JOBS` queue producer.
- Worker:
  - `jobs/canvas-export.ts` (the job, the failed path, the sweep on `maintenance` every 15 minutes);
  - `exports/canvas-render.ts`;
  - the queue and its `failed` handler in `main.ts`;
  - J-10 coverage for every new column.
- Web, editor top bar:
  - Comments (with an unread count), Versions, Export (editors) and Share (owner), each shown only while its switch is on;
  - the C tool, which places a comment pin on an element or a point;
  - numbered pins above the canvas.
- Web, panels and pages:
  - `CommentsPanel` (open and resolved, replies, mentions, edit and remove, resolve and reopen);
  - `VersionsPanel` (save with a name; restore confirms that a new version is made);
  - `ExportDialog` (selection, frames or the whole canvas; PDF, PNG or JPG; extra sharp; save to project; progress by stage; download; cancel; failure words);
  - `ShareDialog` (project link for editors; view or comment links shown once; revoke);
  - the shared viewer page `/shared/canvas/{token}`, with comments for comment links.

## 4. Tests and results

- API, `canvas-collab.e2e.test.ts` (9 tests, new) passes with the G-13 and G-14 canvas suites and the coverage tests: 45 passed. It covers:
  - the three switches;
  - the role matrix for versions, comments, exports and links (owner, editor, commenter, viewer, stranger);
  - restore as a new version;
  - mentions limited to people on the canvas, and the notifications;
  - read markers;
  - the audited owner removal;
  - orphaned threads;
  - one active export;
  - hashed tokens, view links without import ids, a comment link used by a signed-in member;
  - revoked, expired and unknown links reading the same.
- Worker, `canvas-export.test.ts` (5 tests, new) passes. It covers:
  - the "Made with AI" mark, checked by pixel sample;
  - the match label, and no price;
  - the gone-picture tile;
  - a 2-page PDF of two frames;
  - a 2x PNG of the board;
  - `too_large`, and the failed path;
  - save to project, and a sweep that keeps the saved file.

  Storage is an in-memory stand-in, because local SeaweedFS fails every write (TD-70).
- Worker, `deletion-diff.test.ts`: every new user-linked column is seeded and cleared. The only remaining failure is the long-standing `spatial_captures.updated_by_user_id`.
- Contracts: 524 passed. db `migrator.test.ts`: the settings count is 143; the only failure is the long-standing TB-2 seed 020.
- Web unit tests (66 canvas and host tests) pass, including the new `collab.test.ts`. Token lint is clean. Lint shows only the two G-01 kit warnings.
- Browser tests: see the run-order row. Screenshots are in `docs/canvas/G-15-shots/`.

## 5. Not built yet, and why

- **Storage-bound checks:** the export's real file store round trip, and the signed download, are not checked locally (TD-70).
- **Client-side selection download:** the server export covers selections, so a quick download drawn on the device is not built.
- **Comment links and comments:**
  - On the shared page, a comment link takes a general comment (pinned at the canvas origin), not a pin placed on the drawing.
  - Touch long press then "Comment" is not built; the C tool and the Comments panel work on touch through the rail.
  - Mentions do not notify through email or push; they are in-app only, as plan comments.
- **Shared viewer:** built (26 Nov 2026): it draws on the dark theme when the page is dark, by the G-01 `dark_theme` rules (light while the switch is off). `pending-store.test.ts`. Its pictures are still the display rung.
- **Two older dialogs:** the Plan Studio and AI workspace export and share dialogs are not moved onto the canvas dialogs (TD-36 open).
- **Not checked:** the founder's phone walk; a browser test of the shared viewer page.
