# 07 Additional repositories

| Field | Value |
|---|---|
| Source | `TATVA-DOCS/20-STORYTOLD-ORG-AUDIT/` (66 repositories inventoried, 36 inspected, 8 built or tested) |
| Rule | listed only if the code gives a clear benefit; none is needed for Part 3 |

| Repository | What the code offers | Built or tested | Decision | When |
|---|---|---|---|---|
| VectorCraft | second DXF reader (ASCII, any version) and writer (R12 to 2018) in `crates/cad`; best SVG 1.1 writer in `crates/svg`; dimension commands | `cargo test -p vectorcraft-cad`: 55 passed | evaluate | only if CADCraft's DXF reader fails on real architect files, or for annotation SVG export |
| DesignCraft | PDF/X-4 and PDF/A-2b export with real text (`crates/pdf`), editable PPTX export (`crates/pptx`), headless page rendering | `cargo check` of `pdf`, `format`, `render` ok | evaluate | board presentations and proposals (A4 PDF export), after comparing with a TypeScript PDF library |
| PdfCraft | combine, extract, split, annotate, stamps, forms, PAdES signing, optimisation; `--root`-confined CLI | `cargo test -p pdfcraft-organize -p pdfcraft-cos`: 229 passed | evaluate | professional deliverables (later) |
| EffectCraft | glTF, OBJ, STL, FBX importers (`crates/model`); MobileSAM and MediaPipe in pure Rust with Apache-2.0 weights (`crates/segment`) | read via API only | study | 3D asset conversion or self-hosted masks, post-MVP |
| FigCraft | real-time collaboration core without networking (`figcraft-collab`) | read via API only | study | live board editing, if ever scoped |
| ArtCraft Services | AI job tokens, provider router, webhook and polling workers, credits | README only | **do not use code**: non-commercial fair-source licence | never |
| ArtCraft, ArtCraft-X, cloud-worker | AI desktop IDE (1.3 GB), Tauri experiment, GPU pod scripts | API only | do not use (coupling; no licence for two) | never |
| GridCraft, WordCraft, FilmCraft, SoundCraft, DeckCraft, launcher, fonts, corpora, legacy repos | office and media apps, tooling, assets | API only | do not use | never or much later |

No additional repository is downloaded into this repository. Research copies stay in `/Volumes/Crucial/Tatva/open-source-research/`.
