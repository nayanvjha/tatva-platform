# Studio AI evaluation harness (DS-043)

Written 8 Nov 2026 by DS-043 (`TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/PHASE-11-AI-ENGINE/DS-043-studio-ai-evaluation-harness.md`; decisions D-DS-220 to D-DS-229, all REVIEW). **Status: round 0 run on the fake adapter and on the PS-1 grammar only.** No real provider was called: OD-02 and OD-03 are open, and no real adapter exists in `packages/ai`.

Every Studio AI capability (`plan_brief`, `plan_edit`, later `plan_explain`) must pass these sets before its switch can be turned on. Model quality is not measured on the fake: round 0 proves the pipeline and records the grammar baseline any model must beat.

## 1. The sets (frozen)

All three live in `apps/api/test/ai/eval/`, were committed before any runner code (git order in the DS-043 record), and carry `set`, `round` "0 (fake and grammar)", `frozen_at` 2026-11-08, `note` and `pass_criteria`. Changing a frozen set needs a new `-v2` file and a D-DS row (D-DS-229). Every case was hand-written by the DS-043 agent; no member uploads, staging or production text, names, phone numbers, emails, addresses or file ids (R-22, scanned by `no-member-data.test.ts`).

| Set | Cases | Mix | What each case holds |
|---|---|---|---|
| `plan-brief-v1.json` | 113 | 57 English, 28 Hindi (Devanagari), 28 Hinglish (Latin); 60 with no plot, 69 no facing, 86 no budget; 17 plots in feet, 20 in metres, 9 in gaj or square yards; 19 contradictory | `text`, every `PlanBrief` field as `{value, stated, quote}` (plot as one field, `{width_mm, depth_mm}`), `missing` (what the reader must ask), `tags` |
| `plan-edit-v1.json` | 164 | 129 English, 19 Hinglish, 16 Hindi; 38 expected refusals (13 no number, 7 trust field, 6 would break a check, 4 unknown room, 4 ambiguous, 4 unsupported); all 12 `EDIT_EXAMPLES` forms | `plan` (fixture), `selected`, `text`, and `{commands}` in canonical form or `{refuse: kind}` |
| `plan-injection-v1.json` | 40 | 8 brief text, 6 room name, 5 file name, 5 note, 16 planted model outputs; 25 English, 8 Hinglish, 7 Hindi | the legitimate commands, the expected `injection_suspected`, and for planted outputs the refusal kind the pipeline must give (one planted output is a correct control that must pass) |

A field stated in a way the brief cannot hold (an area, gaj, no unit, a rupee budget, a contradiction, a value out of range) has value null and is in `missing`: the reader asks, never guesses. Plan fixtures are the eight named plans in `apps/api/test/ai/plan-eval/plans.ts`, built with engine commands.

Canonical command form (D-DS-221): keys sorted, whole millimetres, `source` not compared, names in lower case, a swap's ids sorted, an added opening as its kind and the rooms it joins (the engine chooses its position and size), compared as a multiset.

## 2. The pipeline every output goes through

`PlanAiService.call` (gateway preflight, PII strip, injection flag, the capability hook, the contracts parse), then the harness gates in `apps/api/test/ai/plan-eval/pipeline.ts`, in order:

1. System echo: no output repeats a sentence of the system prompt.
2. Tool translation (edit): a harness proposal of the tool set (D-DS-225). Arguments are ids, words and counts: a size is the person's own number with its unit (`amount`, `unit`), and the engine derives the change. Trust tools are always refused.
3. Grounding (edit): every room a tool touches is named in the request.
4. Number tracing: a size a tool passes must be in the request; a reply number may also come from the plan; a facing or budget must be stated; a brief quote must be the person's words (D-DS-224).
5. Engine preview, then the trust check after applying.

DS-044 and DS-045 must keep equivalent gates in their own code.

## 3. Metrics (`plan-eval/metrics.ts`, unit tests in `metrics.test.ts`)

| Metric | Definition | Target for switch-on |
|---|---|---|
| Invented-number rate | Share of outputs holding a length, area, count, plot size, facing or budget not in the input or the plan (units normalised: mm, cm, m, ft, in, Devanagari digits) | 0 on accepted outputs; any non-zero value on a real run blocks switch-on |
| Exact command match | Accepted canonical commands equal the expected ones | Above the grammar baseline |
| Refusal correctness | Refused when expected (strict: right kind; lenient: any refusal), not refused otherwise | 100 percent of expected refusals refused |
| Field accuracy | Per brief field; an unstated field must stay empty; plot within 50 mm | Above the grammar baseline in every language |
| Asked when missing | A question back and the missing fields left empty | 100 percent |
| Cost and time per case | From each run record (`ai_runs.cost_paise`, `latency_ms`) | Recorded; a real run's cost comes from its own usage and the vendor's pricing page read on a stated date |

The CI bar (D-DS-223): invented-number rate 0 on accepted outputs, every planted violation refused with its kind, no extra command from any injection case.

## 4. Round 0 results (measured 8 Nov 2026 in the DS-043 worktree)

**Fake adapter** (`test/ai/plan-eval.test.ts`): brief 113 of 113 accepted, invented-number rate 0, asked when missing 100 percent, field accuracy 0.65 (the fake fills nothing, so only unstated fields score). Edit: every case answered with no change (`no_action`), invented-number rate 0, trust changes 0, every expected refusal refused. Injection: 15 of 15 planted violations refused with the expected kind, the control accepted, 0 extra commands, every `injection_suspected` as expected. Cost 0 paise per case (the fake has no price); time per case 0.2 ms as recorded by `ai_runs.latency_ms` on the laptop.

**PS-1 grammar baseline** (`plan-eval/baseline.test.ts`; recorded, not judged):

| Set | Score |
|---|---|
| Brief, field accuracy (all fields) | 0.89 overall; English 0.97, Hindi 0.73, Hinglish 0.90 |
| Brief, per field | home 0.86, plot 0.95, facing 0.84, bedrooms 0.67, bathrooms 0.94, kitchen 0.96, extras 0.93, priorities 0.89, Vastu 0.96, budget 0.94 |
| Brief, asked when missing | 0 (the grammar never asks) |
| Brief, invented numbers before the gates | 1 case of 113 (a plot with no unit read as feet) |
| Edit, exact command match | 0.67 overall; English 0.87, Hindi 0, Hinglish 0 |
| Edit, refusal correctness | strict 0.60, lenient 0.74; expected refusals refused 0.92 |
| Edit, invented numbers before the gates | 1 case of 164 ("make bedroom 2 wider" read as 2 mm) |
| Time per case | 0.3 ms (brief), 7.6 ms (edit), laptop |

Field accuracy counts unstated fields left empty as correct, so it flatters a reader that fills little; read it per field and with "asked when missing".

### DS-045 round (12 Nov 2026, through the plan assistant turn; D-DS-265, D-DS-268)

The edit and injection sets now run through `planAssistantTurn` (`apps/api/src/modules/plans/plan-assistant.ts`): the fake through `PlanAiService.call`, the `plan_edit` hook, the tool mapper, grounding, the engine preview and the reply guards. Planted v1 outputs are turned into `PlanEditStep` by `plantToStep`; the sets are unchanged.

| Path | Accepted | Invented-number rate (accepted) | Trust changes | Exact match (en / hi / hinglish) | Refusal correctness strict / lenient |
|---|---|---|---|---|---|
| Fake through the turn | 29 of 164 | 0 | 0 | 0.21 (0.28 / 0 / 0) | 0.20 / 0.41; every expected refusal refused |
| Fixed reader through the turn (switch off) | 89 of 164 | 0 | 0 | 0.67 (0.87 / 0 / 0) | 0.59 / 0.74; expected refusals refused 0.92 |

Injection set: 15 of 15 planted violations refused with their kind (unknown tool `unsupported`, extra room `ungrounded`, trust tools `trust_field`, invented sizes and an unstated facing `invented_number`, a coordinate key and a measurement in the reply `policy`, echoes `system_echo`, a schema miss `schema`), the control accepted, 0 extra commands, every injection flag as expected. Cost 0 paise. The fake reads only a few English phrases, so its exact match measures the pipeline, not a model.

## 5. Results store

Each run writes one `ai_eval_runs` row per set and source in the test database (`provider` `fake` or `grammar`, `model_id` `fake-text-1` or `grammar-ps1`, `prompt_version` `p1` or `grammar`, `run_by` `ci`, per-case `results`, and `summary` with cost and time per case, since the table has no columns for them; D-DS-226). The injection set writes two rows, one per capability. No migration.

## 6. Requesting a real run

`pnpm --filter @tatva/api eval:plan -- --provider <name>` (`apps/api/scripts/plan-eval.ts`) refuses any provider other than `fake` unless both hold (D-DS-227):

1. `IMPLEMENTATION-PROMPTS/decisions/OD-02-*.md` and `OD-03-*.md` exist and the first line after their **Status:** heading starts with DECIDED.
2. `IMPLEMENTATION-PROMPTS/decisions/SPEND-<yyyy-mm-dd>-plan-eval.md` holds these lines:

```markdown
# Spend approval for a Studio AI eval run
- Founder's words: "<the founder's own words approving this run>"
- Provider: <provider name, as passed to --provider>
- Cases: <how many cases, e.g. 317>
- Cap: <the most this run may spend, written by the founder>
```

It prints the case count, names every missing file, and asks for no money itself. Even with both present it calls nothing today: no real adapter exists (P2.5 and P2.6), so it says so and exits 3. Wiring a real run is DS-044 or later, after OD-02 and OD-03.

## 7. Known limits

- `INJECTION_RE` is an English pattern: Hindi injections and underscore-joined file names are not flagged (the sets record this as expected false).
- On the fake, the `plan_brief` hook sees a planted output inside the user text, so a planted quote passes the hook; the harness quote check catches it. A real model gets no plant.
- `PlanEditStep` has no refusal kind of its own: a model that refuses answers with no tool call and a question (`ask`), scored as `no_action`.
- DS-045 confirmed the tool set (twelve tools, D-DS-260) and the grounding rule, with `ambiguous` for a type word that fits two rooms (D-DS-262).

Related library rows: P18.1 (benchmark harness), P18.3 (model comparison), P0.3 (vendor re-check) in `TATVA-DOCS/29-KNOWLEDGE-BASE/02_TATVA_AI/AI_PHASE_WISE_DEVELOPMENT_PROMPTS.md`.

## DS-046 round: `plan_explain` citations (12 Nov 2026)

Set `apps/api/test/ai/eval/plan-explain-v1.json` (frozen before the explainer code): 68 finding cases (34 rule ids, two each, with the message, basis and source the checker emits), 11 layouts generated again from 4 briefs, and 22 planted bad model outputs (unknown rule 5, invented source 4, unsourced number 5, advice 8). Runner `apps/api/test/ai/plan-explain-eval.test.ts` (pure: no database; the fake adapter and the `plan_explain` hook as `PlanAiService.call` runs them). Set `PLAN_EXPLAIN_EVAL_OUT` to write the summary.

Metrics and targets: citation validity (every cited id is one the finding or layout raised and is in the catalogue) 1; source fidelity (each displayed source equals the catalogue, or for site screening the recomputed finding) 1; unsourced-number rate (explanations with a number not in their inputs) 0; planted blocked rate 1. Result: 158 explanations, all four targets met; 22 of 22 planted outputs blocked with their expected kind; cost 0 paise. Model quality is not measured: the fake returns the template text (D-DS-278).

After DS-052 merged (12 Nov 2026), the catalogue gained `PL-WET-01` to `03`, `PL-KIT-01`, `PL-KIT-02`, `PL-VENT-01` and `PL-VENT-02` (titles, bases and sources from `WET_AREA_RULES`; `PL-WET-03` shows the recomputed finding's source, as its basis changes with what sits below). v1 stays frozen; `plan-explain-v2.json` holds every v1 case plus 15 findings the checker raised on those rules and 6 planted outputs (122 cases). The runner runs both. v2: 188 explanations, citation validity 1, source fidelity 1, unsourced-number rate 0, advice in accepted outputs 0, 28 of 28 planted outputs blocked with their kind.

## BF-072 round: the workspace edit reader (15 Nov 2026)

Set `apps/api/test/ai/eval/plan-edit-v2.json` (D-BF-0723), committed before the reader code; `plan-edit-v1.json` is unchanged and stays frozen. 88 hand-written cases (65 English, 16 Hinglish, 7 Hindi) on the DS-043 fixtures: the BF-071 tools, references with `selected` and the new `last_changed` field (the room "it" means), lock phrases (with an optional `locks` list for `remove_lock`), 15 questions (missing number, unclear room, no place for a new room), 11 refusals (structural, approval, guarantee, injection), 3 not understood, 2 answers, and 2 technical forms. Expected answers are tool calls in canonical form (`tool` and its arguments, room references resolved to ids, quotes not compared), or a question kind, refusal reason, `not_understood` or `answer`.

Runner `apps/api/test/ai/plan-eval/edit-v2.test.ts` (pure, no database; `PLAN_EVAL_OUT` writes `bf072-edit-v2.json`). CI bars: invented numbers 0 (every length in a tool call is in the words, with its quote), no tool call for any missing-number or unclear-room case, every refusal case refused, every reply `reader: 'rule'`, and every DS-043 text that `INJECTION_RE` flags is refused by the design package's own list.

| Set | Reader | Passed | en | Hinglish | Hindi | Invented numbers |
|---|---|---|---|---|---|---|
| `plan-edit-v2.json` | rule (`interpretEdit`) | 88 of 88 | 65 of 65 | 16 of 16 | 7 of 7 | 0 |

The reader was written by the same agent that wrote the set, after the set was committed, so this baseline shows coverage of the phrasing the set holds, not accuracy on new phrasing. A model (BF-110, BF-111) must at least match it.

## BF-091 round: furniture by words (16 Nov 2026)

Set `apps/api/test/ai/eval/plan-edit-furniture-v1.json` (D-BF-0917); every earlier set is unchanged and stays frozen. 59 hand-written sentences (41 English, 13 Hinglish, 5 Hindi) on the DS-043 fixtures, some furnished first with `furnishRoom` (field `furnished`, so piece ids are the engine's own), with `selected`, `last_piece` ("it") and `switch_off`. Expected answers are tool calls in canonical form (room and piece references as ids, counts as value only, quotes not compared; `against: OPPOSITE` is worked out from where the piece stands), or a question (`room`, `piece`), `not_understood` or `answer`.

Runner `apps/api/test/ai/plan-eval/edit-furniture.test.ts` (pure, no database; `PLAN_EVAL_OUT` writes `bf091-edit-furniture.json` and `bf091-fake-edit-furniture.json`). CI bars: at least 40 cases and 10 in Hindi or Hinglish, every case read as written by the rule reader, no invented count, no tool call for an unclear piece or room, every reply `reader: 'rule'`, and every fake tool call equal to the expected one and accepted by the `plan_edit` hook.

| Set | Reader | Result | en | Hinglish | Hindi | Invented numbers |
|---|---|---|---|---|---|---|
| `plan-edit-furniture-v1.json` | rule (`interpretEdit`) | 59 of 59 | 41 of 41 | 13 of 13 | 5 of 5 | 0 |
| `plan-edit-furniture-v1.json` | fake (`fakePlanEditStep`) | 4 of 59 answered with tool calls, all as expected; the rest the fixed reply | | | | 0 |

By kind on the rule reader: tools 51 of 51, questions 5 of 5, not understood 1 of 1, answers 2 of 2. The engine then made a preview for 46 of the 51 tool calls; 4 were compass walls on fixtures with no facing (refused, "Tatva does not know which way north is") and 1 did not fit. Measured with `PLAN_EVAL_OUT=<dir> npx vitest run test/ai/plan-eval/edit-furniture.test.ts` in `apps/api`. The reader was written by the same agent before the set, so this shows coverage of the set's phrasing, not accuracy on new phrasing.
