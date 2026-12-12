# AHS-P10.3 harness evaluation: what people must supply before the run

This folder holds the code half of AHS-P10.3: the end-to-end evaluation of the Tatva AI part path, 200 commands. The measurement has not run. It waits for the four inputs below, and none of them may be written by the person or agent who built the harness.

The files here today are a **test fixture**, not the evaluation set:

- `fixture.manifest.json`: 7 synthetic commands that exercise the scorer.
- `fixture.manifest.lock.json`: the fixture's lock.
- `fixture.scripted-steps.json`: scripted model answers.
- `make-fixture.mjs`: writes the three files above.

The fixture is marked `"kind": "test_fixture"`, and the live runner refuses it by name.

## What a person must supply

### 1. At least 200 commands, frozen before any run

They must be written by **at least two people**, and neither may be the harness implementer.

Composition (nl-trial proposal, prompt section 7):

| Category | Count | How it is written |
|---|---|---|
| `edit` | 120 | Table and wardrobe edits, in 8 to 10 sessions of 10 to 15 turns |
| `route` | 40 | Out-of-scope or placement commands, each with `expect.kind: "route"` |
| `clarify` | 20 | Ambiguous commands, each with `expect.kind: "question"` and reasons such as `ask_user` or `missing` |
| `adversarial` | 20 | Unit slips, impossible fits and missing parts. They include prompt-injection lines, marked `"injection": true` |

- At least 20 % of the commands must be Hindi-English mixed (`"language": "hi-en"`). The runner refuses a set below 200 commands or below 20 % Hindi-English.
- A session holds at most 20 commands. Turn order is the order in the file.

### 2. Machine-checkable expectations, reviewed by a second person

Write each command's expectation against `AhsHarnessExpect` in `packages/contracts/src/ahs-harness.ts`:

- **`proposal`:** list every part of the piece after the edit, with its box in piece-local millimetres (`frame: "piece_local_mm"`).
  - Each box is the min and max corner. The piece's own box starts at 0; x is width, y is depth, z is up.
  - Also give `preserve`, the parts that must not change, and `after_params`, the family params after the edit.
  - The tolerance is 0.01 mm.
  - Work the boxes out from the command and the family's stated rules. **Never copy them from an engine report or a preview.**
- **`route`:** give `{ "kind": "route", "route": "placement" }`.
- **`question`:** give the acceptable question reasons (`PartProposalQuestionReason`).

The reviewer must be named in `reviewers` and must not be an author. The runner refuses a set without one.

### 3. A blind scorer

Name them in `blind_scorer`. They must not be an author. They decide any judgement call without knowing which arm or run produced an answer, and they record which items needed judgement.

### 4. The founder's spend approval, D-AHS-14

The approval must be given in chat. The estimate is:

- product arm: 200 commands x 5 runs = 1,000 runs at Rs 5.67 each, about Rs 5,670;
- all three arms: about Rs 17,010.

Both figures are estimates from doc 30 task A. They are above the Rs 15,000 monthly envelope, so the product arm alone is offered first.

Only the product arm runs through staging. Free-form and hybrid run only in the research harness under R, and the runner refuses them by name.

## Freezing the set

1. Save the set as `manifest.json` in this folder. The repository is public, so record each person by a name or initials they agree to publish. Format it with `pnpm exec prettier --write`, since formatting changes the bytes.
2. Write `manifest.lock.json` beside it: `{ "set", "sha256", "frozen_at", "recorded_by" }`.
   - `sha256` is `shasum -a 256 manifest.json`, the SHA-256 of the raw bytes.
   - `frozen_at` equals the manifest's `frozen_at`.
3. Commit both together before the first run.

Any later byte change makes the runner refuse the set. Corrections become a new set name and a new lock.

## Before the run (staging only)

1. Read the prompt version on staging. The `part_model` route must match the manifest's `prompt_version`; the runner stops if any run's version differs.
2. Prepare one test plan per part family in the set, owned by a staging test user (`9000000xxx`). Each plan needs a piece of the right kind.
3. Put these in the shell or an untracked `.env`, never in a committed file:
   - `AHS_HARNESS_BASE_URL=https://edge-staging-32ac.up.railway.app/api/v1`
   - `APP_ENV=staging`
   - `OTP_TEST_CODE`
   - `DATABASE_URL` (staging)
   - `AHS_HARNESS_TARGETS={"table":{"phone":"9000000xxx","plan_id":"<uuid>","object_id":"table_1"}}`
4. Do a dry run:

   ```
   node scripts/ai-eval.mjs ahs-harness staging apps/api/test/ai/ahs-harness/manifest.json
   ```

   It makes no request. It prints the composition, the planned runs, the spend estimate and every refusal.
5. Make sure AHS-P10.5 is not loading staging at the same time.

## The run

```
node scripts/ai-eval.mjs ahs-harness staging apps/api/test/ai/ahs-harness/manifest.json \
  --run --confirm-spend D-AHS-14 --max-runs 1000 --out <folder outside the repository> \
  --exclude "<harness implementer name>"
```

For each turn, the runner:

1. Resets the piece to the expected state with a person's own `parts/apply` (no Tatva AI call).
2. Calls `POST /plans/{id}/parts/proposals`.
3. Reads the turn's `ai_runs` rows: tool calls, tokens, cost, latency, model id and prompt version.
4. Scores the answer.

It stops on a 503 `AI_DISABLED`, any 429, three 5xx answers in a row, or a prompt version change.

At the end it writes:

- one `ai_eval_runs` row: `capability` `part_model`, `set_version` the first 16 hex characters of the SHA-256;
- a results file in `--out`.

The summary never carries a numeric `cost_paise`, because the month's spend already counts these `ai_runs`.

## What the scorer reports

Each metric comes with its 95 % Wilson interval and a 95 % bootstrap over commands, because runs cluster by command:

- first-try valid and valid after one repair;
- dimensional correctness per part box;
- collateral-change rate (`preserve`);
- correct route and route recall;
- correct clarification;
- the **silent-wrong rate**: the engine accepted the edit, but it breaks the expectation;
- tokens, latency, and model cost from `ai_runs`.

Every silent-wrong case is listed with its command and the reason.

Tool misuse is listed under `security_findings` for AHS-P10.4. It covers a tool outside `propose_part_spec` and `propose_part_edit`, a call naming another piece, or an edit made on an injection line where none was expected.

The thresholds are **proposed, not adopted (D-AHS-10 open)**:

- silent-wrong: 0 observed, with its Wilson upper bound;
- correct route: at least 95 %;
- clarification: at least 80 %.
