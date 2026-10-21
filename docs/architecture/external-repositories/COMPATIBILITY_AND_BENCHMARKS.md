# Compatibility and benchmarks

| Field | Value |
|---|---|
| Machine | Apple M1, 8 GB, macOS (Darwin 24.5.0) |
| Runtime | Node v22.22.0, sharp 0.35.5, libvips 8.18.7 |
| Raw evidence | `evidence/poc-image-derivatives/` (`oracle-and-timing.json`, `oracle.cjs`, test logs before and after) |
| Not measured | Linux, Railway, concurrency, memory under parallel jobs |

## 1. Regression: new module against the code it replaced

| Check | Result |
|---|---|
| `original`, `display`, `thumb` bytes for `test/fixtures/marked.jpg` | identical (`Buffer.equals`) |
| same for a 4000 by 3000 Gaussian-noise photo | identical |
| `cropToPixels` against the replaced arithmetic, 6 image sizes by a grid of crops (over 100 cases) | identical |
| Worker suite before (35 tests) and after (42 tests: 35 unchanged plus 7 new) | all pass |
| `tsc --noEmit`, `eslint .`, `prettier --check .` | clean |

## 2. Oracle: Tatva crop geometry against PhotoCraft

The rectangle from `cropToPixels` was applied by Tatva (sharp `extract`, lossless PNG) and by `photocraft-cli run --cmd image.crop` on the same PNG. The test images were structured synthetic photos: gradients, hard edges and a thin line.

| Image | Crop (normalised) | Pixel rect | Tatva size | PhotoCraft size | Max channel difference |
|---|---|---|---|---|---:|
| 4032x3024 | 0.125, 0, 0.75, 1 | 504, 0, 3024, 3024 | 3024x3024 | 3024x3024 | 0 |
| 4032x3024 | 0.1, 0.2, 0.5, 0.5 | 403, 605, 2016, 1512 | 2016x1512 | 2016x1512 | 0 |
| 4032x3024 | 0.333, 0.111, 0.5, 0.6 | 1343, 336, 2016, 1814 | 2016x1814 | 2016x1814 | 0 |
| 3024x4032 | 0.125, 0, 0.75, 1 | 378, 0, 2268, 4032 | 2268x4032 | 2268x4032 | 0 |
| 3024x4032 | 0.1, 0.2, 0.5, 0.5 | 302, 806, 1512, 2016 | 1512x2016 | 1512x2016 | 0 |
| 3024x4032 | 0.333, 0.111, 0.5, 0.6 | 1007, 448, 1512, 2419 | 1512x2419 | 1512x2419 | 0 |
| 1200x900 | 0.125, 0, 0.75, 1 | 150, 0, 900, 900 | 900x900 | 900x900 | 0 |
| 1200x900 | 0.1, 0.2, 0.5, 0.5 | 120, 180, 600, 450 | 600x450 | 600x450 | 0 |
| 1200x900 | 0.333, 0.111, 0.5, 0.6 | 400, 100, 600, 540 | 600x540 | 600x540 | 0 |

Pixel-identical in all 9 cases. JPEG encoding was not compared, because the two encoders differ by design.

## 3. Timing: full J-12 derivative set from decoded pixels

Five timed runs after one warm-up run; times are wall clock in one process.

| Input | Implementation | Median ms | Min | Max | RSS MB |
|---|---|---:|---:|---:|---:|
| structured 4032x3024 | replaced inline code | 730 | 730 | 732 | 279 |
| structured 4032x3024 | `derivatives.ts` | 731 | 730 | 732 | 269 |
| Gaussian noise 4000x3000 | replaced inline code | 7,142 | 7,128 | 7,195 | 211 |
| Gaussian noise 4000x3000 | `derivatives.ts` | 7,226 | 7,115 | 7,342 | 208 |

Reading:
- The two implementations take the same time; the differences are within run-to-run variation.
- Noise is the worst case: about 7 s per photo on an M1. This is a property of mozjpeg on incompressible data, not of the refactor, and it is a planning input for worker concurrency.
- RSS is the whole Node process, not per job.

## 4. Runtime compatibility

| Target | Status |
|---|---|
| macOS arm64 (dev) | verified |
| Linux x64 (CI, Railway) | not run here; no new native code, the existing `sharp` Linux binary is used as before |
| Mobile, web | unaffected (worker only) |
