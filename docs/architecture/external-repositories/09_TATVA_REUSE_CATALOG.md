# 09 Tatva reuse catalog

Searchable inventory. Each row: what it is, where it lives, how Tatva would use it, when. "Part" refers to `TATVA-DOCS/17-BUILD-ROADMAP/PROMPT-PARTWISE-BUILD.md`; "A-n" refers to Amendment A phases. Priority: **P0** first, foundation for the first PoC; **P1** next; **P2** later; **P3** do not integrate now.

## 1. Catalog

| Id | Component | Repository and path | Maturity | Integration mechanism | Tatva feature | When | Priority |
|---|---|---|---|---|---|---|---|
| R-01 | Image engine: decode, adjust, crop, resize, export | photocraft `crates/{io,doc,compose,algo,raster,color,cms,geom}` | Verified implemented | Rust crates linked into `apps/media-worker-rs`, pinned git rev | edited image derivatives, moodboard tile renders, room photo correction | A0 foundation, used by A3/A4 | P0 |
| R-02 | Editable image document `.pcraft` | photocraft `crates/format` | Verified implemented | worker reads and writes; Tatva stores blobs in S3 with its own manifest row | non-destructive image versions | A3/A4 | P1 |
| R-03 | Inpainting, mask refinement, perspective | photocraft `crates/algo/src/{inpaint,refine,perspective}.rs` | Partially verified (compiled, not run in isolation) | same worker, behind a feature flag | remove an object, straighten a wall photo | A4 or later | P2 |
| R-04 | 2D CAD engine: geometry, document, units, dimensions | cadcraft `crates/{geom,doc,engine}` | Verified implemented | same worker | plan generation from a room record; area and perimeter checks | CAD Studio phase (post-Part 7) | P1 |
| R-05 | DXF read and write | cadcraft `crates/{dxf,io}` | Verified implemented (lossy for unmodelled entities) | same worker; note `cadcraft-io` pulls `acadrust` (MPL-2.0) unconditionally, see `10` | import architect DXF, export plans | CAD Studio | P1 |
| R-06 | SVG, PDF, PNG plan export | cadcraft `crates/{io,render}` | Verified implemented | same worker | plan thumbnails and printable sheets | CAD Studio | P1 |
| R-07 | Browser CAD editor with host bridge | cadcraft `apps/cadcraft-web`, `src/host.rs` | Partially verified (built upstream; host bridge read, not run here) | same-origin iframe, postMessage; storage stays in Tatva | professional plan editing on web | post-MVP | P2 |
| R-08 | DWG import | cadcraft `crates/dwg` via `acadrust` (MPL-2.0) | Partially implemented | worker feature flag after counsel | open client DWG files | after legal review | P3 |
| R-09 | Path safety | craft-libs `crates/docpath` | Verified implemented | linked into worker | refuse links inside uploaded DXF, SVG, PDF | A0, with R-01 | P0 |
| R-10 | Atomic writes | craft-libs `crates/atomic` | Verified implemented | linked into worker for local scratch outputs | no half-written outputs | A0, with R-01 | P0 |
| R-11 | Guarded PDF write and bounded read | craft-libs `crates/pdf` | Verified implemented (5 tests; features off by default) | worker feature, carries `[patch.crates-io]` | proposal and board PDF export | later, compared against a TypeScript library | P2 |
| R-12 | AI contract: capabilities, request validation, job states, consent with expiry, history | craft-ai-integrations `crates/ai-core` | Verified implemented | **reference only**; re-expressed as zod schemas in `packages/contracts` and a NestJS module | Tatva AI gateway | A8/A9 | P1 (as design) |
| R-13 | Provider safety rules | craft-ai-integrations `crates/ai-openai/src/http.rs`, `crates/ai-http` | Partially verified (scripted servers only) | reference only; reimplemented in Node with `undici` settings | outbound AI calls | A8/A9 | P1 (as design) |
| R-14 | Result persistence with SSRF guards | craft-ai-integrations `crates/ai-media` | Partially verified | reference only | fetching provider result URLs into S3 | A8/A9 | P1 (as design) |
| R-15 | Edit-settings model | lightcraft `crates/develop/src/settings.rs` | Verified implemented (upstream tests) | reference only | Tatva image-edit JSON schema | A3 | P2 (as design) |
| R-16 | Second DXF reader and SVG writer | vectorcraft `crates/{cad,svg}` | Verified (55 tests here) | evaluate if R-05 fails on real files | DXF fallback | CAD Studio | P2 |
| R-17 | PDF/X-4, PPTX export | designcraft `crates/{pdf,pptx}` | Verified compiles | evaluate | board export | A4 or later | P2 |
| R-18 | PDF organise and sign | pdfcraft | Verified (229 tests here) | evaluate | professional deliverables | later | P3 |
| R-19 | Every egui app UI, launchers, desktop stores | all apps' `ui-egui`, `craft-ui`, `craft-settings`, `ai-native`, `ai-egui` | Verified implemented (desktop) | none | none | never | P3 |
| R-20 | AI runtime crates | craft-ai-integrations `ai-client`, adapters, `ai-comfyui`, `ai-sam3` | Prototype for Tatva's use | none | none | never as code | P3 |
| R-21 | LightCraft as a whole | lightcraft | Verified implemented (RAW scope) | none | none | never | P3 |

## 2. How the reused pieces fit Tatva

```mermaid
flowchart TB
  subgraph Clients
    M[Expo mobile app]
    W[Next.js web]
  end
  API[NestJS API: owns auth, projects, files, approvals, AI consent]
  Q[(BullMQ on Valkey)]
  NW[Node worker apps/worker]
  RW[apps/media-worker-rs: one process per job]
  S3[(S3: originals, derivatives, documents)]
  PG[(PostgreSQL 16)]
  AIG[AI gateway module in API, design from R-12..R-14]
  PROV[(External AI provider)]
  M --> API
  W --> API
  API --> PG
  API --> Q
  Q --> NW
  NW -- job.json + presigned URLs --> RW
  RW -- GET and PUT via presigned URLs --> S3
  RW -- result JSON on stdout --> NW
  NW --> PG
  API --> AIG --> PROV
  subgraph RW_inside[Inside the Rust worker]
    E1[R-01 PhotoCraft engine]
    E2[R-04 CADCraft engine]
    E3[R-09 docpath + R-10 atomic]
  end
  RW --- RW_inside
```

## 3. What is never handed to external code

Money (`payments`, payouts, invoices), authorisation decisions, project state transitions, approvals, consent records, user identity and credentials. The Rust worker receives only a job description, input bytes and upload URLs that expire.
