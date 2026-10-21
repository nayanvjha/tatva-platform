# Future-phase roadmap

Everything here is a **proposal**, not a committed deliverable. Scope lines quote the roadmap; phases without image, CAD or AI items get nothing.

| Phase | Capability | Source learned from | Strategy | Tatva module | Gate | Earliest |
|---|---|---|---|---|---|---|
| P8 (Part 3) | derivative sizes for SEO-004 | none | native | `apps/worker/src/media/derivatives.ts` (done), P8 storage | P3-D1 | Part 3 |
| any phase that adds a link field | link safety | craft-docpath | adapt | `packages/core` | a user-typed URL field is specified | when specified |
| P9 to P15 (Parts 4 to 7) | none (messaging, safety, notifications, calls, admin, analytics) | | | | | |
| A0 Amendment A foundation | media operation registry: named operations with zod-validated params, run in the worker | PhotoCraft command registry | interface redesign | `apps/worker/src/media/ops`, `packages/contracts/src/media.ts` | second operation actually needed | Amendment A |
| A3 and A4 boards and image versions | adjustments (exposure, contrast, hue and saturation) | PhotoCraft `compose/adjust.rs` | try `sharp` first; adapt the formulas only if `sharp` lacks one | worker | product spec for edits | Amendment A |
| A3 and A4 | editable image document | PhotoCraft `doc`, `format` | Tatva subset schema (edit list over an immutable original), not `.pcraft` | contracts + worker | needs more than one edit per image | Amendment A |
| A4 or later | object removal, perspective fix | PhotoCraft `algo` | hosted API or retained Rust in an isolated process | worker | measured need, licence notices | later |
| A8 and A9 AI | provider port, jobs, consent, usage and cost, safety | craft-ai-integrations | interface redesign | `apps/api/src/modules/ai`, `packages/contracts/src/ai.ts` | provider chosen, consent UX approved | Amendment A |
| CAD Studio | floor-plan model and geometry | CADCraft `geom` | native TypeScript | `packages/core/plan` | written scope | post-MVP |
| CAD Studio | DXF import and export | CADCraft `dxf` | retained Rust crates (`cadcraft-dxf`, `-doc`, `-geom`, not `-io`) in an isolated process | `apps/media-worker-rs` | PoC-3 on real files; counsel on `acadrust` if DWG | post-MVP |
| After counsel | DWG, self-hosted segmentation | CADCraft, LightCraft SAM 3 | reject until cleared | | legal sign-off | later |

## How later parts reuse without duplicating

- **Pixel output:** every new pixel product (board tiles, AI results, cropped covers) goes through `encodeDerivative` with a new entry in `DERIVATIVES`; no second ladder is written.
- **Geometry:** every crop or rectangle maps through `cropToPixels` or its successor.
- **Rust process:** a Rust process is added only when a capability needs a retained Rust dependency (DXF). It then follows the job.json and presigned-URL boundary in `14`.
