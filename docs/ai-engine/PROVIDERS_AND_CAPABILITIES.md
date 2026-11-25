# AI providers and capabilities

Written 24 Nov 2026 for Track G. Facts carry paths; the routing table in section 4 is **Proposed**. Model ids appear only where they are read from code or seeds, and the code itself says they were read from provider pages and are unverified against live keys. No price is stated here.

## 1. The port today

- One interface, `AiProvider`, in `packages/contracts/src/ai.ts` lines 680 to 695: `analyseImage`, `generateText`, `editImage`, optional `segment`, `estimate`, `health`, and `features: ProviderFeatures`.
- Adapters translate requests and responses only. Consent, PII strip, validation, cost and provenance belong to the gateway (`apps/api/src/modules/ai/gateway.service.ts`) and the worker (`apps/worker/src/ai/run.ts`). No tool or function-calling surface by design.
- Error kinds: `rate_limited`, `unavailable`, `timeout`, `policy`, `malformed`, `oversize`, `refused`, `bad_request`, `input_rejected` (`ai.ts` around line 641). Only `rate_limited` and `unavailable` retry or fail over.
- HTTP safety (`packages/ai/src/http.ts` `safeFetch`): allow-listed base URLs, no redirects, per-call timeout, response size cap, TLS required except loopback.
- Registry (`packages/ai/src/registry.ts`): resolves a capability through settings `ai.routes` (primary, fallback, model ids, region) and `ai.providers` (enabled). Adapters with `trains_on_inputs: true` are never resolved for photo capabilities (`room_redesign`, `room_edit`, `room_segment`, `room_analysis`, `reference_analysis`).
- Registration (`packages/ai/src/adapters.ts` `createAiRegistry`): `fake` only in `local` and `test`; each real adapter only when its key is present.

## 2. Adapter status

| Adapter | File | Ops | Mask | Seed | Long edge | Trains on inputs | Default model in code or seed | Live-key run in repo |
|---|---|---|---|---|---|---|---|---|
| `fake` | `fake.ts` | all four | n/a | n/a | n/a | false | `fake-*` | n/a (deterministic) |
| `anthropic` | `anthropic.ts` | `analyseImage`, `generateText` | n/a | no | n/a | false (terms read 23 Nov 2026) | `claude-opus-5-5` in code; seed 055 routes `claude-sonnet-5-5` | Key on staging (expires 20 Dec 2026); staging switch-on 22 Nov 2026 per the planning survey; no live-run record in the repo |
| `gemini` | `gemini.ts` | `editImage` | none (described) | no | 2048 | false | `gemini-nano-banana-2.1` (seed 055) | No: "model list call was not run" (line 30) |
| `openai-image` | `openai-image.ts` | `editImage` | guidance | no | 1536 | false (default API terms) | `gpt-image-2` (seed 055) | No (line 29) |
| `fal` | `fal.ts` | `segment` | n/a | n/a | n/a | **true** | `fal-ai/sam-3/image` | No; media hosts marked UNVERIFIED |

Cost: every adapter's `estimate()` uses hard-coded price lines at 95.71 INR per USD in four files; `ai_runs.cost_paise` is that estimate. Debt: moving prices to settings (`docs/10_IMAGE_ENGINE.md` section 8).

## 3. Capabilities today

From `AiCapability` (`ai.ts` lines 20 to 57) and `OPERATION` (`run.ts` lines 50 to 62):

| Capability | Port | Dispatched by J-30 | Route seeded |
|---|---|---|---|
| `room_analysis` | `analyseImage` | yes | anthropic (local: fake) |
| `room_redesign` | `editImage` | yes | gemini, fallback openai-image (seed 055) |
| `design_brief`, `moodboard`, `pro_brief`, `boq_draft`, `client_update` | `generateText` | yes | anthropic |
| `design_assistant`, `plan_brief`, `plan_edit`, `plan_explain`, `spatial_explain` | `generateText` | inline in API, not J-30 | anthropic |
| `plan_render` | `editImage` | yes | as redesign |
| `reference_analysis`, `design_spec`, `design_turn` | text or vision | per ARD prompts | anthropic `claude-sonnet-5-5` (seed 055) |
| `room_edit` | `editImage` | **no** | openai-image, fallback gemini (seed 055) |
| `room_segment` | `segment` | **no** | fal (refused for photos) |
| `room_check` | none | no | none |

Every capability is seeded off in `ai.capabilities`; `ai.providers` is seeded `{}` in seed 014; local and staging turn on by the environment rule.

## 4. Proposed routing table (Track G)

"Primary" and "fallback" are adapter names. New adapters are written as **candidate (bake-off)** and chosen under the named decision. Region column: every current real adapter reports `global`, so data leaves India.

| Capability | Prompt | Port | Primary | Fallback | Key needed | Region today | Gate |
|---|---|---|---|---|---|---|---|
| `room_analysis`, text capabilities | built | as today | anthropic | none | `ANTHROPIC_API_KEY` | global | key renewal before 20 Dec 2026 |
| `room_redesign`, style transfer, variations | G-11 | `editImage` | gemini | openai-image | `GEMINI_API_KEY`, `OPENAI_API_KEY` | global | D-EC-03 |
| `room_edit` (material, colour, replace, remove, add, lighting) | G-11 | `editImage` plus mask and composite | openai-image (guidance mask) | gemini (described, composite enforces) | as above | global | D-EC-03 |
| `image_generate` (text-to-image) | G-11 | `generateImage` (new) | openai-image or gemini, chosen by G-11 eval | the other | as above | global | D-EC-03; verify both vendors' text-only endpoints at build |
| `image_outpaint` | G-11 | `editImage` on padded base | openai-image | gemini | as above | global | D-EC-03 |
| `image_enhance` | G-11 | deterministic sharp (no provider) or `editImage` | none (basic tier) | openai-image (AI tier) | none for basic | local for basic | none for basic |
| `image_upscale` | G-11 | `upscale` (new) | candidate (bake-off), else deterministic resize labelled "enlarged" | none | candidate's key | to verify | founder approval of a new vendor |
| `room_segment` | later | `segment` | a segment adapter whose terms do not allow training on inputs (candidate) | none | candidate's key | to verify | stays off while only fal exists |
| `image_to_video` | G-18 | `startVideo`, `pollVideo`, `cancelVideo` (new) | candidate (bake-off, `docs/11_ANIMATION_VIDEO.md` section 4.4) | second candidate | candidate's key | to verify | D-G-07 |
| Plan reading suggestions | G-21 | `analyseImage` | anthropic | none | `ANTHROPIC_API_KEY` | global | existing consent; suggestions only |
| `plan_render` | G-22 | `editImage` with the 3D picture as base | gemini | openai-image | as redesign | global | D-EC-03 |

Fallback rule unchanged: only after the full retry ladder on `rate_limited` or `unavailable`.

## 5. Keys

| Variable | Read by | State on staging (24 Nov 2026) | Needed for |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | api (presence), worker | present, expires 20 Dec 2026 | text, vision, plan suggestions |
| `GEMINI_API_KEY` | api (presence), worker | absent | image routes; candidate video |
| `OPENAI_API_KEY` | api (presence), worker | absent | image routes; candidate video. A 403 until organisation verification maps silently to `NO_ADAPTER`; G-11 should surface it as "not set up: provider account not verified" |
| `FAL_KEY` | api (presence), worker | absent | segmentation (refused for photos) |
| New video and upscale keys | worker only | n/a | chosen in bake-offs |

Rules: keys are Railway variables set by the founder; never in the repository, never on a client, never shown in the console (presence only). The API holds keys only to report presence (`feature-flags.service.ts`); G-26 should replace that with a presence flag the worker publishes, so the API needs no key at all (`docs/deploy.md` says the API never holds a provider key, which the code contradicts). Names in `docs/deploy.md` and `apps/worker/.env.example` (`AI_ANTHROPIC_API_KEY`, `AI_GEMINI_PROJECT`, `AI_GEMINI_LOCATION`, `AI_GEMINI_CREDENTIALS`) are read by no code and should be corrected.

## 6. Region and data residency

- `dataLeavesIndia(region)` is false only for `asia-south1`, `ap-south-1` and `local` (`registry.ts`). Every real adapter reports `global`, so `ai_runs.data_left_india` is true for every real run.
- Member photos may leave India only under D-EC-03 and the consent version on the run. Counsel on cross-border transfer under DPDP is open (D-RW-01). The privacy notice must name the transfer before real members use AI.
- Video (D-G-07) follows the same rule; the bake-off records each candidate's stated processing region and retention, as read from its terms on the build date.
- A provider that offers India-region processing should report its real region so `data_left_india` becomes false for its runs; this is verified per adapter, never assumed.
- Training: adapters whose terms allow training on inputs stay refused for every member photo, video source and plan upload (extend `PHOTO_CAPABILITIES` with the new image and video capabilities).
- Retention at the provider: recorded per adapter in `features.terms_source` and `terms_read`; the console shows it (`docs/14_ADMIN.md` section 8).
