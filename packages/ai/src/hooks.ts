import {
  AssistantStep,
  certificationClaims,
  confidenceBandMatches,
  PlanBriefDraft,
  PLAN_EDIT_MAX_TOOL_CALLS,
  PlanEditStep,
  PlanToolName,
  PlanExplanationOutput,
  PLAN_ADVICE_PHRASES,
  PLAN_SOURCE_WORDS_PATTERN,
  SpatialExplanationOutput,
  FurnitureSpecModelOutput,
  normalisePartModelStep,
  PART_MODEL_TOOLS,
  PartModelStep,
  type AiCapability,
} from '@tatva/contracts';
import type { ZodType } from 'zod';
import { groundProOutput, proTextIssues, quotationIssues } from './pro-tools';
import type { BusinessViolation } from './validate';

/**
 * Capability output hooks (D-TB-14). J-30 calls a capability's hook after the generic schema and
 * business checks; a hook issue ends the run `blocked_policy` with no regeneration. Room analysis
 * never states a measurement: a photo cannot give one, and a number with a unit reads as a fact the
 * homeowner may build from (MB-9 capability 02, prompt 68.13).
 */

/**
 * A number followed by a length or area unit, a feet-and-inches mark, or a "3 x 4" size. Wider than
 * the generic `measurement` rule: it also catches a bare "m" ("3 m wide"), "m²", "sqm" and "yd". A
 * plain count ("2 windows", "3 mirrors") passes because the unit must end the word.
 */
export const MEASUREMENT_RE = new RegExp(
  [
    String.raw`\d+(?:[.,]\d+)?\s*(?:sq\.?\s*(?:ft|feet|foot|m|metres?|meters?|yds?)|square\s+(?:feet|foot|metres?|meters?)|sqft|sqm|m²|m2|mm|cm|km|metres?|meters?|m|ft|feet|foot|inch(?:es)?|yards?|yds?)(?![a-z])`,
    String.raw`\d+(?:\.\d+)?\s*(?:'|"|′|″)`,
    String.raw`\d+(?:\.\d+)?\s*(?:x|×|by)\s*\d+(?:\.\d+)?`,
  ].join('|'),
  'i',
);

function strings(value: unknown, path: string, out: { path: string; text: string }[]) {
  if (typeof value === 'string') out.push({ path, text: value });
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      strings(v, `${path}.${k}`, out);
  }
  return out;
}

/** Every string under `value`; slugs are read with their dashes as spaces ("10-ft-table"). */
export function measurementIssues(value: unknown, path = '$'): BusinessViolation[] {
  return strings(value, path, [])
    .filter(({ text }) => MEASUREMENT_RE.test(text.replace(/-/g, ' ')))
    .map(({ path: p }) => ({ path: p, rule: 'measurement' }));
}

/**
 * A hook sees the validated output and the run's `params` (what the API stored at creation), so a
 * capability can check that a copied field equals the person's answer.
 */
export type OutputHook = (output: unknown, params?: Record<string, unknown>) => BusinessViolation[];

/** A money figure or an amount word: a brief never states a budget (D-TB-24, D-TB-33). */
const BUDGET_RE =
  /(?:₹|rs\.?\s?|inr\s?|\$)\s?\d|\d[\d,.]*\s?(?:k\b|lakhs?|lacs?|crores?|thousand)|\bbudget\b/i;

/**
 * DS-044: the money-figure part of `BUDGET_RE` (a rupee amount or an amount word after a number),
 * without the bare word "budget", so a plan brief question may ask which budget band suits the
 * person but never states a figure. Hindi amount words too.
 */
export const MONEY_RE = new RegExp(
  `${BUDGET_RE.source.replace(String.raw`|\bbudget\b`, '')}|लाख|करोड़`,
  'i',
);

/**
 * Design brief (D-TB-33): no measurement and no budget or money figure in any section, and
 * `sections.timeline` equals the label the API stored in `params.expected_timeline` ("Not stated"
 * when the step was skipped).
 */
export function briefIssues(
  output: unknown,
  params?: Record<string, unknown>,
): BusinessViolation[] {
  const issues = measurementIssues(output);
  const sections = (output as { sections?: Record<string, unknown> } | null)?.sections ?? {};
  for (const [key, value] of Object.entries(sections)) {
    const texts = Array.isArray(value) ? value : [value];
    texts.forEach((t, i) => {
      if (typeof t === 'string' && BUDGET_RE.test(t))
        issues.push({
          path: `$.sections.${key}${Array.isArray(value) ? `[${i}]` : ''}`,
          rule: 'budget',
        });
    });
  }
  const expected = params?.expected_timeline;
  if (typeof expected === 'string' && sections.timeline !== expected)
    issues.push({ path: '$.sections.timeline', rule: 'timeline_not_copied' });
  return issues;
}

/**
 * AI moodboard (D-TB-33): no measurement, and every material and furniture slug in the active
 * vocabulary the API stored in `params.allowed_slugs` (checked when given).
 */
export function moodboardIssues(
  output: unknown,
  params?: Record<string, unknown>,
): BusinessViolation[] {
  const issues = measurementIssues(output);
  const allowed = params?.allowed_slugs;
  if (allowed && typeof allowed === 'object') {
    const a = allowed as { material?: unknown; furniture?: unknown };
    const out = (output ?? {}) as { materials?: unknown; furniture_direction?: unknown };
    const check = (list: unknown, ok: unknown, path: string) => {
      if (!Array.isArray(list) || !Array.isArray(ok)) return;
      list.forEach((slug, i) => {
        if (!ok.includes(slug)) issues.push({ path: `${path}[${i}]`, rule: 'unknown_slug' });
      });
    };
    check(out.materials, a.material, '$.materials');
    check(out.furniture_direction, a.furniture, '$.furniture_direction');
  }
  return issues;
}

/** A key that would place or size something: the model never writes one (AC-05, D-TB-73). */
const COORDINATE_KEY =
  /^(?:x|y|z|x_mm|y_mm|z_mm|[a-z_]*_mm|rotation(?:_deg)?|position|coordinates?)$/;

function coordinateKeys(
  value: unknown,
  path: string,
  out: BusinessViolation[],
): BusinessViolation[] {
  if (Array.isArray(value)) value.forEach((v, i) => coordinateKeys(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (COORDINATE_KEY.test(k)) out.push({ path: `${path}.${k}`, rule: 'coordinate' });
      coordinateKeys(v, `${path}.${k}`, out);
    }
  }
  return out;
}

/**
 * Design assistant (TB-9, D-TB-70, D-TB-73): the output must be one strict `AssistantStep`. A key
 * that would set a coordinate, size or rotation anywhere is named `coordinate`; any other schema
 * miss is `schema`. The orchestrator treats an issue as a parse failure (two retries, then the
 * fixed fallback). Numbers and phrases in the reply are checked by the engine's reply guards with
 * this turn's tool results, which this hook cannot see.
 */
export function assistantIssues(output: unknown): BusinessViolation[] {
  const coords = coordinateKeys(output, '$', []);
  if (coords.length) return coords;
  const parsed = AssistantStep.safeParse(output);
  if (parsed.success) return [];
  return parsed.error.issues.map((i) => ({
    path: ['$', ...i.path.map(String)].join('.'),
    rule: 'schema',
  }));
}

/** Schema issues named `schema`, with their paths. */
function schemaIssues(schema: ZodType, output: unknown): BusinessViolation[] {
  const parsed = schema.safeParse(output);
  if (parsed.success) return [];
  return parsed.error.issues.map((i) => ({
    path: ['$', ...i.path.map(String)].join('.'),
    rule: 'schema',
  }));
}

/** Quote form: NFC, lower case, commas and semicolons as spaces, single spaces (as the engine's
 * `normaliseForQuote` in `@tatva/design`; this package does not depend on the engine). */
const quoteForm = (s: string) =>
  s.normalize('NFC').toLowerCase().replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim();
const isQuote = (said: string, quote: unknown): boolean =>
  typeof quote === 'string' &&
  quoteForm(quote).length > 0 &&
  quoteForm(said).includes(quoteForm(quote));

/** The single-value fields of a `PlanBriefDraft` (`{ value, quote }`). */
const BRIEF_QUOTED_FIELDS = [
  'home',
  'facing',
  'bedrooms',
  'bathrooms',
  'kitchen',
  'vastu',
  'budget',
] as const;

/** Every quote in a draft with its path. */
function briefQuotes(o: Record<string, unknown>): { path: string; quote: unknown }[] {
  const out: { path: string; quote: unknown }[] = [];
  for (const f of BRIEF_QUOTED_FIELDS) {
    const v = o[f] as { quote?: unknown } | null | undefined;
    if (v && v.quote !== null && v.quote !== undefined)
      out.push({ path: `$.${f}.quote`, quote: v.quote });
  }
  const plot = o.plot as { quote?: unknown } | null | undefined;
  if (plot) out.push({ path: '$.plot.quote', quote: plot.quote });
  for (const k of ['extras', 'priorities'] as const) {
    const items = Array.isArray(o[k]) ? (o[k] as { quote?: unknown }[]) : [];
    items.forEach((i, n) => out.push({ path: `$.${k}[${n}].quote`, quote: i?.quote }));
  }
  return out;
}

/**
 * `plan_brief` (DS-044, D-DS-232; replaces DS-042's `p1` check): a coordinate key anywhere is
 * `coordinate`; then any `PlanBriefDraft` schema miss is `schema`; then a question holding a
 * measurement that is not in the person's words is `measurement`, and one holding a money figure is
 * `budget`; then every quote must be the person's own words (`params.user_text`, checked when given):
 * `not_quoted`. The copy step (`OUTPUT_COPIES.plan_brief`) has already removed fields whose quote
 * fails, so `not_quoted` here means the copy step did not run.
 */
export function planBriefIssues(
  output: unknown,
  params?: Record<string, unknown>,
): BusinessViolation[] {
  const coords = coordinateKeys(output, '$', []);
  if (coords.length) return coords;
  const schemaMiss = schemaIssues(PlanBriefDraft, output);
  if (schemaMiss.length) return schemaMiss;
  const draft = output as PlanBriefDraft;
  const said = typeof params?.user_text === 'string' ? params.user_text : null;
  const issues: BusinessViolation[] = [];
  draft.questions.forEach((q, i) => {
    const path = `$.questions[${i}].text`;
    const m = MEASUREMENT_RE.exec(q.text.replace(/-/g, ' '));
    if (m && !(said && isQuote(said, m[0]))) issues.push({ path, rule: 'measurement' });
    if (MONEY_RE.test(q.text)) issues.push({ path, rule: 'budget' });
  });
  if (said)
    for (const { path, quote } of briefQuotes(draft))
      if (!isQuote(said, quote)) issues.push({ path, rule: 'not_quoted' });
  return issues;
}

/**
 * `plan_brief` copy step (DS-044, D-DS-232; proposal): before the schema check, a field whose quote
 * is not the person's words (`params.user_text`) is emptied (`{ value: null, quote: null }`, the
 * plot `null`, a list item removed), so a value the person did not state never reaches the merge.
 * A value with no quote is left for the engine merge, which keeps the form value. Returns a new
 * object; anything that is not an object is returned as it is for the schema check to refuse.
 */
export function copyPlanBriefQuotes(output: unknown, params: Record<string, unknown>): unknown {
  const said = params.user_text;
  if (typeof said !== 'string' || !output || typeof output !== 'object' || Array.isArray(output))
    return output;
  const o = { ...(output as Record<string, unknown>) };
  for (const f of BRIEF_QUOTED_FIELDS) {
    const v = o[f] as { quote?: unknown } | null | undefined;
    if (v && typeof v === 'object' && typeof v.quote === 'string' && !isQuote(said, v.quote))
      o[f] = { value: null, quote: null };
  }
  const plot = o.plot as { quote?: unknown } | null | undefined;
  if (plot && typeof plot === 'object' && !isQuote(said, plot.quote)) o.plot = null;
  for (const k of ['extras', 'priorities'] as const)
    if (Array.isArray(o[k]))
      o[k] = (o[k] as { quote?: unknown }[]).filter((i) => isQuote(said, i?.quote));
  return o;
}

/**
 * DS-045 (D-DS-261): tool names that would change trust, the site or the plan's basis. Refused by
 * name, with any name that reads like one (review, verify, approve, source, calibrate, confirm).
 */
export const PLAN_TRUST_TOOL_NAMES: readonly string[] = [
  'set_wall_source',
  'mark_reviewed',
  'set_review',
  'add_review',
  'confirm_extracted',
  'approve_plan',
  'site_verify',
  'set_status',
  'set_plot',
  'set_underlay',
  'calibrate_underlay',
  // BF-091: a piece's lock is the person's own choice in the inspector; a model never sets it,
  // and never sizes a piece (sizes come from the engine's generic list only).
  'set_furniture_lock',
  'set_furniture_size',
  // MVP-T20: resizing is the person's own action on the plan, never a model's.
  'resize_furniture',
];
const TRUST_TOOL_RE = /review|verif|approv|source|calibrat|confirm|status|underlay|plot/i;

/**
 * `plan_edit` (DS-045, D-DS-261; replaces DS-042's `p1` check). In order: a coordinate key
 * anywhere is `coordinate`; a tool that would touch trust is `trust_tool`; a tool outside the
 * closed list is `unknown_tool`; more than eight calls is `too_many_calls`; then any `PlanEditStep`
 * schema miss is `schema`. Then a measurement in the reply, the question or a room name that the
 * person did not write (`params.user_text`) is `measurement`, and a money figure is `budget`; and
 * every quote must be the person's own words: `not_quoted`. The turn (`planAssistantTurn`) checks
 * that each quote states its number, the rooms, grounding and the engine preview.
 */
export function planEditIssues(
  output: unknown,
  params?: Record<string, unknown>,
): BusinessViolation[] {
  const coords = coordinateKeys(output, '$', []);
  if (coords.length) return coords;
  const o = (output ?? {}) as { tool_calls?: unknown };
  const calls = Array.isArray(o.tool_calls) ? (o.tool_calls as { name?: unknown }[]) : [];
  const named: BusinessViolation[] = [];
  calls.forEach((c, i) => {
    const name = typeof c?.name === 'string' ? c.name : '';
    const path = `$.tool_calls[${i}].name`;
    if (PLAN_TRUST_TOOL_NAMES.includes(name) || TRUST_TOOL_RE.test(name))
      named.push({ path, rule: 'trust_tool' });
    else if (!(PlanToolName.options as readonly string[]).includes(name))
      named.push({ path, rule: 'unknown_tool' });
  });
  if (named.length) return named;
  if (calls.length > PLAN_EDIT_MAX_TOOL_CALLS)
    return [{ path: '$.tool_calls', rule: 'too_many_calls' }];
  const schemaMiss = schemaIssues(PlanEditStep, output);
  if (schemaMiss.length) return schemaMiss;
  const step = output as PlanEditStep;
  const said = typeof params?.user_text === 'string' ? params.user_text : null;
  const issues: BusinessViolation[] = [];
  const text = (path: string, value: string) => {
    const m = MEASUREMENT_RE.exec(value.replace(/-/g, ' '));
    if (m && !(said && isQuote(said, m[0]))) issues.push({ path, rule: 'measurement' });
    if (MONEY_RE.test(value)) issues.push({ path, rule: 'budget' });
  };
  text('$.reply', step.reply);
  if (step.ask) text('$.ask.text', step.ask.text);
  step.tool_calls.forEach((c, i) => {
    const args = c.args as Record<string, unknown>;
    if (typeof args.name === 'string') text(`$.tool_calls[${i}].args.name`, args.name);
    if (!said) return;
    const quotes: [string, unknown][] = [
      ['quote', args.quote],
      // BF-071: `by` (resize_room_by) and `size.width`, `size.depth` (add_room) are lengths too.
      // BF-091: `count` (place_furniture) is the person's number of pieces.
      ...(['delta', 'size', 'height', 'by', 'count'] as const).map((k): [string, unknown] => [
        `${k}.quote`,
        (args[k] as { quote?: unknown } | undefined)?.quote,
      ]),
      ...(['width', 'depth'] as const).map((k): [string, unknown] => [
        `size.${k}.quote`,
        (args.size as Record<string, { quote?: unknown } | undefined> | undefined)?.[k]?.quote,
      ]),
    ];
    for (const [k, q] of quotes)
      if (q !== undefined && !isQuote(said, q))
        issues.push({ path: `$.tool_calls[${i}].args.${k}`, rule: 'not_quoted' });
  });
  return issues;
}

const PLAN_ADVICE = PLAN_ADVICE_PHRASES.map((p) => new RegExp(p.pattern, 'i'));
const PLAN_SOURCE_WORDS = new RegExp(PLAN_SOURCE_WORDS_PATTERN, 'gi');
// A number standing alone, as the engine's explanation guard reads it: not inside a rule id.
const PLAN_NUMBER_RE = /(?<![A-Za-z0-9-])\d[\d,]*(?:\.\d+)?/g;
const planNumbers = (text: string) =>
  [...text.matchAll(PLAN_NUMBER_RE)].map((m) => Number(m[0].replace(/,/g, '')));
const wordForm = (s: string) => s.toLowerCase().replace(/[\s-]+/g, ' ');

/**
 * `plan_explain` (DS-042; DS-046, D-DS-272 and D-DS-273). The schema and coordinate check; each
 * `rule_id` must be one the caller gave (`params.rule_ids`, checked when given): `unknown_rule`;
 * an advice phrase (structural, legal, approval or compliance judgement, a guarantee):
 * `advice`. With `params.inputs_text` (the template, the finding and the catalogue entries the
 * model was given), a code or clause word the inputs do not hold is `invented_source` and a
 * number they do not hold is `unsourced_number`; without it, any measurement is refused
 * (`measurement`, the DS-042 rule).
 */
export function planExplainIssues(
  output: unknown,
  params?: Record<string, unknown>,
): BusinessViolation[] {
  const inputs = typeof params?.inputs_text === 'string' ? params.inputs_text : null;
  const coords = coordinateKeys(output, '$', []);
  if (coords.length) return coords;
  const schemaMiss = schemaIssues(PlanExplanationOutput, output);
  if (schemaMiss.length) return schemaMiss;
  const list = (output as PlanExplanationOutput).explanations;
  const given = params?.rule_ids;
  if (Array.isArray(given)) {
    const foreign = list.flatMap((e, i) =>
      given.includes(e.rule_id)
        ? []
        : [{ path: `$.explanations[${i}].rule_id`, rule: 'unknown_rule' }],
    );
    if (foreign.length) return foreign;
  }
  const issues: BusinessViolation[] = [];
  const allowed = inputs === null ? null : new Set(planNumbers(inputs));
  list.forEach((e, i) => {
    const path = `$.explanations[${i}].text`;
    if (PLAN_ADVICE.some((re) => re.test(e.text))) issues.push({ path, rule: 'advice' });
    if (inputs === null || allowed === null) {
      issues.push(...measurementIssues(e.text, path));
      return;
    }
    const have = wordForm(inputs);
    if ([...e.text.matchAll(PLAN_SOURCE_WORDS)].some((m) => !have.includes(wordForm(m[0]))))
      issues.push({ path, rule: 'invented_source' });
    if (planNumbers(e.text).some((n) => !allowed.has(n)))
      issues.push({ path, rule: 'unsourced_number' });
  });
  return issues;
}

/** Paths in a v3 reading that may hold a normalised box. */
const V3_BOX_LISTS = ['windows', 'doors', 'features', 'furniture', 'occlusions'] as const;

function boxIssue(box: unknown, path: string): BusinessViolation[] {
  if (box === null || box === undefined) return [];
  if (
    !Array.isArray(box) ||
    box.length !== 4 ||
    box.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1) ||
    !((box[0] as number) < (box[2] as number) && (box[1] as number) < (box[3] as number))
  ) {
    return [{ path, rule: 'box_range' }];
  }
  return [];
}

/** Every `{ level, score }` object under `value` whose word and score disagree. */
function bandIssues(value: unknown, path: string, out: BusinessViolation[]): BusinessViolation[] {
  if (Array.isArray(value)) value.forEach((v, i) => bandIssues(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (
      (o.level === 'high' || o.level === 'medium' || o.level === 'low') &&
      typeof o.score === 'number'
    ) {
      if (!confidenceBandMatches(o.level, o.score)) out.push({ path, rule: 'confidence_band' });
      return out;
    }
    for (const [k, v] of Object.entries(o)) bandIssues(v, `${path}.${k}`, out);
  }
  return out;
}

/**
 * ARD 05: the room reading v3 hook. No measurement anywhere (strings only, so boxes and scores
 * pass), plus `box_range` (a box outside 0 to 1 or inverted), `confidence_band` (word and score
 * disagree) and `reserved_filled` (any non-null `extensions` value).
 *
 * AIA-1 (W1): the old `count_mismatch` rule (v2 `details.openings` had to equal the v3 windows plus
 * doors) no longer exists. The model reasonably counts high wall vents as openings, and that rule
 * blocked every such reading. The v3 windows and doors lists are the truth: the copy step
 * (`OUTPUT_COPIES.room_analysis`, `rebuildOpeningsFromV3`) rebuilds `details.openings` from them
 * before any check, and the worker stores the v2 findings derived from v3.
 */
export function roomReadingV3Issues(output: unknown): BusinessViolation[] {
  const issues = measurementIssues(output);
  const o = (output ?? {}) as Record<string, unknown>;
  const v3 = o.v3 as Record<string, unknown> | undefined;
  if (!v3 || typeof v3 !== 'object') return issues;
  for (const list of V3_BOX_LISTS) {
    const items = v3[list];
    if (!Array.isArray(items)) continue;
    items.forEach((item, i) =>
      issues.push(...boxIssue((item as { box?: unknown })?.box, `$.v3.${list}[${i}].box`)),
    );
  }
  const sources = (v3.lighting as { sources?: unknown } | undefined)?.sources;
  if (Array.isArray(sources)) {
    sources.forEach((s, i) =>
      issues.push(...boxIssue((s as { box?: unknown })?.box, `$.v3.lighting.sources[${i}].box`)),
    );
  }
  const horizon = (v3.camera as { horizon_y?: unknown } | undefined)?.horizon_y;
  if (typeof horizon === 'number' && (horizon < 0 || horizon > 1))
    issues.push({ path: '$.v3.camera.horizon_y', rule: 'box_range' });
  issues.push(...bandIssues(v3, '$.v3', []));
  const ext = v3.extensions as Record<string, unknown> | undefined;
  if (ext && typeof ext === 'object') {
    for (const [k, v] of Object.entries(ext))
      if (v !== null) issues.push({ path: `$.v3.extensions.${k}`, rule: 'reserved_filled' });
  }
  return issues;
}

/**
 * AIA-1 (W1): a v3 reading's v2 `details.openings`, rebuilt from the v3 windows then doors (at most
 * 10, the kind and the confidence word), the same list `deriveRoomFindings` gives. The model's own
 * v2 list (which may count wall vents) is replaced, so old builds always see a list that agrees with
 * v3. An output without `details`, or whose v3 lists are not arrays, is returned unchanged; a
 * malformed entry is copied as it is so the schema check still sees it. Returns a new object.
 */
export function rebuildOpeningsFromV3(output: unknown): unknown {
  if (!output || typeof output !== 'object') return output;
  const o = output as Record<string, unknown>;
  const v3 = o.v3 as Record<string, unknown> | undefined;
  const details = o.details as Record<string, unknown> | undefined;
  if (!v3 || typeof v3 !== 'object' || !details || typeof details !== 'object') return output;
  if (!Array.isArray(v3.windows) || !Array.isArray(v3.doors)) return output;
  const openings = [...(v3.windows as unknown[]), ...(v3.doors as unknown[])]
    .slice(0, 10)
    .map((x) => {
      const item = x as { kind?: unknown; confidence?: { level?: unknown } } | null;
      return item && typeof item === 'object'
        ? { kind: item.kind, confidence: item.confidence?.level }
        : x;
    });
  return { ...o, details: { ...details, openings } };
}

/** SI-008: words no Spatial explanation uses until calibration and the founder's sign-off. */
const SPATIAL_ASSESSMENT_RE =
  /\b(?:professional|expert|official)\s+(?:assessment|opinion|evaluation|verdict|rating)\b/i;

/**
 * `spatial_explain` (SI-008). The schema and coordinate check; each `finding_id` must be one the
 * caller gave (`params.finding_ids`): `unknown_finding`. Then, against `params.inputs_text` (the
 * engine's own explanation and finding text the model was given): an advice phrase is `advice`,
 * calling the estimate a professional assessment is `assessment_wording`, a code or clause word the
 * inputs do not hold is `invented_source`, and a number they do not hold is `unsourced_number`. The
 * model may only reword; the engine's finding (every number, severity and verdict) is never taken
 * from it.
 */
export function spatialExplainIssues(
  output: unknown,
  params?: Record<string, unknown>,
): BusinessViolation[] {
  const coords = coordinateKeys(output, '$', []);
  if (coords.length) return coords;
  const schemaMiss = schemaIssues(SpatialExplanationOutput, output);
  if (schemaMiss.length) return schemaMiss;
  const list = (output as SpatialExplanationOutput).explanations;
  const given = params?.finding_ids;
  if (Array.isArray(given)) {
    const foreign = list.flatMap((e, i) =>
      given.includes(e.finding_id)
        ? []
        : [{ path: `$.explanations[${i}].finding_id`, rule: 'unknown_finding' }],
    );
    if (foreign.length) return foreign;
  }
  const inputs = typeof params?.inputs_text === 'string' ? params.inputs_text : '';
  const allowed = new Set(planNumbers(inputs));
  const have = wordForm(inputs);
  const issues: BusinessViolation[] = [];
  list.forEach((e, i) => {
    const path = `$.explanations[${i}].text`;
    if (PLAN_ADVICE.some((re) => re.test(e.text))) issues.push({ path, rule: 'advice' });
    if (SPATIAL_ASSESSMENT_RE.test(e.text)) issues.push({ path, rule: 'assessment_wording' });
    if ([...e.text.matchAll(PLAN_SOURCE_WORDS)].some((m) => !have.includes(wordForm(m[0]))))
      issues.push({ path, rule: 'invented_source' });
    if (planNumbers(e.text).some((n) => !allowed.has(n)))
      issues.push({ path, rule: 'unsourced_number' });
  });
  return issues;
}

/**
 * ARD 06: brand and shop names a design brief or an Improve rewrite must never name (the person sees
 * Tatva's words; no endorsement). Matched as whole words, case-insensitive.
 */
export const BRAND_WORDS: readonly string[] = [
  'ikea',
  'asian paints',
  'berger',
  'nerolac',
  'godrej',
  'pepperfry',
  'urban ladder',
  'livspace',
  'nilkamal',
  'durian',
  'sleepwell',
  'jaquar',
  'kajaria',
  'somany',
  'hettich',
  'hafele',
  'philips',
  'havells',
  'wipro',
  'home centre',
  'amazon',
  'flipkart',
];
const BRAND_RE = new RegExp(
  `\\b(?:${BRAND_WORDS.map((b) => b.replace(/ /g, '\\s+')).join('|')})\\b`,
  'i',
);

/**
 * ARD 06: the `design_spec` hook (brief and Improve): no measurement, no money figure, no brand in
 * any string.
 */
export function designSpecIssues(output: unknown): BusinessViolation[] {
  const issues = measurementIssues(output);
  for (const { path, text } of strings(output, '$', [])) {
    if (MONEY_RE.test(text)) issues.push({ path, rule: 'money' });
    if (BRAND_RE.test(text)) issues.push({ path, rule: 'brand' });
  }
  return issues;
}

/**
 * ARD 06: the brief's copy step. Code decides how many concepts there are and their order: the
 * concepts are renumbered 1..n and cut to the count the person asked for (`params.concepts`).
 * Preservation, room type and the keep list live in the spec, copied by code, never by the model.
 */
export function copyDesignSpec(output: unknown, params: Record<string, unknown>): unknown {
  const o = output as { concepts?: unknown } | null;
  if (!o || !Array.isArray(o.concepts)) return output;
  const n = Number(params.concepts);
  const list = Number.isInteger(n) && n >= 1 ? o.concepts.slice(0, n) : o.concepts;
  return {
    ...o,
    concepts: (list as unknown[]).map((c, i): unknown =>
      c && typeof c === 'object' ? { ...(c as Record<string, unknown>), index: i + 1 } : c,
    ),
  };
}

/**
 * ARD 08: the `reference_analysis` hook, per item: no measurement, no money figure, no brand in any
 * string, and the refusal must agree with what was seen (`contains_people` needs `refusal: 'person'`).
 * Paths are `$.items[i]...`, so J-30 can mark only the failing pictures.
 */
export function referenceAnalysisIssues(output: unknown): BusinessViolation[] {
  const items = (output as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  const issues: BusinessViolation[] = [];
  items.forEach((item, i) => {
    const base = `$.items[${i}]`;
    const a = (item as { analysis?: Record<string, unknown> } | null)?.analysis;
    if (!a || typeof a !== 'object') return;
    issues.push(...measurementIssues(a, `${base}.analysis`));
    for (const { path, text } of strings(a, `${base}.analysis`, [])) {
      if (MONEY_RE.test(text)) issues.push({ path, rule: 'money' });
      if (BRAND_RE.test(text)) issues.push({ path, rule: 'brand' });
    }
    if (a.contains_people === true && a.refusal !== 'person')
      issues.push({ path: `${base}.analysis.refusal`, rule: 'refusal_inconsistent' });
  });
  return issues;
}

/**
 * ARD 08: code decides which picture each item belongs to: items are matched to the files sent, in
 * order (`params.member_references`), and cut to that count; the model never picks a file id.
 */
export function copyReferenceAnalysis(output: unknown, params: Record<string, unknown>): unknown {
  const o = output as { items?: unknown } | null;
  const sent = Array.isArray(params.member_references)
    ? (params.member_references as { file_id?: unknown }[])
        .map((r) => r?.file_id)
        .filter((x): x is string => typeof x === 'string')
    : [];
  if (!o || !Array.isArray(o.items) || sent.length === 0) return output;
  return {
    ...o,
    items: o.items
      .slice(0, sent.length)
      .map((it, i): unknown =>
        it && typeof it === 'object'
          ? { ...(it as Record<string, unknown>), file_id: sent[i] }
          : it,
      ),
  };
}

/**
 * AI3-02: the `certification_claim` rule. Member-facing AI text never claims safety, strength,
 * certification, approval or code compliance ("structurally safe", "safe to build", "meets IS
 * 875"): those come only from Tatva's own checks and from professionals. A string that cites a
 * validation record (`[VR-<uuid>]`) may state what that record found, but only when the id is in
 * `params.validation_record_ids` (the records the API passed for this run, AI3-10), so a model
 * cannot make a citation up. Until AI3-10 no run passes any id, so every claim is refused. The
 * phrase list and its negation and advice handling live in `@tatva/contracts`
 * (`certificationClaims`), shared with the chat reply guards.
 */
export function certificationIssues(
  output: unknown,
  params?: Record<string, unknown>,
  path = '$',
): BusinessViolation[] {
  const ids = Array.isArray(params?.validation_record_ids)
    ? (params.validation_record_ids as unknown[]).filter((x): x is string => typeof x === 'string')
    : [];
  // A phrase the member wrote themselves (`params.user_text`) may be quoted back.
  const said = new Set(
    typeof params?.user_text === 'string' ? certificationClaims(params.user_text) : [],
  );
  return strings(output, path, [])
    .filter(({ text }) => certificationClaims(text, ids).some((c) => !said.has(c)))
    .map(({ path: p }) => ({ path: p, rule: 'certification_claim' }));
}

/**
 * AI3-09: the `furniture_spec` answer. The schema, then words only in text: the title and every
 * text value may hold no measurement or money (sizes go in the numeric fields, which code checks
 * against the member's input and the Tatva range rules). The copy step below has already emptied a
 * text value that carried a size, so a member's "8 mm dowels" never blocks the whole answer.
 */
export function furnitureSpecIssues(output: unknown): BusinessViolation[] {
  const issues = schemaIssues(FurnitureSpecModelOutput, output);
  if (issues.length) return issues;
  const o = output as FurnitureSpecModelOutput;
  const words = { title: o.title, values: o.values.map((v) => v.text), materials: o.materials };
  const out = measurementIssues(words);
  for (const { path, text } of strings(words, '$', [])) {
    if (MONEY_RE.test(text)) out.push({ path, rule: 'money' });
  }
  return out;
}

/** AI3-09: a text value that carries a size is emptied (the parameter stays missing). Returns new. */
export function copyFurnitureSpec(output: unknown): unknown {
  const o = output as { values?: unknown } | null;
  if (!o || !Array.isArray(o.values)) return output;
  return {
    ...o,
    values: o.values.map((v: unknown) => {
      const x = v as { text?: unknown } | null;
      return x && typeof x.text === 'string' && MEASUREMENT_RE.test(x.text.replace(/-/g, ' '))
        ? { ...x, text: null }
        : v;
    }),
  };
}

/** AHS-P02.7: what an unshown `reply` becomes when it carried a size or a money figure. */
export const PART_MODEL_REPLY_STRIPPED = 'Suggested a part change.';

const unquotedMeasurement = (text: string, said: string | null): boolean => {
  const m = MEASUREMENT_RE.exec(text.replace(/-/g, ' '));
  return !!m && !(said && isQuote(said, m[0]));
};

/**
 * AHS-P02.7 copy step for `part_model`: enum values lower-cased (`normalisePartModelStep`, doc 18),
 * then a `reply` (never shown) that states a size or money the person did not write becomes a fixed
 * sentence, and such an `ask` becomes null (code asks its own question). Returns a new value.
 */
export function copyPartModelStep(output: unknown, params: Record<string, unknown>): unknown {
  const o = normalisePartModelStep(output);
  if (!o || typeof o !== 'object' || Array.isArray(o)) return o;
  const said = typeof params.user_text === 'string' ? params.user_text : null;
  const step = { ...(o as Record<string, unknown>) };
  if (
    typeof step.reply === 'string' &&
    (unquotedMeasurement(step.reply, said) || MONEY_RE.test(step.reply))
  )
    step.reply = PART_MODEL_REPLY_STRIPPED;
  if (
    typeof step.ask === 'string' &&
    (unquotedMeasurement(step.ask, said) || MONEY_RE.test(step.ask))
  )
    step.ask = null;
  return step;
}

/**
 * `part_model` (AHS-P02.7). In order: a coordinate key anywhere is `coordinate`; a tool that would
 * touch trust is `trust_tool`; a tool outside `PART_MODEL_TOOLS` is `unknown_tool` (a plan tool or
 * an invented one, for example from an injected instruction); more than one call is
 * `too_many_calls`; any `PartModelStep` miss is `schema` (a `parts` key, a free field, an unknown
 * param). Then a size the person did not write in `reply` or `ask` is `measurement` and a money
 * figure is `budget` (the copy step has already removed both, so these hold only as a backstop).
 * Quotes on lengths are checked by code (`partProposalFromCall`): an unquoted length goes to the
 * proposal's `missing` list, never into the spec.
 */
export function partModelIssues(
  output: unknown,
  params?: Record<string, unknown>,
): BusinessViolation[] {
  const coords = coordinateKeys(output, '$', []);
  if (coords.length) return coords;
  const o = (output ?? {}) as { tool_calls?: unknown };
  const calls = Array.isArray(o.tool_calls) ? (o.tool_calls as { name?: unknown }[]) : [];
  const named: BusinessViolation[] = [];
  calls.forEach((c, i) => {
    const name = typeof c?.name === 'string' ? c.name : '';
    const path = `$.tool_calls[${i}].name`;
    if (PLAN_TRUST_TOOL_NAMES.includes(name) || TRUST_TOOL_RE.test(name))
      named.push({ path, rule: 'trust_tool' });
    else if (!(PART_MODEL_TOOLS as readonly string[]).includes(name))
      named.push({ path, rule: 'unknown_tool' });
  });
  if (named.length) return named;
  if (calls.length > 1) return [{ path: '$.tool_calls', rule: 'too_many_calls' }];
  const schemaMiss = schemaIssues(PartModelStep, output);
  if (schemaMiss.length) return schemaMiss;
  const step = output as PartModelStep;
  const said = typeof params?.user_text === 'string' ? params.user_text : null;
  const issues: BusinessViolation[] = [];
  const text = (path: string, value: string) => {
    if (unquotedMeasurement(value, said)) issues.push({ path, rule: 'measurement' });
    if (MONEY_RE.test(value)) issues.push({ path, rule: 'budget' });
  };
  text('$.reply', step.reply);
  if (step.ask) text('$.ask', step.ask);
  return issues;
}

/** A capability hook with the `certification_claim` rule added after its own rules. */
export function withCertificationGuard(hook: OutputHook): OutputHook {
  return (output, params) => [...hook(output, params), ...certificationIssues(output, params)];
}

/** The capability rules before AI3-02's guard is added to every text capability. */
const CAPABILITY_HOOKS: Partial<Record<AiCapability, OutputHook>> = {
  // ARD 06: the design brief and Improve.
  design_spec: designSpecIssues,
  // ARD 08: member reference readings.
  reference_analysis: referenceAnalysisIssues,
  // ARD 05: a p3 reading (with `v3`) gets the v3 rules; p1 and p2 keep the measurement check.
  room_analysis: (output) =>
    output && typeof output === 'object' && 'v3' in output
      ? roomReadingV3Issues(output)
      : measurementIssues(output),
  design_brief: briefIssues,
  moodboard: moodboardIssues,
  design_assistant: assistantIssues,
  // TB-11 (D-TB-102): the copy step below has already removed what these refuse.
  pro_brief: proTextIssues,
  boq_draft: (output) => quotationIssues(output),
  client_update: proTextIssues,
  // DS-042 (D-DS-201): the Studio text capabilities. `plan_render` has no text hook. DS-044
  // replaces the `plan_brief` check for the `PlanBriefDraft` shape.
  plan_brief: planBriefIssues,
  // DS-045: the `PlanEditStep` check (tool names, schema, measurements, quotes).
  plan_edit: planEditIssues,
  plan_explain: planExplainIssues,
  // SI-008: Spatial explanations (rewording only).
  spatial_explain: spatialExplainIssues,
  // AI3-09: the furniture spec (words only in text; sizes in numeric fields code checks).
  furniture_spec: furnitureSpecIssues,
  // AHS-P02.7: furniture part proposals (closed tool list, schema, no unquoted size in prose).
  part_model: partModelIssues,
};

/**
 * AI3-02: professional drafts (TB-11) the professional reads, edits and signs for: a brief and a
 * quotation may cite a standard ("as per IS 303"). `client_update` reaches the homeowner, so it
 * keeps the guard.
 */
export const CERTIFICATION_EXEMPT: ReadonlySet<string> = new Set(['pro_brief', 'boq_draft']);

/**
 * Every member-facing text capability's hook, with the AI3-02 `certification_claim` rule. Image-only
 * capabilities (`room_redesign`, `plan_render`, `image_*`, `room_edit`, `room_segment`) have no
 * member text and so no hook.
 */
export const OUTPUT_HOOKS: Partial<Record<AiCapability, OutputHook>> = Object.fromEntries(
  Object.entries(CAPABILITY_HOOKS).map(([cap, hook]) => [
    cap,
    CERTIFICATION_EXEMPT.has(cap) ? hook : withCertificationGuard(hook),
  ]),
);

/**
 * Fields a capability copies from the person's answers instead of trusting the model (D-TB-24): J-30
 * applies the copy before the schema check, and the hook still checks it. Returns a new object.
 */
export type OutputCopy = (output: unknown, params: Record<string, unknown>) => unknown;

/**
 * ARD 12 (carried from 11): a room reading's confidence is a word plus an internal score used only
 * for ordering (screens show the word). A score on the edge of its word's band (for example "low"
 * with 0.4) is a data slip, not a policy breach: the word wins and the score is moved to the
 * nearest value inside the band. Measurements and every other v3 rule still block. Returns a new
 * value; anything that is not a `{ level, score }` object is copied as is.
 */
export function alignConfidenceBands(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(alignConfidenceBands);
  if (!value || typeof value !== 'object') return value;
  const o = value as Record<string, unknown>;
  if (
    (o.level === 'high' || o.level === 'medium' || o.level === 'low') &&
    typeof o.score === 'number' &&
    Number.isFinite(o.score)
  ) {
    if (confidenceBandMatches(o.level, o.score)) return { ...o };
    const clamp = (lo: number, hi: number) => Math.min(hi, Math.max(lo, o.score as number));
    const score =
      o.level === 'high' ? clamp(0.7, 1) : o.level === 'medium' ? clamp(0.4, 0.69) : clamp(0, 0.39);
    return { ...o, score };
  }
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, alignConfidenceBands(v)]));
}

export const OUTPUT_COPIES: Partial<Record<AiCapability, OutputCopy>> = {
  // ARD 12: a v3 reading's confidence scores are aligned to their words before the v3 rules run.
  // AIA-1 (W1): then its v2 openings are rebuilt from the v3 windows and doors.
  room_analysis: (output) =>
    output && typeof output === 'object' && 'v3' in output
      ? rebuildOpeningsFromV3(alignConfidenceBands(output))
      : output,
  design_spec: (output, params) => copyDesignSpec(output, params),
  // AI3-09: text values that carry a size are emptied before the hook.
  furniture_spec: (output) => copyFurnitureSpec(output),
  reference_analysis: (output, params) => copyReferenceAnalysis(output, params),
  design_brief: (output, params) => {
    const expected = params.expected_timeline;
    const o = output as { sections?: Record<string, unknown> } | null;
    if (typeof expected !== 'string' || !o || typeof o.sections !== 'object' || !o.sections)
      return output;
    return { ...o, sections: { ...o.sections, timeline: expected } };
  },
  // DS-044 (D-DS-232): a field whose quote is not the person's words is emptied.
  plan_brief: copyPlanBriefQuotes,
  // AHS-P02.7: enum values lower-cased; an unshown reply or a question that states a size is cleared.
  part_model: copyPartModelStep,
  // TB-11 (D-TB-102, D-TB-114): grounding removes unsourced figures, prices and measurements.
  pro_brief: (output, params) => groundProOutput('pro_brief', output, params),
  boq_draft: (output, params) => groundProOutput('boq_draft', output, params),
  client_update: (output, params) => groundProOutput('client_update', output, params),
};
