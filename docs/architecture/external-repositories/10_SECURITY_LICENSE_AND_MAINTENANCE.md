# 10 Security, licence and maintenance

| Field | Value |
|---|---|
| Date | 21 October 2026 |
| Vulnerability tool | `cargo-audit` 0.22.2 (RustSec advisory database fetched 21 October 2026), installed on the SSD toolchain |
| Licence evidence | crates.io lookups for every locked dependency of all five archives, `/Volumes/Crucial/Tatva/tatva-integration-research/reports/crate-licenses-all-five.json` |
| SBOM | [`sbom-planned-media-worker.cdx.json`](sbom-planned-media-worker.cdx.json), CycloneDX 1.5, 525 components |
| Not run | `cargo deny` (not installed); fuzzing; a real Linux build of the planned worker |

## 1. Vulnerability scan (`cargo audit` on each archive's `Cargo.lock`)

| Archive | Locked crates | Vulnerabilities | Unmaintained warnings |
|---|---:|---:|---|
| LightCraft | 672 | 17 | `paste`, `ttf-parser`, `zbus_names`, `zvariant`, `zvariant_derive` |
| PhotoCraft | 837 | 6 | `paste`, `proc-macro-error`, `rustybuzz`, `ttf-parser`, `zbus_names`, `zvariant`, `zvariant_derive`; one yanked (`yoke-derive`) |
| CADCraft | 485 | **0** | `zbus_names`, `zvariant`, `zvariant_derive` |
| craft-libs | 574 | 6 | `proc-macro-error`, `rustybuzz`, `ttf-parser` |
| craft-ai-integrations | 458 | 3 | `zbus_names`, `zvariant`, `zvariant_derive` |

Advisories found:

| Advisory | Package and version | Issue (RustSec title, shortened) | Fixed in | Archives |
|---|---|---|---|---|
| RUSTSEC-2026-0346 to 0349 | rustls 0.23.45 | Debug output exposing TLS secrets; data after ECH rejection; Brotli decompression up to 1 GiB; ServerHello downgrade | 0.23.46 | A, B, D |
| RUSTSEC-2026-0382 | rustls-webpki 0.103.15 (and 0.102.8 in A) | distrusted intermediates may be accepted | 0.103.16 | A, B, D, E |
| RUSTSEC-2026-0049, 0098, 0099, 0104 | rustls-webpki 0.102.8 | CRL matching, name constraints, CRL parsing panic | 0.103.10 to 0.103.13 | A |
| RUSTSEC-2026-0381, 0383 | webpki-roots, webpki-root-certs 1.0.9 | distrusted emSign intermediates | 1.0.10 | A, B, D, E |
| RUSTSEC-2026-0194, 0195 | quick-xml 0.38.4 | quadratic attribute check; unbounded namespace allocation | 0.41.0 | A |
| RUSTSEC-2026-0367 to 0369 | zip 7.2.0 | SUID bits, symlink targets, permissions through symlinks on extract | 9.0.0 | A |
| RUSTSEC-2023-0071 | rsa 0.9.10 | Marvin timing side channel | none | A |

## 2. Does any of it reach what Tatva would link?

Traced through each `Cargo.lock` (reverse dependency walk) and `cargo tree --offline` on the audit Mac:

| Finding | Path | Reaches Tatva's planned crates? |
|---|---|---|
| rustls, rustls-webpki, webpki-root-certs in PhotoCraft and craft-libs | `craft-print` to `winprint` to `sigstore-verify` to `reqwest` to `rustls` | `photocraft-engine` depends on `craft-print`, but `winprint` is a `[target.'cfg(windows)'.dependencies]` entry in `craft-print/Cargo.toml`. `cargo tree -p photocraft-engine -i rustls` on macOS printed nothing. **Not compiled on Linux or macOS**; confirm with `cargo tree --target x86_64-unknown-linux-gnu` in PoC-1 CI |
| quick-xml 0.38.4, zip, rsa | LightCraft only (`lightcraft-meta`, `lightcraft-segment`, `lightcraft-fetch`) | no, LightCraft is not integrated. PhotoCraft and CADCraft lock quick-xml 0.41.0, which is the fixed version |
| rustls in craft-ai-integrations | `craft-ai-http` | no, Option B links nothing |
| `cargo tree -p` for `photocraft-{io,doc,compose,algo,format,engine}` against rustls, quick-xml, zip, rustls-webpki | | no match for any |
| `craft-docpath`, `craft-atomic` | | zero TLS crates in their trees |

**Result: no known vulnerability is in the planned worker's compiled graph on the target platforms.** The SBOM still lists rustls 0.23.45 because the lock-file closure includes Windows-only entries; it over-approximates.

## 3. Licences

| Item | Licence | Effect | Action |
|---|---|---|---|
| Craft engine crates | MIT OR Apache-2.0 | permissive | keep NOTICE and both licence texts in the worker image |
| SBOM totals (525) | 229 `MIT OR Apache-2.0`, 82 MIT, 22 Unicode-3.0, 9 BSD-3-Clause, 1 MPL-2.0, the rest permissive dual or triple licences | no strong copyleft | generate a third-party notices file in PoC-1 |
| `acadrust` 0.6.4 | MPL-2.0 | **new finding:** `cadcraft-io` depends on `cadcraft-dwg` unconditionally, so linking `cadcraft-io` compiles `acadrust` in even when DWG is never used. MPL-2.0 is file-level copyleft; unmodified use with source availability of those files is allowed | counsel confirms before CAD Studio; ask upstream for a `dwg` feature flag, or depend on `cadcraft-dxf` and `cadcraft-doc` directly |
| `winprint` | no crates.io record (Storytold git) | Windows-only, not compiled | none |
| Face-detection weights in `photocraft-algo` | BSD-3-Clause | notice required | include in notices |
| SAM 3 weights | Meta SAM License | not bundled; blocked | ADR-EXT-07 |
| ArtCraft Services | non-commercial fair-source | do not use | EXT-904 |
| `cbc` (craft-ai-integrations only) | lookup timed out earlier | not linked by Tatva | none needed |

## 4. Supply chain and maintenance

| Risk | Evidence | Mitigation |
|---|---|---|
| Young projects, one organisation, no stable API promise | versions 0.x; releases days apart (`01`) | pin by commit (ADR-EXT-03); upgrade deliberately |
| Git dependencies within dependencies | apps pin craft-libs pieces at older commits than craft-libs head | let Cargo resolve the apps' own pins; do not mix revisions |
| Advisories published after a pin | 15 distinct advisories already exist in the archive locks | `cargo audit` and `cargo deny` in CI (EXT-203), weekly |
| Unmaintained transitive crates | `paste`, `proc-macro-error`, `ttf-parser`, `rustybuzz` | none are security advisories; track |
| Untrusted file parsing | DXF and image decoders process user files | worker limits (pixels, bytes, time), child process, no credentials (ADR-EXT-02); CADCraft's DXF reader has hostile-input caps (`05`) |
| AI output | provider responses are untrusted | ADR-EXT-06 |

## 5. Risk flow

```mermaid
flowchart LR
  ADV[RustSec advisory] --> LOCK{In the pinned Cargo.lock?}
  LOCK -- no --> OK[No action]
  LOCK -- yes --> COMPILED{Compiled for linux target?}
  COMPILED -- no --> NOTE[Record, recheck on upgrade]
  COMPILED -- yes --> FIX{Fixed version semver compatible?}
  FIX -- yes --> UPD[cargo update -p in the worker lock, rerun fixtures]
  FIX -- no --> UP[Raise upstream, block the feature]
```
