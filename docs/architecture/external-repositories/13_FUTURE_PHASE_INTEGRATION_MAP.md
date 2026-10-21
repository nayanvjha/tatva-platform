# 13 Future-phase integration map

| Field | Value |
|---|---|
| Source of phase scope | `TATVA-DOCS/17-BUILD-ROADMAP/PROMPT-PARTWISE-BUILD.md` and `02-MASTER-ROADMAP.md` |
| Rule | scope is quoted from the roadmap; nothing is invented. Where the roadmap names no image, CAD or AI work, the answer is "none" |

## 1. Part 3 mapping (roadmap P8, Discovery and public web)

| P8 work item | External component needed | Decision |
|---|---|---|
| P8.1 data and search (`0009_discovery_leads.sql`, `pg_trgm`, visibility helper) | none | build in `packages/db` and API |
| P8.2 public API (`GET /professionals`, `POST /professionals/search`, `GET /professionals/{slug}`, `GET /portfolio-projects/{id}`, `GET /home`, rate limits) | none | NestJS |
| P8.3 app screens H-10, H-11, H-30 to H-34 | none | Expo |
| P8.4 public web (PublicShell, SSR profile, SEO, sitemap; association files BLOCKED) | none | Next.js |
| P8.5 tests (k6, Maestro) | none | existing tooling |
| Public profile and portfolio images | none new; existing `sharp` derivatives | keep |

**Part 3 blockers caused by external code: none.**

Small Part 3 improvements that borrow ideas, not code (optional, product owner decides):

| Id | Improvement | Borrowed from | Effort |
|---|---|---|---|
| P3-I-1 | Keep image derivative jobs deterministic and record the encoder settings on each derivative row, so a later Rust path can reproduce them | PhotoCraft determinism (`04`) | small |
| P3-I-2 | Use the `craft-docpath` rule set as a checklist for any URL a professional types into a profile. Parked: no user-typed URL field exists (checked `packages/contracts/src/professionals.ts` and all migrations, 21 Oct 2026) | `02` | small, TypeScript only |

## 2. Later parts

| Part or phase | Roadmap scope (summary) | External reuse | Mechanism | Gate |
|---|---|---|---|---|
| Part 4 (P9, P12) | enquiry and messaging (text-only; message images cut); call link in chat | none | | |
| Part 5 (P10) | safety: block and report; held images reuse the existing moderation flag | none | | |
| Part 6 (P11) | notifications, push and in-app | none | | |
| Part 7 (P14, P15) | admin operations; analytics | none | | |
| Amendment A foundation (A0, proposed) | worker infrastructure for Canvas and boards | R-01, R-09, R-10 | `apps/media-worker-rs` | PoC-1 passes |
| A3/A4 Canvas and moodboards | boards, tiles, image versions | R-01, R-02, R-03 (flagged), R-15 design | worker | PoC-1, PoC-2 |
| A8/A9 AI | AI generation and edits | R-12, R-13, R-14 as design | NestJS AI module | PoC-4, consent UX approved, provider chosen |
| CAD Studio (post-Part 7, scope not yet written) | plans from room records, DXF import and export | R-04, R-05, R-06; R-07 later | worker; iframe later | PoC-3; written scope |
| After counsel | DWG, self-hosted segmentation | R-08, SAM 3 | flags | legal sign-off |

Note: sections P9 to P15 of `02-MASTER-ROADMAP.md` (lines 1486 to 2067 and after) were searched for image editing, CAD and AI items. Only forward references exist (Amendment A card kinds, "AI output" as a future report target, ADM-21 AI output sized with A8, "No message content read by any AI in P9"). If a product decision adds such items, re-run this table.

```mermaid
gantt
  title External reuse by phase (order only, no dates committed)
  dateFormat  X
  axisFormat %s
  section Parts 3 to 7
  P8 Part 3 no external code     :0, 1
  Parts 4 to 7 no external code   :1, 4
  section Amendment A
  A0 Rust worker PoC-1            :4, 5
  A3 A4 boards and image versions :5, 7
  A8 A9 AI gateway                :6, 8
  section Later
  CAD Studio PoC-3                :8, 10
  DWG and segmentation after counsel :10, 11
```

## 3. Proof-of-concept specifications

### PoC-1 `image.apply` (first, PR 1)

- **Goal:** prove the Node to Rust worker boundary with one real edit.
- **Input:** `job.json` `{ "jobId", "input": {"getUrl"}, "ops": [{"id":"image.crop","params":{...}},{"id":"image.adjustments.hueSaturation","params":{...}}], "output": {"putUrl","format":"jpeg","quality":85}, "limits": {"maxPixels","timeoutMs","maxBytes"} }`.
- **Output:** stdout `{ "jobId", "status":"succeeded", "width", "height", "bytes", "sha256" }` or a typed error with exit code.
- **Pass criteria:** byte-identical output for the same input on two runs (already observed in the CLI at 1.03 s); rejects inputs over `maxPixels`; timeout kills the child; no credentials in the environment; `cargo deny` clean; Node worker test spawns the binary in CI.
- **Where:** branch from `main`, `apps/media-worker-rs`, plus a BullMQ processor in `apps/worker`.

### PoC-2 editable image version

- Save `.pcraft` (R-02) to S3 through presigned URLs, reopen, re-export, compare hashes. Pass: reopened document re-exports byte-identically.

### PoC-3 room record to DXF

- Input: a Tatva room record (rectangle 4200 by 3600 mm). Output: DXF and SVG; area query returns 15,120,000 mm² as observed in the CLI. Pass: the DXF opens in a second reader (VectorCraft `crates/cad` or LibreCAD) and areas match.

### PoC-4 AI gateway contract

- zod schemas for capability, request, job, consent; a mock provider; tests for: request refused without consent, consent expiry, redirect refused, reply over the cap refused, result re-encoded before storage. No real provider call until the provider is chosen.

## 4. Backlog

| Ticket | Group | Title | Depends on |
|---|---|---|---|
| EXT-000 | Part 3 blocker | none | |
| EXT-101 | Part 3 improvement | record derivative sizes and encoder settings (P3-I-1); module done in PoC-N1, storage is P3-D1 | P8.1 |
| EXT-102 | Parked | profile URL refusal rules (P3-I-2); no link field exists | a link field |
| EXT-201 | Future foundation | `apps/media-worker-rs` skeleton, job.json schema in `packages/contracts` | approval of ADR-EXT-02 |
| EXT-202 | Future foundation | PoC-1 `image.apply` | EXT-201 |
| EXT-203 | Future foundation | `cargo deny` and `cargo audit` in CI for the worker | EXT-201 |
| EXT-204 | Future foundation | PoC-2 `.pcraft` versions | EXT-202 |
| EXT-205 | Future foundation | PoC-4 AI gateway contract | provider decision |
| EXT-301 | Research | test CADCraft DXF reader on 10 real architect files | sample files from the product owner |
| EXT-302 | Research | compare DesignCraft PDF export with a TypeScript PDF library for boards | A4 scope |
| EXT-303 | Research | hosted segmentation provider comparison | A4 scope |
| EXT-304 | Research | counsel review: `acadrust` MPL-2.0, SAM 3 weights, BSD-3 face weights notice | none |
| EXT-901 | Rejected | LightCraft integration | |
| EXT-902 | Rejected | craft-ai-integrations runtime in Tatva | |
| EXT-903 | Rejected | any egui UI | |
| EXT-904 | Rejected | ArtCraft Services code (licence) | |
