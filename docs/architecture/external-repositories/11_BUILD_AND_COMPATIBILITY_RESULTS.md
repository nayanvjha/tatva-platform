# 11 Build and compatibility results

Everything below was run on the audit Mac (Apple silicon, macOS 15, Darwin 24.5.0) with the Rust toolchain installed on the SSD at `/Volumes/Crucial/Tatva/open-source-research/.toolchain`. Nothing was built inside this repository. Logs are outside this repository unless a path under `evidence/` is given.

## 1. Results

| # | Command (shortened) | Repository | Result | Evidence |
|---|---|---|---|---|
| 1 | `cargo check --locked` on `develop`, `pipeline`, `inpaint`, `codecs` | LightCraft | ok | `TATVA-DOCS/19-OPEN-SOURCE-AUDIT/evidence/cargo-check.log` |
| 2 | `cargo test -p photocraft-format -p photocraft-ops` | PhotoCraft | 89 passed | `.../evidence/cargo-test-and-cli.log` |
| 3 | `photocraft-cli` build | PhotoCraft | ok | `.../evidence/photocraft-cli-build.log` |
| 4 | `photocraft-cli run` crop + hue/saturation | PhotoCraft | 1.03 s, byte-identical on two runs | `.../evidence/photocraft-cli-crop-hue.jpg` |
| 5 | `cargo test` for CADCraft core crates | CADCraft | 204 passed | `.../evidence/cargo-test-and-cli.log` |
| 6 | `cadcraft-cli run --metric --script 'rectang 0,0 4200,3600' --save` + `shapes` | CADCraft | DXF and SVG written; area 15,120,000 mm², perimeter 15,600 mm | `.../evidence/cadcraft-cli-room-4200x3600.{dxf,svg}` |
| 7 | `cargo check --target wasm32-unknown-unknown` per crate | craft-libs | `craft-ai-core`, `craft-docpath`, `craft-cms`, `craft-i18n`, `craft-atomic`, `craft-settings`, `craft-pdf`: exit 0 | `tatva-integration-research/reports/evidence-wasm-and-tests.log` |
| 8 | same | craft-ai-integrations | `craft-ai-core`, `craft-ai-features`: exit 0; `craft-ai-client`, `craft-ai-openai`: exit 101 | same log |
| 9 | `cargo test` native | craft-libs | 311 passed | same log |
| 10 | `cargo test` native | craft-ai-integrations | 436 passed | same log |
| 11 | `cargo audit` on each `Cargo.lock` | all five | see `10`; CADCraft 0 vulnerabilities | `evidence/cargo-audit/*.json` (in this folder) |
| 12 | `cargo tree --offline -e normal -p <crate> -i <vulnerable crate>` | PhotoCraft engine crates, craft-libs | no path to rustls, quick-xml 0.38, zip, rustls-webpki for `io`, `doc`, `compose`, `algo`, `format`, `engine`; `photocraft-automation` could not resolve offline (`tokio-stream` not cached) | command output recorded in `10` |
| 13 | Lock-file closure to CycloneDX | planned worker | 525 components | `sbom-planned-media-worker.cdx.json` |

## 2. Compatibility with the Tatva stack

| Question | Answer | Confidence |
|---|---|---|
| Rust version | PhotoCraft needs Rust 1.95, CADCraft 1.90 (UI 1.95); pin 1.95 or later in the worker | high (manifests) |
| Linux build of the worker | **not verified**; the engines have no native system dependencies by default, but no Linux build was run | unable to verify |
| Railway deployment | not verified; a static Rust binary inside the Node worker image is the plan | unable to verify |
| Node 22 to Rust process boundary | design only (ADR-EXT-02) | not built |
| PostgreSQL, Valkey | untouched by the Rust worker | n/a |
| Expo and Next.js | no Craft UI runs inside them; the CADCraft web editor would be an iframe later | high (egui) |
| Memory and time on large photos | not measured beyond the one 1.03 s run | unable to verify |

## 3. Not done, on purpose

- No Storytold code was compiled into, copied into, or added as a dependency of this repository.
- No upstream binary was run except `photocraft-cli` and `cadcraft-cli`, built from source.
- No network AI call was made.
