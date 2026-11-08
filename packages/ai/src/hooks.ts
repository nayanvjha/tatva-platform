import {
  AssistantStep,
  PlanBriefDraftOutput,
  PlanEditStepOutput,
  PlanExplanationOutput,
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

/**
 * The shared Studio check (DS-042, D-DS-201): a coordinate, size or rotation key anywhere is
 * `coordinate` and ends the check; then any schema miss is `schema`; then a measurement in the
 * named free-text fields is `measurement`.
 */
function studioIssues(
  schema: ZodType,
  output: unknown,
  freeText: (o: Record<string, unknown>) => { path: string; value: unknown }[],
): BusinessViolation[] {
  const coords = coordinateKeys(output, '$', []);
  if (coords.length) return coords;
  const schemaMiss = schemaIssues(schema, output);
  if (schemaMiss.length) return schemaMiss;
  return freeText(output as Record<string, unknown>).flatMap(({ path, value }) =>
    measurementIssues(value, path),
  );
}

const lower = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * `plan_brief` (DS-042): the shared check on `questions`; and every `told` quote must appear in the
 * person's own words (`params.user_text`, checked when given), so a length, facing or budget is
 * never invented, only quoted (`told_not_quoted`).
 */
export function planBriefIssues(
  output: unknown,
  params?: Record<string, unknown>,
): BusinessViolation[] {
  const issues = studioIssues(PlanBriefDraftOutput, output, (o) => [
    { path: '$.questions', value: o.questions },
  ]);
  if (issues.length) return issues;
  const said = params?.user_text;
  if (typeof said !== 'string') return [];
  const told = (output as PlanBriefDraftOutput).told;
  return Object.entries<string | null>(told)
    .filter(([, quote]) => quote !== null && !lower(said).includes(lower(quote)))
    .map(([k]) => ({ path: `$.told.${k}`, rule: 'told_not_quoted' }));
}

/** `plan_edit` (DS-042): the shared check on the reply and on every tool argument that is text. */
export function planEditIssues(output: unknown): BusinessViolation[] {
  return studioIssues(PlanEditStepOutput, output, (o) => [
    { path: '$.reply', value: o.reply },
    { path: '$.tools', value: o.tools },
  ]);
}

/**
 * `plan_explain` (DS-042): the shared check on every explanation's text; and each `rule_id` must
 * be one the caller gave (`params.rule_ids`, checked when given), so an explanation never cites a
 * rule the checker did not raise (`unknown_rule`).
 */
export function planExplainIssues(
  output: unknown,
  params?: Record<string, unknown>,
): BusinessViolation[] {
  const issues = studioIssues(PlanExplanationOutput, output, (o) =>
    (o.explanations as { text: string }[]).map((e, i) => ({
      path: `$.explanations[${i}].text`,
      value: e.text,
    })),
  );
  if (issues.length) return issues;
  const given = params?.rule_ids;
  if (!Array.isArray(given)) return [];
  return (output as PlanExplanationOutput).explanations.flatMap((e, i) =>
    given.includes(e.rule_id)
      ? []
      : [{ path: `$.explanations[${i}].rule_id`, rule: 'unknown_rule' }],
  );
}

export const OUTPUT_HOOKS: Partial<Record<AiCapability, OutputHook>> = {
  room_analysis: (output) => measurementIssues(output),
  design_brief: briefIssues,
  moodboard: moodboardIssues,
  design_assistant: assistantIssues,
  // TB-11 (D-TB-102): the copy step below has already removed what these refuse.
  pro_brief: proTextIssues,
  boq_draft: (output) => quotationIssues(output),
  client_update: proTextIssues,
  // DS-042 (D-DS-201): the Studio text capabilities. `plan_render` has no text hook.
  plan_brief: planBriefIssues,
  plan_edit: (output) => planEditIssues(output),
  plan_explain: planExplainIssues,
};

/**
 * Fields a capability copies from the person's answers instead of trusting the model (D-TB-24): J-30
 * applies the copy before the schema check, and the hook still checks it. Returns a new object.
 */
export type OutputCopy = (output: unknown, params: Record<string, unknown>) => unknown;

export const OUTPUT_COPIES: Partial<Record<AiCapability, OutputCopy>> = {
  design_brief: (output, params) => {
    const expected = params.expected_timeline;
    const o = output as { sections?: Record<string, unknown> } | null;
    if (typeof expected !== 'string' || !o || typeof o.sections !== 'object' || !o.sections)
      return output;
    return { ...o, sections: { ...o.sections, timeline: expected } };
  },
  // TB-11 (D-TB-102, D-TB-114): grounding removes unsourced figures, prices and measurements.
  pro_brief: (output, params) => groundProOutput('pro_brief', output, params),
  boq_draft: (output, params) => groundProOutput('boq_draft', output, params),
  client_update: (output, params) => groundProOutput('client_update', output, params),
};
