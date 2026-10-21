# 08 Cross-repository dependency map

## 1. Repository and module graph (verified from Cargo manifests and lock files)

```mermaid
flowchart LR
  subgraph A[LightCraft]
    A_eng[engine] --> A_pipe[pipeline] --> A_dev[develop]
    A_seg[segment SAM 3]
    A_inp[inpaint]
  end
  subgraph B[PhotoCraft]
    B_io[io] --> B_doc[doc] --> B_ras[raster]
    B_comp[compose] --> B_doc
    B_algo[algo] --> B_ras
    B_fmt[format] --> B_doc
    B_eng[engine] --> B_io
  end
  subgraph C[CADCraft]
    C_io[io] --> C_doc[doc] --> C_geom[geom]
    C_io --> C_dxf[dxf]
    C_io --> C_ren[render]
    C_dwg[dwg] --> acad[acadrust MPL-2.0]
    C_eng[engine] --> C_io
  end
  subgraph D[craft-libs]
    D_doc[craft-docpath]
    D_ui[craft-ui]
    D_print[craft-print]
    D_atom[craft-atomic]
    D_ai[craft-ai-core]
    D_pdf[craft-pdf] --> krilla[vendored krilla]
    D_pdf --> hayro[vendored hayro]
  end
  subgraph E[craft-ai-integrations]
    E_core[craft-ai-core copy]
    E_cli[ai-client] --> E_core
    E_oai[ai-openai] --> E_core
    E_nat[ai-native] --> keyring
  end
  A --> D_doc
  A --> D_ui
  B --> D_doc
  B --> D_ui
  B --> D_print
  C --> D_doc
  C --> D_ui
  B_algo -. ported into .-> A_inp
  E_core -. diverged copy of .-> D_ai
```

Pins (from each app's `Cargo.toml`): `craft-ui` at `5c874d51eeb3de70e735c8ce87a59a7dedd47675` (A, B, C); `craft-docpath` at `82a24b006eefa036b43c09a67fb9a3fbd17ffe63` (A, B, C); `craft-print` at `3d37da389a3618ab9b76109da11416e9ca4ea719` (B). No app depends on E.

## 2. Integration matrix: where a shared concept exists

| Concept | A | B | C | D | E | Shared dependency exists? | Tatva approach |
|---|---|---|---|---|---|---|---|
| Path safety for stored links | craft-docpath | craft-docpath | craft-docpath | source | none | **yes, same pin** | link `craft-docpath` at the same pin in the worker |
| Atomic file writes | own | own (`format::atomic`) | own | `craft-atomic` | own (`ai-native`) | no (duplicated) | `craft-atomic` for Tatva's own scratch files only |
| Colour management | own | own `cms` | own ACI | `craft-cms` (from B) | none | no (B's is the ancestor) | use what B links; do not add `craft-cms` |
| Image representation | float buffers | tiled `Surface` | raster in `render` | none | `Payload` bytes | no | Tatva's boundary is encoded bytes in S3 plus a Tatva manifest |
| Geometry | `geom` (image warps) | `geom` (kurbo) | `geom` (CAD 2D) | none | none | no | CADCraft's for plans only; PhotoCraft's for image transforms only; never mixed |
| Document identifiers | catalog ids | `DocId`, `LayerId` | entity handles | none | `JobId`, `ModelId` | no | Tatva uuids for every record; engine ids stay inside jobs |
| AI request and job contract | none | none | none | `craft-ai-core` | newer `craft-ai-core` | yes (two diverged copies) | re-expressed in zod; neither linked |
| Background job status and cancellation | own | `jobs::Started`, `Interrupt` | none | none | `JobState`, `cancel` | no | BullMQ job states in Tatva; engine `Interrupt` honoured inside the worker |
| Error types | `thiserror` per crate | per crate | per crate | per crate | `AiError` with `ErrorKind` | no | worker maps engine errors to typed exit codes and a Tatva error catalogue entry |

## 3. Rules that follow

- One adapter per engine inside the worker; Tatva business logic never imports engine types.
- PhotoCraft geometry and CADCraft geometry stay separate; a room plan is never computed from pixels.
- No shared "Craft" abstraction is created in Tatva: it would be more complex than the two narrow adapters it would replace.
- No fork: every component is used unmodified at a pinned revision.
