# Tatva-native design

Rule: no shared interface is added until two callers need it. Every design below is labelled **Implemented** or **Proposed**.

## 1. Media derivatives (Implemented, PoC-N1)

| Item | Design |
|---|---|
| Product requirement | J-12 (MVP-D-096, NFR-10): every uploaded image is re-encoded without metadata into `original`, `display` (at most 1.5 MB) and `thumb` derivatives. D-P6-20 requires the same ladder for cropped derivatives. SEO-004 (P8) needs the public derivative's width and height |
| Problem | the ladder and encoder settings were written out twice (`process-file.ts`, `crop-render.ts` at `7727b8a`), the derivative size was not reported, and the crop arithmetic passed NaN or negative offsets on to the decoder for bad input |
| Public interface | `encodeDerivative(source: () => sharp.Sharp, spec: DerivativeSpec): Promise<EncodedDerivative>`; `cropToPixels(crop, width, height): PixelRect`; constants `DERIVATIVES`, `MAX_INPUT_PIXELS`, `DISPLAY_MAX_BYTES` |
| Input | a factory returning a fresh `sharp` pipeline over already decoded, metadata-free pixels; a spec `{ first: Rendition, ladder?: Rendition[], maxBytes?: number }` where `Rendition = { edge: number \| null, quality: number }` |
| Output | `{ bytes, width, height, rendition }` |
| Internal model | `DERIVATIVES.original` (no resize, q90); `display` (2048 q82, then 2048 q72, 1600 q70, 1280 q65 while over 1,572,864 bytes); `thumb` (640 q75). Progressive mozjpeg, never enlarged |
| Validation | `cropToPixels` refuses non-integer or non-positive image sizes and non-finite crop numbers with `CropGeometryError`; valid crops keep the exact previous arithmetic (rounded, clamped, at least 1 px) |
| Errors | `CropGeometryError` fails the BullMQ job, as a decoder error did before; no partial derivative is written because writes happen after all encodes |
| Dependencies | `sharp` 0.35.5 (already present) |
| Security | input is already re-decoded raw pixels from J-12; the crop render now decodes with `limitInputPixels: MAX_INPUT_PIXELS` (it used sharp's default of 268 MP before) |
| Tests | `apps/worker/src/media/derivatives.test.ts`: byte equality with the replaced code (oracle), determinism, reported size equals the decoded size, ladder steps, no enlargement, crop grid equality with the replaced arithmetic, crop bounds invariants, refusals. Existing J-12 and crop tests unchanged and passing |
| Owner | worker media (`apps/worker/src/media`) |

```mermaid
flowchart LR
  U[Upload in quarantine] --> V[J-12 checks: size, sha256, magic bytes]
  V --> D[sharp decode, 50 MP limit, rotate, drop metadata, raw pixels]
  D --> E1[encodeDerivative original]
  D --> E2[encodeDerivative display ladder]
  D --> E3[encodeDerivative thumb]
  E2 --> M[Moderation]
  C[Crop saved] --> R[renderCrop: decode original with limit]
  R --> P[cropToPixels]
  P --> E4[encodeDerivative display]
  P --> E5[encodeDerivative thumb]
```

## 2. Profile link safety (Parked, EXT-102)

Parked: no user-typed URL field exists (checked `packages/contracts/src/professionals.ts` and all migrations, 21 Oct 2026). Design kept for when a link field is added.


`classifyExternalUrl(raw: string): { ok: true, url: URL } | { ok: false, reason }` in `packages/core`. It allows only `https:`. It refuses userinfo, IP-literal hosts, `localhost`, non-ASCII hosts that are not punycode, and lengths over 2,048. This adapts the lexical-first idea of `craft-docpath`, applied to web links.

## 3. AI jobs (Proposed, A8 and A9)

- **Contract** (`packages/contracts/src/ai.ts`):
  - `AiCapability` enum;
  - `AiRequest` (capability, inputs as file ids, parameters);
  - `AiJob` with status `queued | running | succeeded | failed | cancelled`, `progress`, `error { code, retryable }`, `usage { provider, model, units, cost_paise }`;
  - `AiConsent` (user, destination, capability, data kinds, expires_at).
- **Module** (`apps/api/src/modules/ai`): `AiProvider` port with `submit`, `poll`, `cancel`, `estimate`.
- **Adapters:** one per vendor. Each must:
  - send the key only to its configured base URL and follow no redirects;
  - cap replies, time out, and retry only on retryable errors with idempotency keys.
- **Results:** handled as untrusted. The worker re-encodes them and moderation checks them. Nothing writes to payments, approvals or project state.

## 4. Floor-plan model (Proposed, CAD Studio)

- **Storage:** `plan.rooms[]`, each a closed polygon in integer millimetres, plus walls (centre line and thickness) and openings (wall id, offset, width, type).
- **Validation:** at least 3 vertices, no self-intersection, non-zero area, consistent winding (counter-clockwise).
- **Algorithms:** area and perimeter by shoelace formula; DXF export through a retained Rust DXF writer in an isolated process.
- **Separation:** measurements are never derived from photos.

## 5. Placement

| Layer | Owns |
|---|---|
| `packages/contracts` | zod schemas shared by API, web, mobile |
| `packages/core` | pure TypeScript rules (link safety, plan geometry) |
| `apps/worker/src/media` | pixel work (sharp now; an isolated Rust process later only on measured need) |
| `apps/api` | authorisation, state, consent, money; AI module |
