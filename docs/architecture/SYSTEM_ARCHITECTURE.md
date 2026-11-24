# System architecture for Track G

Written 24 Nov 2026. Planning only: no code changed. Describes the system as it is (from the repository audits) and where each new G module plugs in. Diagrams are text. Anything new is marked **proposed** with its prompt.

## 1. Components today

```
                         Internet
                            |
            +---------------+----------------+
            |                                |
   edge (Caddy 2.10, public host)    edge-admin (Caddy, admin host)
   /api/* -> api, else -> web         /api/* -> api, else -> web
            |                                |
            +---------------+----------------+
                            |
          +-----------------+------------------+
          |                                    |
   web (Next.js 16 standalone)          api (NestJS, 41 modules, 528 routes)
   src/proxy.ts picks site/console      guards: RouteTemplate, Maintenance,
   by Host; CSP nonce per request       Access (fail closed), RateLimit
          |  server reads via            |        |          |          |
          |  API_INTERNAL_URL            |        |          |          |
          +------------------------------+        |          |          |
                                                  v          v          v
                                          Postgres 16    Valkey/Redis  Object storage
                                          (136 tables,   (sessions     (Railway bucket
                                           no RLS)        cache, rate   "files"; private
                                                          limits,       and media roles)
                                                          BullMQ)
                                                  ^          ^          ^
                                                  |          |          |
                                          worker (Node, BullMQ, 5 queues: maintenance,
                                          ai, media, notifications, exports)
                                                  |
                                                  v
                                          AI providers through packages/ai adapters:
                                          Anthropic (key on staging), Gemini, OpenAI image,
                                          fal (refused for member photos); fake in local/test

   Phone app (Expo SDK 57) -> HTTPS bearer token -> edge -> api
   Push: worker -> Expo push (PUSH_PROVIDER) -> devices
```

Hosting: Railway, Singapore region, staging only; production has no services (D-RW-14). One replica per service. The worker has no health check (worker audit section 6).

## 2. Packages

| Package | Role | Used by |
|---|---|---|
| `@tatva/contracts` | zod schemas, error codes, feature flag registry, events, OpenAPI | all apps |
| `@tatva/core` | Pure functions: canvas geometry, boards, notifications, `routeForLink`, uuid, idempotency | api, web, mobile |
| `@tatva/design` | Deterministic plan engine: scene, geometry, validation, Vastu, spatial, DXF, glTF | api, web, mobile (13 files) |
| `@tatva/db` | Migrations (SQL source of truth), hand-kept Drizzle mirror, seeds, CLI | api, worker |
| `@tatva/ai` | Provider port, registry, adapters, `safeFetch`, PII strip, redaction | api (status, preflight), worker (runs) |
| `@tatva/storage` | S3 client, presign, sniff, derivatives, job names | api, worker |
| `@tatva/pdf` | Deterministic PDF renderers | web (one file), worker |
| `@tatva/tokens` | Design tokens, CSS and JSON | web, mobile |

## 3. Request lifecycles

### 3.1 Signed-in web member reading or writing

```
browser --GET /projects/123 (cookie __Host-tatva_member)--> edge --> web
web (server component) --publicRead or member fetch--> api /api/v1/...
browser --POST /api/v1/... (cookie + x-tatva-csrf header)--> edge --> api
api: RouteTemplateGuard -> MaintenanceGuard -> AccessGuard
     (route must be @WebSession(); features.web_member_signin on; Origin in
      PUBLIC_ORIGINS; CSRF double submit) -> RateLimitGuard -> controller
     -> zod pipe -> service (ownership in SQL) -> audit row if needed -> JSON envelope
```

### 3.2 Phone

```
app --Bearer token (SecureStore), X-Request-Id, app version, platform--> edge --> api
12 s timeout; one retry for GET after a connection failure; responses parsed with contracts
```

### 3.3 Staff

```
console page (server) --adminGet with ADMIN_SESSION_COOKIE--> api /api/v1/admin/...
staff realm: Origin in ADMIN_ORIGINS or Sec-Fetch-Site same-origin; staff role check;
record reads carry X-Access-Reason; every write audited with a reason
```

### 3.4 Upload

```
client --POST /files {purpose, mime, size}--> api: validates purpose and role,
        inserts files row (moderation pending), returns presigned POST for incoming/{id}
client --bytes--> object storage (never through the api)
client --POST /files/{id}/complete--> api: enqueue j12-{id} on media
worker J-12: sniff, decode with 50 MP guard, EXIF strip, variants, features, moderation,
        one transaction, quarantine object removed
client --GET /files/{id}/status (poll)--> ready | held | blocked
```

## 4. Job lifecycles

### 4.1 AI run (exists)

```
client --POST (capability route)--> api gateway.service:
   assertEnabled (features.ai, kill switch, paused capabilities)
   -> consent check -> one active run per capability -> per-member quota (ai.limits)
   -> price estimate and envelope reservation (ai.envelope_paise_month)
   -> insert ai_runs (queued) -> enqueue j30-{runId} on ai (priority)
worker J-30:
   claim (skip if terminal) -> count use once -> resolve inputs (signed URLs, 5 min)
   -> registry.resolve(capability, routes, providers) (refuses trains_on_inputs for photos)
   -> provider call with ladder 5 s, 20 s, 60 s on rate_limited/unavailable -> fallback
   -> store outputs (private master + tagged "Made with AI" copy + derivatives)
   -> ai_run_outputs, ai_run_events, progress, cost_paise, reserved_paise = 0
client --GET /ai/runs/{id} (poll)--> progress stages -> done | failed | cancelled
J-42 reaper ends stale runs after 15 minutes (STALE_RUN) and returns the use
```

### 4.2 Export (exists)

```
api inserts export row (queued) -> enqueue on exports (attempts 2)
worker claims queued -> preparing -> renders (pdf-lib, sharp) -> stores file -> done
client polls the export row; signed download link with a short TTL; sweep deletes old rows
Known gap: no failed handler on the exports worker (risk 4); fix in G-26 or the first G prompt that adds an export kind
```

### 4.3 Video job (proposed, G-18 to G-20)

```
client --POST /video/jobs {source_asset_id, mode: conventional | ai | camera_path, params}--> api
   feature check (features.video), rights check on the source asset,
   credits check (G-24), for ai mode: gateway path as 4.1 with capability image_to_video
   -> insert video job row (queued) -> enqueue on a video queue (proposed, separate from
      exports so long renders do not block PDFs)
worker:
   conventional (G-19): ffmpeg pan, zoom, wipe, cross-fade from stored images; no AI
   ai (G-18): provider adapter behind the AiProvider port extension for video; async provider
      job polled by the worker; result fetched and stored
   camera_path (G-20): browser capture of the three.js scene first (headless), Blender only after F-8
   -> store MP4 (new video storage type and sniffing, G-18) + poster image -> project asset
   -> notification video_ready
client polls the job row for stages, then streams the MP4 by signed URL
```

Video needs changes in `@tatva/storage` (video content types, size limits, sniffing) and a worker image with ffmpeg; G-18 records both as part of its build.

## 5. Data flow across modules

```
 Collections item (studio_designs / library_assets, licence)
        |  save
        v
 project_assets (kind collection_item, provenance.rights snapshot)      <-- G-10
        |  open in Studio (rights: allowed_edit, allowed_ai_features)
        v
 workspace project + workspace_references -> ai_runs (room_redesign, room_edit)
        |  keep
        v
 redesign_versions (original kept) -> project_assets (kind studio_version)
        |  send to Canvas
        v
 canvas_documents / canvas_elements (asset_id)                          <-- G-13
        |  animate                         |  export
        v                                  v
 video job -> files (video) -> project_assets (kind video)   canvas_exports -> project_assets (kind export)
```

Every arrow is an API call that checks rights and ownership on the server. No module reads another module's tables directly from the client.

## 6. Where each G module plugs in

| Prompt | Web (`apps/web`) | Phone (`apps/mobile`) | API (`apps/api/src/modules`) | Database (`packages/db`) | Worker (`apps/worker`) | Packages |
|---|---|---|---|---|---|---|
| G-01 | Primitives, tokens, grid | Same primitives in RN | none | none | none | `@tatva/tokens` (dark tokens shipped off, D-G-09) |
| G-02 | Icon registry replacing Lucide imports | Same | none | none | none | Icon package (proposed) |
| G-03 | Public shell nav, member shell, `error.tsx`, web Sentry, image `srcset`, share link fix | Deep links | none or small | none | none | contracts for new routes |
| G-04 | `src/app/site/**` pages | none | `seo` sitemap kinds, showcase reads | Showcase consent (if needed) | sitemap-refresh | none |
| G-05 | none | none | `collections` module (proposed) | `taxonomy_nodes`, `collections`, `collection_items`, spec schemas | none | contracts |
| G-06 | Console collections pages | none | admin collections, library providers | ingestion fields | J-36 real providers | none |
| G-07 | `/collections`, `/designs`, `/search` | none | public reads, facets, trending | views and saves aggregates | trending job (maintenance) | none |
| G-08 | none | Collections screens | none | none | none | none |
| G-09 | none | none | none | content rows | AI originals via J-30 | none |
| G-10 | `/projects`, `/library` | Projects, Library | `projects` (extends `home-projects`), assets | `project_assets`, `home_projects` extension | deletion job additions | contracts |
| G-11 | none | none | gateway capabilities | `ai_runs` enum values | J-30 `room_edit`, mask conversion, composite, segment, outpaint, upscale | `@tatva/ai` |
| G-12 | `ai-workspace/*` | `ai-workspace/*` | `workspace` | `workspace_references` use | none | none |
| G-13 | Canvas app (Konva) | none | `canvas` module (extends today's one-route module) | `canvas_documents`, `canvas_elements`, `canvas_versions` | none | `@tatva/core` scene model |
| G-14 | Interior tools, import panel | none | catalogue and collection reads | none | none | none |
| G-15 | Comments, export UI | none | comments, exports, shares | comment and export tables | canvas export job | `@tatva/pdf` |
| G-16 | Yjs client | Presence view | Auth tokens for the realtime service | Persisted documents | none | **New service** (proposed `apps/realtime`, Hocuspocus) |
| G-17 | none | Board editor on the new model | none | migration of boards | none | `@tatva/core` |
| G-18 | Video UI | Submit and view | `video` module | video job table, file purpose | video queue and worker | `@tatva/ai` video port, `@tatva/storage` video |
| G-19 | Motion presets | Same | same | same | ffmpeg jobs | none |
| G-20 | Camera path editor over `View3D.tsx` | none | same | same | headless capture | `@tatva/design` cameras |
| G-21 | Plan intake with confidence and review | none | `plans` interpret | plan intake rows | AI read via J-30 | `@tatva/design` DXF import |
| G-22 | Plan editor and 3D gaps | Phone 3D only after F-7 | `plans` | none expected | none | `@tatva/design` |
| G-23 | Export dialog | none | `plans` exports | export kinds | IFC with `web-ifc` (D-G-08), spreadsheet | none |
| G-24 | Credits UI, pricing state | Credits view | `credits` module (proposed) | credit ledger, grants | usage reconciliation | contracts |
| G-25 | Console admin workspace | none | admin routes, flag editing with audit | homepage slots | none | none |
| G-26 | Error and loading coverage | Same | Queue metrics endpoint, worker health | Index fixes (verify live) | `failed` handlers, health check, dead-letter view | none |
| G-27, G-28 | Journey tests | Phone walk script | none | none | none | none |

## 7. Future realtime service (D-G-06, G-16)

```
browser (Yjs doc per canvas) <--WebSocket--> realtime service (Hocuspocus, Railway)
                                                |  onAuthenticate: short-lived token minted by api
                                                |    (POST /canvas/documents/{id}/realtime-token, proposed)
                                                |  onLoadDocument: read elements via api or shared db library
                                                |  onStoreDocument: debounced write of element rows
                                                v
                                           Postgres (canvas_elements stay the source of truth)
```

Rules: the service never holds provider keys; tokens are scoped to one document and expire in minutes; role checks (viewer, commenter, editor) come from the api at token time; if the service is down, the canvas falls back to the batched-ops save path (`09_CANVAS.md` section 9). This is a new always-on service and needs the founder's approval of cost before G-16 builds it.

## 8. AI providers

| Capability family | Adapter today | Key state | Plug-in for G |
|---|---|---|---|
| Text and vision (brief, analysis, spec, turn, plan read, explain) | Anthropic | On staging until 20 Dec 2026 | G-21 plan reading uses it |
| Image edit (redesign, room edit) | Gemini, OpenAI image | Not supplied (D-EC-03) | G-11 completes dispatch, mask, composite |
| Segmentation | fal (refused for member photos) | Key not relevant until a non-training provider exists | G-11 chooses a provider whose terms do not train on inputs |
| Outpaint, upscale | none | n/a | G-11 adds adapters behind the same port |
| Video | none | n/a | G-18 port extension, two adapters after a written bake-off (D-G-07) |
| Embeddings | none | n/a | Gated on D-VD-01, D-VD-02 |

`data_left_india` is true for every real adapter today (region `global`); member-facing copy must keep the D-EC-2202 line.

## 9. Observability and operations gaps Track G inherits

| Gap | Evidence | Owner |
|---|---|---|
| No web Sentry | web audit section 9 | G-03 |
| Worker has no health check; one process runs all queues | worker audit section 6, risk 1 | G-26 |
| Exports queue has no `failed` handler | worker audit risk 4 | G-15 or G-26 |
| No queue metrics or failed-job view | worker audit risk 12 | G-26 (admin view in G-25) |
| Cost is an estimate at a hard-coded exchange rate | worker audit risk 5 | G-24 |
| Runbooks do not cover queues, provider outage, key rotation, storage restore | worker audit section 6.5 | G-26, G-28 |
| No production services | D-RW-14 | Founder's go-ahead after G-28 |

## 10. Principles that hold across the system

1. The API is the only writer of trust fields and the only holder of provider keys at request time; the worker holds keys for runs.
2. Every new user-owned table joins the deletion job J-10 and its test in the same prompt.
3. Every route has an access policy and is listed in `apps/api/test/route-coverage.test.ts`.
4. Every new feature has a `features.<name>` switch in the registry, off in production.
5. Long work is a job with real stages; clients poll; realtime is only for Canvas collaboration.
6. Migrations are forward-only, numbered from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md` at build time.
