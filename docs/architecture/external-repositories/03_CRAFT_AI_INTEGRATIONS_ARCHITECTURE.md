# 03 craft-ai-integrations architecture

| Field | Value |
|---|---|
| Repository | https://github.com/storytold/craft-ai-integrations, archive 0.1.0, head `ea85917a…` (archive matches a same-day GitHub fetch at this head) |
| Full audit | `/Volumes/Crucial/Tatva/tatva-integration-research/reports/03_CRAFT_AI_INTEGRATIONS_AUDIT.md` |
| Confidence | high for tests and structure; **no adapter has been verified against a real provider**, per upstream `docs/STATUS.md` |

## 1. In plain English

A layer that lets the Craft desktop apps talk to AI services. It has a well-designed vocabulary (what an AI ability is, what a job's states are, what the user consented to) and connectors for several AI companies. It runs inside a desktop app and keeps keys in the computer's keychain, and its authors say no connector has been tried against a real service. Tatva should copy its design into Tatva's own server code and not run it.

## 2. Structure

| Group | Crates | Runtime |
|---|---|---|
| Contract | `craft-ai-core` (8,860 lines, newer than craft-libs' copy), `craft-ai-features` | pure, wasm32 compiles (checked) |
| Client runtime | `craft-ai-client` (11,437 lines) | native, in-process; wasm32 fails (`getrandom`, sockets) |
| Desktop stores | `craft-ai-native` (OS keychain via `keyring`, passphrase file, environment; shared store; consent and history files) | native desktop |
| HTTP | `craft-ai-http` (`ureq` + `rustls` + platform verifier) | native |
| Hosted adapters | `craft-ai-openai`, `craft-ai-bfl`, `craft-ai-vertex`, `craft-ai-seedance`, `craft-ai-artcraft`, `craft-ai-declarative` | native |
| Local engines | `craft-ai-comfyui`, `craft-ai-comfy-env`, `craft-ai-sam3`, `craft-ai-engine` | native, loopback |
| Media | `craft-ai-media` (persist short-lived result URLs with SSRF guards) | native |
| UI | `craft-ai-egui` | desktop |

## 3. Traced workflow: an app asks for an image edit

| Step | File and line | What happens |
|---|---|---|
| Can it run? | `crates/ai-client/src/client.rs:313` `status(&role)` | resolves the role's binding to a connection and model |
| Plan | `client.rs:455` `plan(&role, request)` | validates the request against the model spec (`crates/ai-core/src/request.rs:86` `validate`) and builds a `Disclosure` of what will be sent where |
| Consent | `crates/ai-core/src/consent.rs:140` `grant`, `:145` `grant_until` | consent per app, connection, destination, capability and data kinds, with optional expiry |
| Start | `client.rs:484` `start(&plan, &ledger)` | refuses without consent; calls the provider |
| Submit | `crates/ai-openai/src/lib.rs:191` `submit` | builds `/images/edits` multipart (`src/images.rs:166`, boundary chosen to appear nowhere in the data at `:176`) |
| HTTP | `crates/ai-openai/src/http.rs:42` `max_redirects(0)`; `:106` `post`; `:209` `map_status` (surfaces `retry-after` on 429 only) | key only to the configured base; redirects refused; bodies capped |
| Poll and cancel | `lib.rs:216` `poll`, `lib.rs:223` `cancel` | job state `Queued`, `Running{percent}`, `Succeeded`, `Failed{error}`, `Cancelled` |

## 4. Maturity

| Capability | Status |
|---|---|
| Contract, validation, consent, history | Verified implemented (215 + 221 tests here) |
| OpenAI-compatible text (streaming, tools) and images (generate, edit, inpaint) | Partially verified: 76 tests against scripted servers; never a real provider |
| BFL, Vertex, Seedance, ArtCraft adapters | Prototype (3 to 5 tests each, scripted) |
| ComfyUI and SAM 3 local | Partially verified upstream on one Windows machine; SAM 3 checkpoint licence blocked for Tatva |
| Cost estimation | Interface only (`Provider::estimate` returns `None`) |
| Vision input, embeddings | Interface only (capability ids, no adapter) |
| Server or daemon shape | Planned, not found ("no wire format is defined") |

## 5. What Tatva takes

The capability ids, the request validation rule, the job states and events, the consent scope with expiry, the history record, and the provider safety rules (key only to the configured base URL, never follow redirects, plain http only for loopback, cap replies, inline inputs only, refuse unsupported requests before sending). All re-expressed in zod and NestJS. Nothing linked.
