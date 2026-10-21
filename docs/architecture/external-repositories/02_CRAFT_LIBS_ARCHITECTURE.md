# 02 craft-libs architecture

| Field | Value |
|---|---|
| Repository | https://github.com/storytold/craft-libs, archive 0.1.0, head `ae2f796b…` (archive matches a same-day GitHub fetch at this head) |
| Full audit | `/Volumes/Crucial/Tatva/tatva-integration-research/reports/02_CRAFT_LIBS_DEEP_AUDIT.md` |
| Confidence | high (checked, tested, wasm32-checked here) |

## 1. In plain English

A toolbox of ten small Rust libraries the Craft apps share. Two are useful to Tatva's server worker: one that refuses dangerous file links hidden in uploaded documents, and one that saves files without ever leaving a half-written file. One more (the AI vocabulary) is useful as reading. The rest are for desktop apps.

## 2. Crates

| Crate | What it does | Lines | Tests | wasm32 (checked here) | Tatva use |
|---|---|---:|---:|---|---|
| `craft-docpath` | lexical classification of stored paths and `file:` URLs; refuses remote shares, devices, non-file URLs (`src/lib.rs:141` `classify`, `:149` `is_local`, `:160` `resolve_absolute`) | 1,026 | 12 | compiles | **worker, P0 with A0** |
| `craft-atomic` | same-directory staging, fsync, rename, Apple `F_FULLFSYNC`, Windows lock backoff, `AtomicFs` fault-injection trait (`src/lib.rs:55`, `:266` `atomic_write`, `:384` `write_new`) | 1,523 | 33 | compiles as an "unsupported" stub | **worker, P0 with A0** |
| `craft-ai-core` | AI contract: capabilities, requests and validation, jobs, consent, history, provider trait, mock | 6,885 | 215 | compiles | reference for the AI gateway schema |
| `craft-pdf` | optional bounded PDF read (patched hayro) and guarded write (patched krilla); no default features | 2,485 | 5 | compiles (default) | later, if the worker writes PDFs |
| `craft-cms` | ICC v2 and v4 transforms | 6,653 | 67 | compiles | not needed (PhotoCraft has its ancestor) |
| `craft-i18n`, `craft-settings`, `craft-print`, `craft-quit`, `craft-ui` | translations, desktop settings, printing, macOS quit, egui widgets | | | some | not relevant |

## 3. Traced use: refusing a remote link inside an uploaded drawing

`craft_docpath::resolve_absolute(raw, Some(document_path))` returns either the absolute local path to open or a `Refused` reason. The check is purely lexical (no file system access), so it is safe to run on untrusted input before any I/O. PhotoCraft and CADCraft already call it for xrefs and linked images (both pin revision `82a24b006eefa036b43c09a67fb9a3fbd17ffe63`). In Tatva's worker it guards every path-like string found inside a DXF, SVG or PDF before the worker would follow it; in practice the worker follows none, and the check documents and enforces that.

## 4. Coupling and extraction

All crates are already extracted libraries with their own tests; nothing needs refactoring. `craft-settings` pulls `dirs` and `option-ext` (MPL-2.0) and is not used. `craft-pdf` relies on `[patch.crates-io]` to apply its vendored crates; a consumer that enables its features must carry the same patch section.
