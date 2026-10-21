# Dependency and licence audit

Full detail: `10_SECURITY_LICENSE_AND_MAINTENANCE.md` (RustSec scan of all five archives, SBOM of the earlier Rust-worker plan).

## 1. What the implemented change depends on

| Dependency | Version | Licence (from installed `package.json`) | New? | Note |
|---|---|---|---|---|
| `sharp` | 0.35.5 | Apache-2.0 | no | already used by J-12 |
| `@img/sharp-darwin-arm64` (local) | 0.35.5 | Apache-2.0 | no | platform binding |
| `@img/sharp-libvips-darwin-arm64` (local) | 1.3.4 | LGPL-3.0-or-later | no | prebuilt libvips, dynamically loaded; LGPL obligations (notice, allow relinking) are met by shipping it as a separate shared library, as today; Linux builds use the matching `linux` package |
| `@img/colour` | 1.1.0 | MIT | no | |
| Storytold crates | none | | | nothing linked or copied |

The change adds **no dependency**: `pnpm-lock.yaml` is untouched.

## 2. Provenance classification

| Item | Class |
|---|---|
| `apps/worker/src/media/derivatives.ts` | independently designed Tatva implementation (restructured from Tatva's own code); validation approach adapted from PhotoCraft (MIT OR Apache-2.0); no copied expression |
| `apps/worker/src/media/derivatives.test.ts` | Tatva tests; contains Tatva's own pre-refactor code as an oracle |
| `docs/.../evidence/poc-image-derivatives/oracle.cjs` | Tatva script that runs the PhotoCraft CLI as a black-box reference; not shipped |
| PhotoCraft CLI binary | used only on the audit Mac as a test oracle; not distributed |

## 3. Open licence questions

| Question | Blocks |
|---|---|
| `acadrust` MPL-2.0 is pulled unconditionally by `cadcraft-io` | any CAD work that links `cadcraft-io` |
| SAM 3 weights (Meta SAM License) | self-hosted segmentation |
| BSD-3 face-detection weights compiled into `photocraft-algo` | linking `photocraft-algo` (notice required) |
| LGPL-3.0 libvips in the production image | none today; confirm the notices file includes it when the deploy image is next touched |
