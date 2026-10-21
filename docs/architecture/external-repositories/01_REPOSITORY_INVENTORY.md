# 01 Repository inventory

| Field | Value |
|---|---|
| Date | 21 October 2026 |
| Archives inspected (all present, intact, unmodified) | `/Volumes/Crucial/Tatva/lightcraft-main.zip`, `photocraft-main.zip`, `cadcraft-main.zip`, `craft-libs-main.zip`, `craft-ai-integrations-main.zip` |
| Extracted copies | `/Volumes/Crucial/Tatva/open-source-research/` and `/Volumes/Crucial/Tatva/tatva-integration-research/` (outside this repository) |

## 1. Archives and revisions

The archives are GitHub `main` snapshots without git metadata. The commit column is the upstream head recorded through the GitHub API on 20 October 2026 (`TATVA-DOCS/20-STORYTOLD-ORG-AUDIT/evidence/head-commits-2026-10-20.txt`). The archives carry no commit id. D and E match archives the audit fetched from GitHub the same day at those heads; A, B, C cannot be tied to an exact commit, so use the release tag or the listed head for reproducible pins.

| Id | Repository | Archive SHA-256 (first 16) | Version in archive | Upstream head 20 Oct 2026 | Latest release | Licence |
|---|---|---|---|---|---|---|
| A | https://github.com/storytold/lightcraft | `f22414c967e82758` | 0.9.1 | `d999e382bafbb5d5c54482fdb1d11f6a63bfdf69` | v0.9.1 (18 Oct) | MIT OR Apache-2.0 (+ exceptions) |
| B | https://github.com/storytold/photocraft | `845a3f6d462f37e7` | 0.10.0 | `03d0c7e3b39cfb401cdbba590431141ee4c6c8fa` | v0.10.0 (18 Oct) | MIT OR Apache-2.0 |
| C | https://github.com/storytold/cadcraft | `6c51d92b8abe3041` | 0.9.0 | `0b32c2e6a14c761835ea62c01e7b20845971d781` | v0.8.0 (17 Oct) | MIT OR Apache-2.0 (+ MPL-2.0 acadrust) |
| D | https://github.com/storytold/craft-libs | `3b9218aa8c0d13fb` | 0.1.0 | `ae2f796b673f29cf3161f36eb6a8933f0a3fe028` | none | MIT OR Apache-2.0 |
| E | https://github.com/storytold/craft-ai-integrations | `88db8b4841f855f1` | 0.1.0 | `ea85917afe35afcd48a6d19a27daca0621c74db2` | none | MIT OR Apache-2.0 |

## 2. What each is (verified)

| Id | Kind | Clean-room target | Rust lines | Tests | UI | Headless surface |
|---|---|---|---:|---:|---|---|
| A | desktop app, CLI, web build, MCP | Adobe Lightroom | 306,114 | 4,187 | egui | `lightcraft-cli` |
| B | desktop app, CLI, web build, MCP, wasm plug-in SDK | Adobe Photoshop | 587,624 | 9,067 | egui | `photocraft-cli`, token-authenticated JSON control |
| C | desktop app, CLI, web build with host bridge, MCP | Autodesk AutoCAD | 193,684 | 2,212 | egui | `cadcraft-cli` |
| D | library workspace, 10 crates, vendored patched krilla and hayro | none | 112,770 | 897 | `craft-ui` only | none |
| E | AI integration workspace, 17 crates | none | 56,987 | 1,102 | `craft-ai-egui` only | none |

## 3. Tatva baseline (this repository, read-only during the audit)

| Area | State at `7727b8a` |
|---|---|
| Layout | `apps/api` (NestJS, 17 modules), `apps/worker` (BullMQ), `apps/web` (Next.js 16, `/site` and `/console`), `apps/mobile` (Expo SDK 57); `packages/contracts`, `core`, `db`, `storage`, `tokens`; `infra/local`, `compose`, `railway`, `terraform` |
| Data | 8 SQL migrations, 32 tables; files, portfolio and verification tables exist |
| Media | presigned S3 uploads (`packages/storage`), `sharp` re-encode and derivatives, metadata strip, Rekognition in dev-approve mode (`apps/worker/src/media`) |
| AI | none (no provider SDK, no AI tables) |
| CAD, 3D, image editing | none |
| Deploy | Railway staging; Terraform written, never applied |
| Tests | per phase records: API e2e on PostgreSQL 16 and Valkey, mobile Jest, web Playwright, Maestro on the iOS simulator |
| Phase status | Parts 1 (P6) and 2 (P7) "ready for phone test"; Part 3 is P8 Discovery and public web, not started |
