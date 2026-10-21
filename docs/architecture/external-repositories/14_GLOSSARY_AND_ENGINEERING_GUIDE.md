# 14 Glossary and engineering guide

## 1. Rules for any future agent or engineer

1. Read `00`, then the component's row in `09` and `tatva-reuse-manifest.json`, before adding any Storytold code.
2. Never add external code to Part 3 (P8). See ADR-EXT-01.
3. Depend only by pinned commit (ADR-EXT-03). Never vendor, copy files or fork.
4. Engine code runs only inside `apps/media-worker-rs`. The API, web and mobile apps never import it.
5. The worker gets bytes and presigned URLs, never credentials, user paths or database access.
6. Treat every imported file and AI output as untrusted (ADR-EXT-06).
7. Money, authorisation, project state, approvals and consent stay in Tatva tables and Tatva code.
8. Keep the five representations separate: concept image, edited image document, 2D drawing, 3D scene, measurements and approvals. Never derive a measurement from a picture.
9. Each upgrade of a pinned revision is its own PR, with `cargo deny`, `cargo audit` and the PoC fixtures re-run.
10. Write down anything unverified as unverified.

## 2. Job lifecycle

```mermaid
stateDiagram-v2
  [*] --> queued: API enqueues BullMQ job
  queued --> running: Node worker spawns Rust worker
  running --> succeeded: JSON result, outputs uploaded
  running --> failed: typed error or non-zero exit
  running --> timed_out: limit reached, child killed
  running --> cancelled: user cancels, child killed
  failed --> queued: retry with backoff, max attempts
  succeeded --> [*]
  timed_out --> [*]
  cancelled --> [*]
```

## 3. Worker call sequence

```mermaid
sequenceDiagram
  participant App as Mobile or web
  participant API as NestJS API
  participant Q as BullMQ
  participant NW as Node worker
  participant RW as Rust worker
  participant S3 as S3
  App->>API: request edit (file id, ops)
  API->>API: authorise, validate ops with zod
  API->>Q: enqueue job
  Q->>NW: deliver job
  NW->>NW: create presigned GET and PUT
  NW->>RW: spawn with job.json on stdin
  RW->>S3: GET original
  RW->>RW: engine execute ops (PhotoCraft)
  RW->>S3: PUT output
  RW-->>NW: stdout result JSON
  NW->>API: record derivative row
  API-->>App: status and new file id
```

## 4. AI request with consent

```mermaid
sequenceDiagram
  participant U as User
  participant API as Tatva AI module
  participant DB as PostgreSQL
  participant P as AI provider
  participant W as Worker
  U->>API: generate or edit (capability)
  API->>API: validate request against model spec
  API->>DB: look up consent (app, connection, destination, capability, expiry)
  alt no valid consent
    API-->>U: disclosure, ask for consent
    U->>API: grant (optional expiry)
    API->>DB: store consent record
  end
  API->>P: submit (key only to configured base, no redirects, bounded reply)
  P-->>API: job id, then result
  API->>W: re-encode and moderate result
  W-->>API: safe derivative
  API->>DB: history record, cost record
  API-->>U: result, never auto-applied to project state
```

## 5. Trust boundaries

```mermaid
flowchart LR
  subgraph Untrusted
    UF[Uploaded files: JPEG, HEIC, DXF, SVG, PDF]
    AO[AI outputs]
    EXT[External provider]
  end
  subgraph Contained[Contained: no credentials]
    RW[Rust worker child process]
  end
  subgraph Trusted[Tatva controlled]
    API[API and Node worker]
    DB[(PostgreSQL: money, auth, state, approvals, consent)]
    SEC[(Secret store)]
  end
  UF --> RW
  AO --> RW
  RW --> API
  API --> DB
  SEC --> API
  API --> EXT
```

## 6. Glossary

| Term | Meaning |
|---|---|
| Craft suite | Storytold's family of clean-room Rust apps (LightCraft, PhotoCraft, CADCraft and others) |
| egui, eframe | Rust desktop UI toolkit used by every Craft app; cannot run inside Expo or Next.js |
| Engine crate | a Craft library below the UI layer that can run headless |
| `cargo xtask layers` | upstream check that lower layers never depend on higher ones |
| MCP | Model Context Protocol; each Craft app ships a server that lets an AI drive it. Tatva does not use these |
| `.pcraft` | PhotoCraft's editable document: JSON manifest plus content-addressed tiles |
| DXF | AutoCAD's open exchange format; CADCraft's native path |
| DWG | AutoCAD's closed format; CADCraft reads it through `acadrust` |
| Presigned URL | a time-limited S3 link that allows one GET or PUT with no credentials |
| Pinned rev | a Cargo git dependency fixed to one 40-character commit |
| Option B | the decision to build Tatva's AI gateway in TypeScript using craft-ai-integrations as design reference only |
| Amendment A | the design amendment adding Canvas, moodboards, Shop and AI to the MVP after Part 7 |
| SBOM | software bill of materials; see `10` |
