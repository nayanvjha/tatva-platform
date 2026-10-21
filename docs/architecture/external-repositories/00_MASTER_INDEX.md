# External repositories: master index

| Field | Value |
|---|---|
| Purpose | One place a future Tatva development agent can read to know which Storytold code is verified, how to use it safely, and which Tatva part needs it. Read this before touching image, CAD or AI work |
| Date | 21 October 2026 |
| Branch | written on `docs/external-repositories` from `main` at `7727b8a`; no production code changed |
| Machine-readable twin | `tatva-reuse-manifest.json` (validated JSON) |
| Detailed evidence outside this repository | `TATVA-DOCS/19-OPEN-SOURCE-AUDIT/` (deep audits of LightCraft, PhotoCraft, CADCraft, CLI runs, images), `TATVA-DOCS/20-STORYTOLD-ORG-AUDIT/` (all 66 organisation repositories), `/Volumes/Crucial/Tatva/tatva-integration-research/reports/` (craft-libs and craft-ai-integrations crate audits, wasm checks, licence lookups) |

## The answer in five lines

1. **Part 3 (roadmap phase P8, discovery and public web) needs no external code.** Its work items are search, profiles, project viewing and SSR web pages over existing tables; image derivatives already come from `sharp` in `apps/worker/src/media`. See `13_FUTURE_PHASE_INTEGRATION_MAP.md`.
2. **Reuse for Amendment A (Canvas, boards, AI, image editing) and CAD Studio:** PhotoCraft engine crates and CADCraft engine crates inside one Tatva-owned Rust worker, plus `craft-docpath` and `craft-atomic` from craft-libs.
3. **Learn from, do not link:** craft-ai-integrations and `craft-ai-core` (AI contract, consent, job states, provider safety rules) for Tatva's own TypeScript AI gateway; LightCraft's edit-settings model for the image-document schema.
4. **Do not integrate:** LightCraft, every Craft app UI, the AI runtime crates, SAM 3, DWG until counsel.
5. **First proof of concept:** `image.apply` in `apps/media-worker-rs` (PR 1), scheduled for the Amendment A foundation (A0), not for Part 3.

## Update 21 October 2026: native adaptation

The native-adaptation brief changed the default from "link the Craft engines" to "rewrite or adapt in Tatva's own code, retain dependencies only where a rewrite is unsafe". The first capability is **implemented** on branch `poc/native-image-derivatives` (uncommitted): `apps/worker/src/media/derivatives.ts`, a Tatva-owned derivative and crop module. Byte equality with the code it replaced is proven, the crop arithmetic is pixel-identical to PhotoCraft's crop, and the worker passes 42 of 42 tests. Read these first:

| Document | Answers |
|---|---|
| [REVERSE_ENGINEERING.md](REVERSE_ENGINEERING.md) | Tatva baseline and per-feature traces |
| [REUSE_VS_REWRITE.md](REUSE_VS_REWRITE.md) | strategy 1 to 6 per capability |
| [TATVA_NATIVE_DESIGN.md](TATVA_NATIVE_DESIGN.md) | interfaces, schemas, validation, tests |
| [DEPENDENCY_AND_LICENSE_AUDIT.md](DEPENDENCY_AND_LICENSE_AUDIT.md) | dependencies and provenance of the implemented code |
| [COMPATIBILITY_AND_BENCHMARKS.md](COMPATIBILITY_AND_BENCHMARKS.md) | regression, oracle and timing evidence |
| [PART_3_INTEGRATION_PLAN.md](PART_3_INTEGRATION_PLAN.md) | how P8 uses it |
| [FUTURE_PHASE_ROADMAP.md](FUTURE_PHASE_ROADMAP.md) | later phases |
| [IMPLEMENTATION_DECISIONS.md](IMPLEMENTATION_DECISIONS.md) | IMP-01 to IMP-05 and the quality gates |

Where these disagree with `09` to `13` (for example, the Rust worker as the first PoC), these pages win: see IMP-02.

## Documents

| # | Document | What it answers | Evidence base |
|---|---|---|---|
| 01 | [Repository inventory](01_REPOSITORY_INVENTORY.md) | which archives, which revisions, what each is | archive hashes, GitHub API, crate counts |
| 02 | [craft-libs architecture](02_CRAFT_LIBS_ARCHITECTURE.md) | ten crates, which two Tatva uses | source, 311 tests, wasm32 checks |
| 03 | [craft-ai-integrations architecture](03_CRAFT_AI_INTEGRATIONS_ARCHITECTURE.md) | contract versus runtime; traced plan, start, submit, poll | source, 436 tests, wasm32 checks |
| 04 | [PhotoCraft architecture](04_PHOTOCRAFT_ARCHITECTURE.md) | engine layers; traced crop and hue adjustment | source, 89 tests, CLI runs |
| 05 | [CADCraft architecture](05_CADCRAFT_ARCHITECTURE.md) | engine layers; traced rectangle, area, DXF save | source, 204 tests, CLI runs |
| 06 | [LightCraft architecture](06_LIGHTCRAFT_ARCHITECTURE.md) | why it is not used | source, cargo check |
| 07 | [Additional repositories](07_ADDITIONAL_REPOSITORIES.md) | VectorCraft, DesignCraft, PdfCraft, ArtCraft Services and the rest | `TATVA-DOCS/20` |
| 08 | [Cross-repository dependency map](08_CROSS_REPOSITORY_DEPENDENCY_MAP.md) | what depends on what; duplicated code | Cargo manifests and locks |
| 09 | [Tatva reuse catalog](09_TATVA_REUSE_CATALOG.md) | searchable component inventory with paths | all of the above |
| 10 | [Security, licence and maintenance](10_SECURITY_LICENSE_AND_MAINTENANCE.md) | licences, vulnerability scan, supply chain, SBOM | crates.io lookups, cargo audit |
| 11 | [Build and compatibility results](11_BUILD_AND_COMPATIBILITY_RESULTS.md) | every command run and its result | logs |
| 12 | [Integration decision records](12_INTEGRATION_DECISION_RECORDS.md) | ADR-style decisions with status | 01 to 11 |
| 13 | [Future-phase integration map](13_FUTURE_PHASE_INTEGRATION_MAP.md) | Part 3 mapping, later parts, decision gates, backlog | roadmap `TATVA-DOCS/17` |
| 14 | [Glossary and engineering guide](14_GLOSSARY_AND_ENGINEERING_GUIDE.md) | how to consume the code safely; terms | 01 to 13 |
| | [`tatva-reuse-manifest.json`](tatva-reuse-manifest.json) | the same decisions for automation | 09, 12, 13 |
| | [`sbom-planned-media-worker.cdx.json`](sbom-planned-media-worker.cdx.json) | CycloneDX SBOM of the planned worker (lock-file closure) | `10` |
| | [`evidence/cargo-audit/`](evidence/cargo-audit/) | raw `cargo audit` JSON per archive | `10`, `11` |

## Status labels used everywhere

| Label | Meaning |
|---|---|
| Verified implemented | code read and a test or command exercised it on the audit machine |
| Partially implemented | code exists and its own docs or tests say parts are missing |
| Prototype or experimental | code exists, upstream calls it experimental or provisional |
| Interface or placeholder only | types or traits with no working implementation |
| Planned, not found | documented upstream, absent from code |
| Unable to verify | not built or run here |

Confidence: **high** when built or run here, **medium** when read in source only, **low** when taken from upstream documentation.
