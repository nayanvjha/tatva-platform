# 12 Integration decision records

Format follows `docs/adr/`. Status: **Proposed** means recorded here, awaiting product-owner approval; nothing is built.

## ADR-EXT-01 Part 3 uses no external repository

- **Status:** Proposed
- **Context:** Part 3 is roadmap phase P8 (discovery and public web): migration `0009_discovery_leads.sql`, `pg_trgm` search, visibility helper, public endpoints `GET /professionals`, `POST /professionals/search`, `GET /professionals/{slug}`, `GET /portfolio-projects/{id}`, `GET /home`, app screens H-10, H-11, H-30 to H-34, `WEB-PROFILE` SSR pages, SEO, sitemap, k6 and Maestro tests (`TATVA-DOCS/17-BUILD-ROADMAP/02-MASTER-ROADMAP.md`, P8).
- **Decision:** build Part 3 entirely in the existing stack. Image derivatives for public profiles keep using `sharp` in `apps/worker/src/media`.
- **Consequence:** zero new dependencies, licences or runtimes in Part 3. Every external component is mapped to later phases in `13`.

## ADR-EXT-02 One Tatva-owned Rust media worker

- **Status:** Proposed
- **Context:** the PhotoCraft and CADCraft engines are Rust libraries with no UI dependency below their UI layers (`04`, `05`). Tatva's worker is Node.
- **Decision:** add `apps/media-worker-rs`, a Rust binary the Node worker spawns per job with a `job.json` on stdin. It downloads inputs and uploads outputs only through presigned URLs, prints one JSON result to stdout, has no database or AWS credentials, and runs with time, memory and pixel limits.
- **Alternatives rejected:** a long-running Rust HTTP service (more attack surface, a second deployable before it is needed); Node native bindings through napi (crash takes down the Node worker); wasm in Node (a second build target with no benefit on a server, where native code runs directly).
- **Consequence:** one new toolchain in CI; crashes and runaway jobs are contained to a child process.

## ADR-EXT-03 Pin by commit, never fork

- **Status:** Proposed
- **Decision:** depend on `git = "https://github.com/storytold/<repo>", rev = "<40-char sha>"`, starting at photocraft `03d0c7e3b39cfb401cdbba590431141ee4c6c8fa`, cadcraft `0b32c2e6a14c761835ea62c01e7b20845971d781`, craft-libs `82a24b006eefa036b43c09a67fb9a3fbd17ffe63` for `craft-docpath` (the pin the apps already use) and craft-libs `ae2f796b673f29cf3161f36eb6a8933f0a3fe028` for `craft-atomic` (no app pins it). Commit `Cargo.lock`. Upgrades are their own PR with the regression fixtures from `13`.
- **Consequence:** reproducible builds; Tatva carries no patches. If a patch is ever needed, it goes upstream first.

## ADR-EXT-04 AI gateway is Tatva's own TypeScript code (Option B)

- **Status:** Proposed
- **Context:** craft-ai-integrations is a desktop, in-process runtime; no adapter is verified against a real provider; there is no server wire format (`03`).
- **Decision:** a NestJS AI module re-expresses the contract (capability ids, request validation, job states, consent scope with expiry, history) as zod schemas in `packages/contracts`, and applies the provider safety rules (key only to the configured base URL, no redirects, plain http only on loopback, bounded replies, inline inputs only).
- **Consequence:** no Rust in the request path; keys stay in Tatva's secret store; consent and cost records stay in PostgreSQL.

## ADR-EXT-05 LightCraft is not integrated

- **Status:** Proposed
- **Decision:** no LightCraft code. Its edit-settings model informs the image-edit schema (R-15).
- **Reason:** RAW scope, no 3D, and every image need is better met by PhotoCraft or `sharp` (`06`).

## ADR-EXT-06 Untrusted outputs

- **Status:** Proposed
- **Decision:** AI results and imported files are untrusted. AI images are re-encoded by the worker and pass moderation before any public use; AI text is never executed or used as a query; DXF and SVG references are refused through `craft-docpath`; no AI output changes money, permissions, project state or approvals without an explicit user action recorded by Tatva.

## ADR-EXT-07 DWG and SAM 3 wait for legal review

- **Status:** Proposed
- **Decision:** DWG import (`acadrust`, MPL-2.0, file-level copyleft, compatible when unmodified) and SAM 3 (Meta SAM License for weights) are not enabled until counsel confirms. Hosted segmentation is preferred over self-hosted SAM 3. Note from the 21 October dependency trace: `cadcraft-io` depends on `cadcraft-dwg` unconditionally, so `acadrust` is compiled in whenever `cadcraft-io` is linked. Until counsel signs off, CAD work depends on `cadcraft-dxf`, `cadcraft-doc` and `cadcraft-geom` directly, or upstream adds a `dwg` feature (`10`).

## Decision flow

```mermaid
flowchart TD
  S[Candidate external component] --> L{Licence permissive and verified?}
  L -- no --> X1[Reject or send to counsel]
  L -- yes --> P{Does the current Tatva part need it?}
  P -- no --> D[Map to a later phase in 13]
  P -- yes --> R{Runs headless with no UI or desktop store?}
  R -- no --> X2[Reference only, reimplement]
  R -- yes --> T{Verified by a test or command here?}
  T -- no --> PoC[Spec a proof of concept first]
  T -- yes --> I[Link at a pinned rev inside the Rust worker]
```
