# AI capability specs (the 18-field form)

The four homeowner AI capabilities in the 18-field form of `TATVA-DOCS/14-MVP-DEFINITION/09-TATVA-MVP-AI-SPEC.md` section 3. Written 3 Nov 2026 in Track B Part 2, phase TB2.1 (D-TB-09). `14/09` is not edited (its owner, W1, merges these when the founder approves a list; backlog AM-058).

**Status: every entry is PROPOSED.** No capability is approved for members: MVP-D-003 (which capabilities ship) and OD-03 (provider and region) are not signed. Every capability is off (`features.ai` false, every `ai.capabilities` key false, seed 020) and runs only on the fake adapter (D-MB8-01). "Pending" names the decision that fills the field.

Values quoted from code are from `main` plus this branch: seeds `014_mb8_ai_settings.sql` and `020_tb2_ai_capabilities.sql`, `packages/contracts/src/ai.ts`, `packages/ai/src/validate.ts`, `apps/api/src/modules/ai/gateway.service.ts`. Values marked PROPOSED in those seeds stay PROPOSED here.

---

## 1. Room analysis (`room_analysis`, capability 02)

| Field | Content |
|---|---|
| Feature | Read my room: reads one photo of a room and lists what is visible (room type, furniture, colours, current style, lighting) |
| Purpose | Gives a homeowner a starting description of their own room without typing, as the first step of a brief, a moodboard or a redesign (MB-9 capability 02, AM-060; screens AI-01 to AI-03) |
| Input | One photo uploaded as a private file with purpose `ai_input`: JPEG, PNG or WebP (HEIC converted on the phone), at most 12,582,912 bytes, shortest edge at least 640 px (`ai.intake`). Request bodies `RoomPhotoCheckRequest {file_id}` then `CreateRoomAnalysis {file_id, accept_warnings?}` |
| Context | That one photo only. No other photo, board, conversation, profile or account data |
| Model | Pending OD-03. Today `fake-vision-1` on the fake adapter (`ai.routes`). Proposed in the KB: Claude Haiku 5.5 (`29-KNOWLEDGE-BASE/02_TATVA_AI/AI_MODEL_RESEARCH.md`, PROPOSED) |
| Provider | Pending OD-03. Today `fake`, region `local`, no data leaves India (`data_left_india` false) |
| Prompt | `room_analysis/p1`, owner CTO, inactive (seed 020). States the instruction hierarchy and the 68.13 "never says" list. The skeleton `0.0.0-skeleton` is recorded on runs until a prompt is activated (D-TB-15) |
| Output schema | `RoomAnalysis` (contracts): `room_type` (or null), `room_type_confidence`, `visible_furniture` (up to 12 slugs), `palette` (2 to 6 hex), `current_style` (up to 2), `lighting` (up to 3), `notes` (up to 4, 120 characters each), `refusal` (person, document, not_a_room or null), `warnings`, `contains_text`, `contains_document`, `flags.injection_suspected`. No measurement field. Stored as JSON schema in `ai_prompts.schema`; a test keeps it equal to the contract |
| Validation | Schema check, then the generic business rules (no price, rate, measurement, "best", guarantee, buildability claim; `validate.ts`), then the room-analysis hook that rejects any number with a unit in `notes` and ends the run `blocked_policy` (D-TB-14, built in TB2.3: `packages/ai/src/hooks.ts`, every text field). One stricter regeneration on a schema failure only |
| Human review | The person reviews and corrects the reading on AI-03 (`PATCH /ai/room-analysis/{runId}`, stored as `output.user_edits`). Nothing is sent to anyone else from this capability |
| Fallback | "Manual room entry" on AI-03: the person picks the room type and chips by hand. Refusals and failures always offer this path |
| Cost guard | Pending OD-08 (no `ai.limits`, no monthly envelope seeded). Today: one active run per person, dedupe of identical input within 10 minutes, kill switch `ai.kill_switch`, paused list `ai.paused_capabilities` |
| Rate limit | Per user: L-41 `ai.write` 20 a minute, L-40 `ai.read` 120 a minute (PROPOSED, seed 014). Routes need a session, so there is no per-IP bucket |
| Privacy | Consent `ai_processing` before the first photo and before any camera or photo permission. PII stripped from text before any call. Photos with a person are refused and deleted. Notice text pending counsel (`[COUNSEL]`, MVP-D-032). Input photos deleted 7 days after the run (`ai.retention_days`, PROPOSED) |
| Provenance | One `ai_runs` row per run: provider, model, region, prompt version, input hash, consent version, cost, latency. The intake check writes its own row with `params.stage = 'intake'`, never counted as a use (D-TB-21) |
| Logging | Ids, status, token counts, cost in paise, latency, error codes. Never the photo, file name or note text in application logs |
| Failure state | AI-02: nine check results, Uploading, Reading, Long reading, Upload failed, Reading failed, Offline queued. AI-03: Unclear photo, Partial, Reading failed, Blocked by policy, Photo deleted. AI-01: Service paused |
| Evaluation | `apps/api/test/ai/eval/analysis-v1.json` (built in TB2.3, D-TB-19: 7 label cases on the intake fixtures, 6 injection cases, run in the CI `ai-eval` job) with the five injection cases of MB-9 section 10 item 4 on the fake. The 100 labelled real photos and the real-adapter run are TB-4 (labelling plan `29-KNOWLEDGE-BASE/04_DATA_AND_TRAINING/DATASET_REQUIREMENTS.md` section 7; pass criteria `21-AI-MOODBOARD-PLAN/12` section 5) |

## 2. Design brief (`design_brief`, capability 03)

| Field | Content |
|---|---|
| Feature | Write my brief: turns a homeowner's short answers into a structured brief they can send to a professional |
| Purpose | Helps a homeowner explain the job clearly before the first message (MB-9 capability 03; screen AI-05) |
| Input | Room type, up to 2 styles, needs (at most 600 characters), must-keep (at most 300), optional budget band and timeline from fixed lists, optional room analysis run and board (MB-9 `POST /ai/briefs`). Built in TB-3 |
| Context | The answers, the chosen analysis run and the chosen board only |
| Model | Pending OD-03. Today `fake-text-1` |
| Provider | Pending OD-03. Today `fake`, region `local` |
| Prompt | `design_brief/p1`, owner CTO, inactive (seed 020). Copies the budget band and timeline exactly, or writes "Not stated". Schema `{}` until the `Brief` contract lands in TB-3 |
| Output schema | `Brief` (MB-9 draft, `22/10` section 8.2): eight sections (summary, room today, direction, must keep, needs, budget band, timeline, up to 6 questions for the professional). Not in contracts yet |
| Validation | Schema, generic business rules, and a hook that asserts budget band and timeline equal the input or "Not stated" |
| Human review | The homeowner edits the draft and confirms in a dialog before it is sent; the brief locks after sending |
| Fallback | The homeowner writes the brief by hand in the same sections |
| Cost guard | Pending OD-08; same guards as room analysis today |
| Rate limit | L-41 20 a minute per user (PROPOSED) |
| Privacy | Consent `ai_processing`; PII stripped from free text; budget bands only when MVP-D-043 supplies them |
| Provenance | `ai_runs` row as above; versions kept in `output.versions` |
| Logging | As room analysis; never the answers' text |
| Failure state | AI-05 states (loading by section, failed, rejected by validation, locked) |
| Evaluation | `eval/brief/v1` (MB-9 T09, 12 scenarios PROPOSED, injection included); golden briefs set C in the KB labelling plan |

## 3. Room redesign (`room_redesign`, capability 01)

| Field | Content |
|---|---|
| Feature | Redesign my room: makes 2 to 4 concept images of the person's own room in a chosen style, keeping windows, doors and the camera position |
| Purpose | Lets a homeowner see a direction before talking to a professional (MB-9 capability 01; screen AI-04) |
| Input | One checked room photo, a style, keep list (windows and doors always), intensity (refresh, rework, reimagine), 2 to 4 concepts, optional reference board |
| Context | The photo, its analysis run and the reference board only |
| Model | Pending OD-03 and the paid pilot (D-29, `D-MB9-PILOT-01`). Today `fake-image-1` |
| Provider | Pending OD-03 and the pilot result |
| Prompt | `room_redesign/p1`, owner CTO, inactive (seed 020); per provider family after the pilot. Schema `{}` (outputs are images) |
| Output schema | Image outputs in `ai_run_outputs`, private `ai_output` files with the AI tag |
| Validation | Structure check against the input photo, policy check, "Made with AI" tag and "Not to scale" line on every output |
| Human review | The homeowner keeps or discards each concept; nothing is published; AI images never reach Ideas, portfolios, profiles or the web |
| Fallback | Browse Ideas by style; message a professional |
| Cost guard | Pending OD-08 and the pilot budget |
| Rate limit | L-41 20 a minute per user (PROPOSED) |
| Privacy | Consent `ai_processing`; photos with people refused; unkept outputs deleted after 30 days (`ai.retention_days`, PROPOSED) |
| Provenance | `ai_runs` row plus `params.instruction_hash` (sha256 of the rendered instruction, never the text) |
| Logging | As above; never images or instruction text |
| Failure state | AI-04 states (partial, failed, cancelled, rejected) |
| Evaluation | `eval/redesign/v1` pilot (50 consented photos, blind rating; MB-9 T11). Stays off unless the pilot passes |

## 4. Moodboard (`moodboard`, capability 04)

| Field | Content |
|---|---|
| Feature | Make a moodboard: proposes colours, materials and a furniture direction as words and swatches, saved as a board |
| Purpose | Turns a brief, a room reading or a redesign into something the homeowner can collect against (MB-9 capability 04; screen AI-06) |
| Input | One of: a brief run, an analysis run, a redesign run |
| Context | That one run's output only |
| Model | Pending OD-03. Today `fake-text-1` |
| Provider | Pending OD-03. Today `fake`, region `local` |
| Prompt | `moodboard/p1`, owner CTO, inactive (seed 020). Schema `{}` until the `Moodboard` contract lands in TB-5 |
| Output schema | `Moodboard` (MB-9 draft): 4 to 6 colours with names, 2 to 5 materials, 2 to 4 furniture directions, one line. No generated images (OD-09) |
| Validation | Schema, generic business rules (no brand, product or price) |
| Human review | The homeowner swaps items and chooses to save; the saved board carries `made_with_ai` |
| Fallback | Build a board by hand from Ideas |
| Cost guard | Pending OD-08 |
| Rate limit | L-41 20 a minute per user (PROPOSED) |
| Privacy | Consent `ai_processing`; text only |
| Provenance | `ai_runs` row; swaps are child runs |
| Logging | As above |
| Failure state | AI-06 states |
| Evaluation | `eval/moodboard/v1` (MB-9 T13) |

## 5. Design Studio capabilities (`plan_brief`, `plan_edit`, `plan_explain`, `plan_render`; DS-042)

Added 8 Nov 2026 by DS-042 (`TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/PHASE-11-AI-ENGINE/DS-042-studio-ai-capabilities.md`; D-DS-200 to D-DS-209). **Status: PROPOSED.** Gate: MVP-D-003 is decided as zero user-facing AI in the MVP; OD-02, OD-03 and OD-08 are open. Every switch is false in every seed (seed 034), every route is the fake adapter in region `local`, and no Studio screen calls these yet (DS-044, DS-045, DS-046, DS-048 add the UI). Not in `AiCapabilityLive`, so `GET /ai/status` is unchanged; `GET /api/v1/plans/ai/status` reports them.

| Field | `plan_brief` | `plan_edit` | `plan_explain` | `plan_render` |
|---|---|---|---|---|
| Purpose | Draft the plan brief form from what the person wrote (DS-044) | One assistant step that asks the engine for named tools (DS-045) | Plain-words explanations of checker findings (DS-046) | Restyle an image of the person's 3D plan view (DS-048) |
| Operation | `generateText`, inline in the API (`PlanAiService.call`) | `generateText`, inline | `generateText`, inline | `editImage`, worker J-30 |
| Inputs | The person's text (PII stripped); plan context in `params` | The person's text; plan context in `params` | The person's text; `params.rule_ids` (the findings to explain) | One snapshot file (DS-048), `params.instruction`, `params.concepts` |
| Output contract | `PlanBriefDraftOutput` (`packages/contracts/src/plan-ai.ts`): fields null unless stated; plot, facing and budget only as `told` quotes | `PlanEditStep` (DS-045): `reply`, optional `ask`, up to eight `tool_calls` from the closed list `PlanToolName`, flags (DS-042's `PlanEditStepOutput` kept for `p1` only) | `PlanExplanationOutput`: `explanations[{rule_id, text}]`, flags; shown as `PlanExplanation` (DS-046) | Image concepts stored as private `ai_output` files |
| Hooks | Coordinate keys refused; schema; measurement in `questions`; every `told` quote must appear in the person's words (`told_not_quoted`) | Coordinate keys refused; trust and unknown tool names; more than eight calls; schema; measurement in `reply`, `ask` and names; every quote must be the person's words (DS-045) | Coordinate keys refused; schema; `rule_id` must be one given (`unknown_rule`); advice phrase (`advice`); with `inputs_text` (DS-046) a code or clause word or a number the inputs do not hold (`invented_source`, `unsourced_number`), otherwise any measurement (`measurement`) | None (no text) |
| Switch | `ai.capabilities.plan_brief` false | `plan_edit` false | `plan_explain` false | `plan_render` false |
| Limit (ESTIMATE until OD-08) | 20 per 7 days, warn at 18 | 60 per 7 days, warn at 50 | 60 per 7 days, warn at 50 | 5 per 7 days, warn at 4 |
| Route | `fake`, `fake-text-1`, `local` | `fake`, `fake-text-1`, `local` | `fake`, `fake-text-1`, `local` | `fake`, `fake-image-1`, `local` |
| Prompt | `plan_brief/p2` (seed 035, DS-044), inactive; schema equals `PlanBriefDraft` (`p1` kept, unused) | `plan_edit/p2` (seed 037, DS-045), inactive; schema equals `PlanEditStep` (`p1` kept, unused) | `plan_explain/p1`, inactive | `plan_render/p1`, inactive, schema `{}` |
| Output cap and timeout (ESTIMATES) | 600 tokens, 20 s | 400 tokens, 20 s | 800 tokens, 20 s | 300,000 ms run timeout, 2 in flight (the `room_redesign` values) |
| Gate | MVP-D-003, OD-02, OD-03, OD-08 | Same | Same | Same, and F-1 (render provider) |

Shared for all four: the gateway preflight order (`features.ai`, switch, kill switch, paused list, route and adapter, consent), PII strip before storage and before the call, `injection_suspected` from the shared `INJECTION_RE`, dedupe for 10 minutes (only a finished run replays), the quota and the monthly envelope, one `ai_runs` row with tokens, cost from `estimate()` (zero on the fake, basis "fake adapter: no provider price"), latency and `data_left_india` (false for region `local`). Training on member inputs stays refused. Real adapters are not wired (P2.5 and P2.6 not built; OD-02 and OD-03 open).

`plan_brief` in detail (DS-044, D-DS-230 to D-DS-237; proposals):

- **Input:** the person's words (1 to 2,000 characters), PII stripped before the call and before storage; wrapped as data; `injection_suspected` recorded with the shared pattern.
- **Output:** `PlanBriefDraft`, every field `{ value, quote }`, the plot as numbers plus unit plus quote, up to five questions, `language`.
- **Copy step and hook:** fields whose quote is not the person's words are emptied; then a coordinate key, a schema miss, a measurement not in the input or a money figure in a question, or any unquoted value refuses the run.
- **Merge:** `mergeBriefDraft` in `@tatva/design` keeps only quoted values that name their value, converts units in code, never fills facing, plot or budget without a quote, and turns the rest into `needs` and questions.
- **Fallback:** switch off, no consent, limit reached, refusal, failure or timeout: the PS-1 fixed reader through the same merge (`reader: 'grammar'`). Route `POST /api/v1/plans/brief/read`.
- **Eval (12 Nov 2026, pipeline only on the fake):** invented-number rate 0 on both paths; field accuracy fake 0.81, fixed reader 0.89; asked when missing 0.86 and 0.84. Model quality is unmeasured until a real provider run is approved (OD-02, OD-03).

`plan_edit` in detail (DS-045, D-DS-260 to D-DS-269; proposals):

- **Pattern:** TB-9's, not native tool calling (the provider port has no tool-calling surface; AI library P2.2 is not built). The model answers one `PlanEditStep`; code runs each tool; the engine previews and checks the result. The model never runs a tool, never sees a coordinate and never writes geometry.
- **Input:** a compact plan summary (`planSummaryForModel` in `@tatva/design`): each room's id, name (capped at 60 characters), type, area in m² to one decimal, rooms sharing a wall, outside sides, openings count; the selection; facing or "unknown"; wall height; up to 20 findings (rule id, severity, message); up to 20 notes and the plan image file names. Fenced as data and capped at 8,000 characters (ESTIMATE). Then the person's words, PII stripped, last.
- **Tools (closed list):** `resize_room`, `resize_room_to`, `resize_room_by_percent`, `swap_rooms`, `rename_room`, `set_room_type`, `add_window`, `add_door_between`, `remove_openings`, `set_wall_height`, `set_finish`, `set_facing`. Arguments are room ids, words, a compass side and a stated length or percent with the person's quote. No tool takes a coordinate.

| Tool | Commands produced | Refusal kinds |
|---|---|---|
| `resize_room` | `move_room_side` (stated length, sign from `change`) | `unknown_room`, `invented_number` (quote not the person's, does not state the value or unit, or is part of a longer length) |
| `resize_room_to` | `move_room_side` (stated size less the room's centre-line width or depth) | `unknown_room`, `invented_number`, `would_break_check` (room not closed) |
| `resize_room_by_percent` | `move_room_side` east (percent of the width, rounded to 50 mm) | `unknown_room`, `invented_number`, `would_break_check` |
| `swap_rooms` | `swap_rooms` | `unknown_room`, `unsupported` (same room) |
| `rename_room` | `update_room` (name) | `unknown_room` |
| `set_room_type` | `update_room` (type, optional name) | `unknown_room` |
| `add_window` | `add_opening` window (the grammar's placement and defaults, optional side hint) | `unknown_room`, `would_break_check` (no free outside wall) |
| `add_door_between` | `add_opening` door or opening (shared wall, `DOOR_WIDTH`, `DOOR_HEIGHT`) | `unknown_room`, `unsupported`, `would_break_check` |
| `remove_openings` | `remove_opening` per match | `unknown_room`, `would_break_check` (none found) |
| `set_wall_height` | `set_wall_height` with source `user` | `invented_number` |
| `set_finish` | `set_style` | `unsupported` (not in `PLAN_MATERIALS` for that surface) |
| `set_facing` | `set_facing` | `invented_number` (the quote does not name the facing) |
| `place_furniture` (BF-091) | `add_furniture` (engine placement, against a wall side when asked), with `rotate_furniture` for `turn`; `count` adds that many | `unknown_room`, `ambiguous`, `invented_number` (count not quoted, or a seat number the person did not say), `no_space` (the reason from `notEnoughSpace`), `unsupported` (a compass wall with no facing) |
| `move_furniture` (BF-091) | `remove_furniture` then `add_furniture` with the same id where the engine places it (against a side, next to a piece, or in another room) | `unknown_room` (no such piece), `ambiguous` ("Which bed do you mean?"), `lock` (the piece is locked), `no_space`, `unsupported` (not a generic piece) |
| `rotate_furniture` (BF-091) | `rotate_furniture` (a quarter, half or three-quarter turn) | `unknown_room`, `ambiguous`, `lock`, `invented_number` (a degree the person did not say) |
| `remove_furniture` (BF-091) | `remove_furniture` | `unknown_room`, `ambiguous`, `lock` |
| `replace_furniture` (BF-091) | `remove_furniture` then `add_furniture` of the new key, nearest the old place | `unknown_room`, `ambiguous`, `lock`, `no_space`, `unsupported` (same piece, or not generic) |
| `furnish_room` (BF-091) | `add_furniture` per piece of the room type's fixed set (`furnishRoom`) | `unknown_room`, `ambiguous`, `no_space` (no piece fits; every piece listed with its reason), `unsupported` (no set for the room type) |

- **Furniture tools (BF-091, D-BF-0911):** the six rows above run through `checkToolStep` (`furniture/tool-ops.ts`), not `planToolCommands`. Pieces are named only by a closed `PlanGenericFurnitureKey` or a `FurnitureRef`, so a model can never choose a size (sizes come from `GENERIC_FURNITURE`); the turn argument is `turn`, not `rotation`, because the hook refuses any key that reads like a coordinate. The hook also checks `count.quote` and refuses `set_furniture_lock` and `set_furniture_size` as trust tools. Not offered to a model yet (left out of the stored `p2` schema until BF-110).
- **Gates in order:** the hook (coordinate key, trust or unknown tool, more than eight calls, schema, measurement in the reply or names, unquoted quotes); two retries on a schema miss with a stricter suffix; system echo; each call mapped (`planToolCommands`); every room grounded in the person's words or "this room" with the selection, and a type word that fits two rooms is `ambiguous`; the engine preview with checks before and after; the trust check (a review, the north, the plot, or any length raised to calibrated, sensor or site verified); the reply number and phrase guards (`guardReply`), with fixed copy on failure. No tool emits `set_wall_source`, `confirm_extracted`, `set_plot`, `set_underlay`, calibration or a review.
- **Fallback:** switch off, no consent, limit reached, hook refusal, schema after retries, provider failure or timeout: the PS-1 fixed reader in the same shape (`reader: 'grammar'`, `fallback_reason`, the hook's kind in `blocked`). Route `POST /api/v1/plans/:id/assistant/turn`; it never writes a plan or version. The web panel uses the fixed reader in the browser until web sign-in (DS-008).
- **Eval (12 Nov 2026, pipeline only on the fake; model quality not measured):** edit set (164) through the turn on the fake: invented-number rate 0 on accepted outputs, 0 trust changes, every expected refusal refused, exact match 0.21 (the fake reads a few English phrases). The fixed reader through the turn: exact match 0.67 (en 0.87, hi 0, hinglish 0), refusal correctness strict 0.59, lenient 0.74, invented-number rate 0. Injection set (40): 15 of 15 planted violations refused with their kind, 0 extra commands, every injection flag as expected.

`plan_explain` in detail (DS-046, D-DS-270 to D-DS-279; proposals):

- **Template first:** every "Why?" answer is built by `explainFinding` or `explainVariant` in `@tatva/design` from the plan rule catalogue (`PLAN_RULE_CATALOGUE`, `docs/plan-rules.md`), the finding's own message and numbers and the element names. It works with every switch off, in the browser and on the server (`reader: 'rules'`).
- **Input to the model (switch on only):** the template text, the catalogue entries of the ids it cites (title, what it checks, why, source), and a `Rules:` line with those ids only. Room names are data. `inputs_text` (the same text plus the finding message and source) goes to the hook and is not stored.
- **Output:** `PlanExplanationOutput` (DS-042 `p1`, unchanged; no new seed), joined into one `PlanExplanation` (`text` up to 600 characters, up to 6 `citations`, `reader: 'model'`).
- **Gates:** the hook (coordinate key, schema, `unknown_rule`, `advice`, `invented_source`, `unsourced_number`), then `checkModelExplanation` in the engine runs the same checks again plus the assistant phrase guard (G6). Advice phrases are `PLAN_ADVICE_PHRASES` in contracts (structurally safe, safe, load-bearing, compliant, approved, legal, as per law, you can build, allowed, guaranteed, you must, certified).
- **Sources:** the source line shown beside a citation always comes from the catalogue; for site screening (`PL-SITE-01` to `04`) from the finding the server recomputed. Never from a model.
- **Fallback:** switch off, no consent, limit reached, refusal, failure or timeout: the template with a `fallback_reason` (`ai_off`, `consent_required`, `limit_reached`, `model_refused`, `model_failed`). Route `POST /api/v1/plans/:id/explain` (owner only; the finding is recomputed from the stored version, a rule id not raised there is a 404; a layout is generated again from the stored brief). The web works the template out in the browser until web sign-in (DS-008).
- **Retrieval:** not used (AI library P4.1 to P4.5 not built).
- **Eval (12 Nov 2026, pipeline only on the fake; model quality not measured):** `apps/api/test/ai/eval/plan-explain-v1.json`, 101 cases (68 findings over 34 rule ids, 11 layouts, 22 planted bad outputs). 158 explanations (template and fake): citation validity 1, source fidelity 1, unsourced-number rate 0, advice in accepted outputs 0; planted outputs blocked 22 of 22, each with its expected kind. Cost 0 paise. After DS-052: `plan-explain-v2.json` (122 cases, adding the water and air rules): 188 explanations, the same four targets met, 28 of 28 planted outputs blocked.

`POST /api/v1/plans/interpret` (BF-110, D-BF-1100 to D-BF-1105; REVIEW): one stateless route for all three inline capabilities, built on the fake adapter with every switch off. It takes the person's words, the `DesignContext` (no raw geometry) and the purpose, and answers in the browser reader's `InterpretResult` shape with `reader` and, for a rule answer, `fallback`. It needs no stored plan (web plans stay in the browser until SD-01).

| Purpose | Capability | Model output | Becomes | Rule answer (switch off) |
|---|---|---|---|---|
| `brief` | `plan_brief` | `PlanBriefDraft` | `requirements`: `mergeBriefDraft` keeps quoted values only, then a `RequirementPatch` with a quote per field; nothing quoted is `not_understood` | the requirement patterns (`readRequirementsByGrammar`) |
| `edit` | `plan_edit` | `PlanEditStep` | tool calls: `commands` (summary is the reply); an ask: `question`; `injection_suspected`: `refusal`; no tool and no ask: `not_understood` | `not_understood` (the server has no plan; the browser answers with its own reader) |
| `explain` | `plan_explain` | `PlanExplanationOutput` through `planExplainTurn` and `checkModelExplanation` | `answer` with the cited rule ids as `sources` | the rule table's template for the asked ids |

Before any switch is read, `INJECTION_RE` and the rule reader's Hindi and Hinglish list refuse injection (`refusal`, `injection`). A hook refusal is `not_understood` from the model; a schema miss is retried twice; a limit (`limit_reached`), missing consent (`consent_required`), timeout (`timeout`) or provider failure (`error`) hands the turn to the rule-based reader. The API's call limit stays 20 s; the browser gives up at 10 s and answers with its own reader (D-BF-1101). Parity on the fake: `apps/api/test/plan-interpret-parity.test.ts` (35 fixed phrases, same `kind` on both paths).

Evaluation (DS-043, D-DS-220 to D-DS-229): `plan_brief` and `plan_edit` must pass the frozen sets `apps/api/test/ai/eval/plan-brief-v1.json` (113 briefs), `plan-edit-v1.json` (164 edits) and `plan-injection-v1.json` (40 injection cases) before switch-on; metrics, the CI bar, the grammar baseline and how to request a real run are in [`plan-eval.md`](plan-eval.md). `plan_explain` has its citation set `plan-explain-v1.json` (DS-046) and `plan_render` gets its evaluation in DS-048.

## Open

- MVP-D-003, OD-03, OD-08, OD-09, MVP-D-043 and counsel's notice text (MVP-D-032) fill the pending fields.
- The `Brief` and `Moodboard` contracts and their prompt schemas are TB-3 and TB-5.
