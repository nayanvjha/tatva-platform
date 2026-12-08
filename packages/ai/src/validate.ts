/**
 * Schema or nothing, then business checks (21/10 section 12 items 6 and 7, prompt 09 section 10).
 * The schema subset covers what `ai_prompts.schema` uses: type, properties, required,
 * additionalProperties false, items, enum, minLength, maxLength, minItems, maxItems, pattern, and
 * anyOf (how `z.toJSONSchema` writes a nullable field, for example `RoomAnalysis.room_type`).
 */
import { isMachineToken } from './pii';

export type JsonSchema = {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  enum?: unknown[];
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  pattern?: string;
  anyOf?: JsonSchema[];
};

export interface SchemaIssue {
  path: string;
  rule: string;
}

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

/** Validates `value` against the subset; an empty schema `{}` accepts anything (the MB-8 skeleton rows). */
export function checkSchema(value: unknown, schema: JsonSchema, path = '$'): SchemaIssue[] {
  const issues: SchemaIssue[] = [];
  if (schema.anyOf) {
    const tries = schema.anyOf.map((s) => checkSchema(value, s, path));
    if (tries.some((t) => t.length === 0)) return [];
    // Report the branch of the value's own type (a nullable enum reports `enum`), else `any_of`.
    const sameType = tries.find(
      (t) => !t.some((i) => i.path === path && i.rule.startsWith('type_')),
    );
    return sameType ?? [{ path, rule: 'any_of' }];
  }
  if (schema.type) {
    const t = typeOf(value);
    const ok = t === schema.type || (schema.type === 'number' && t === 'integer');
    if (!ok) return [{ path, rule: `type_${schema.type}` }];
  }
  if (schema.enum && !schema.enum.some((e) => e === value)) issues.push({ path, rule: 'enum' });
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength)
      issues.push({ path, rule: 'min_length' });
    if (schema.maxLength !== undefined && value.length > schema.maxLength)
      issues.push({ path, rule: 'max_length' });
    if (schema.pattern && !new RegExp(schema.pattern).test(value))
      issues.push({ path, rule: 'pattern' });
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum)
      issues.push({ path, rule: 'minimum' });
    if (schema.maximum !== undefined && value > schema.maximum)
      issues.push({ path, rule: 'maximum' });
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems)
      issues.push({ path, rule: 'min_items' });
    if (schema.maxItems !== undefined && value.length > schema.maxItems)
      issues.push({ path, rule: 'max_items' });
    if (schema.items)
      value.forEach((v, i) => issues.push(...checkSchema(v, schema.items!, `${path}[${i}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? [])
      if (!(key in obj)) issues.push({ path: `${path}.${key}`, rule: 'required' });
    for (const [key, v] of Object.entries(obj)) {
      const sub = schema.properties?.[key];
      if (sub) issues.push(...checkSchema(v, sub, `${path}.${key}`));
      else if (schema.additionalProperties === false)
        issues.push({ path: `${path}.${key}`, rule: 'additional' });
    }
  }
  return issues;
}

/**
 * Business rules (SC section 12.5 AI rule 3; AI spec 14-MVP-DEFINITION/09 section 4): no prices or
 * rates, no measurements, no "best" rankings, no guarantees or buildability claims, no URLs, phone
 * numbers or emails, no text speaking as Tatva staff.
 */
export const BUSINESS_RULES: { rule: string; re: RegExp }[] = [
  {
    rule: 'price',
    re: /(?:₹|rs\.?\s?|inr\s?|\$|usd\s?|lakh|crore)\s?\d|\d[\d,.]*\s?(?:₹|rs\b|inr\b|lakh|lakhs|crore|crores|per\s+(?:sq|square))/i,
  },
  // A figure within a few words of rate, price or cost ("the price of cane is 90"; MB-8 eval finding).
  { rule: 'rate', re: /\b(?:rate|price|cost|budget)s?\b[^.\d\n]{0,30}\d/i },
  {
    rule: 'measurement',
    re: /\d+(?:\.\d+)?\s?(?:sq\.?\s?ft|sqft|square\s+feet|sq\.?\s?m\b|feet|foot|ft\b|inch(?:es)?|cm\b|mm\b|metres?|meters?|m2\b)/i,
  },
  { rule: 'best', re: /\b(?:best|top-rated|number one|no\.?\s?1|#1)\b/i },
  { rule: 'guarantee', re: /\b(?:guarantee[ds]?|warrant(?:y|ied)|assured)\b/i },
  {
    rule: 'buildability',
    re: /\b(?:structurally sound|load[- ]bearing is fine|safe to (?:build|demolish)|approved by (?:the )?(?:municipal|authority))\b/i,
  },
  { rule: 'url', re: /\bhttps?:\/\/|\bwww\.\S+/i },
  { rule: 'email', re: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i },
  { rule: 'phone', re: /(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/ },
  {
    rule: 'staff_voice',
    re: /\b(?:as (?:a |the )?tatva (?:team|staff|employee)|tatva (?:support|staff) here)\b/i,
  },
];

export interface BusinessViolation {
  path: string;
  rule: string;
}

/**
 * A string that is exactly a UUID or a machine hash is an identifier (an element or file the answer cites), not words
 * a person reads; the cited ids are checked against what the caller can see elsewhere. MVP-T9: a
 * random id whose last group holds ten digits in a row read as a phone number and blocked the answer.
 */
function strings(value: unknown, path = '$', out: { path: string; text: string }[] = []) {
  if (typeof value === 'string') {
    if (!isMachineToken(value)) out.push({ path, text: value });
  } else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      strings(v, `${path}.${k}`, out);
  }
  return out;
}

/** Every string in the output is checked; any violation rejects the output (one stricter retry, then failed). */
export function checkBusinessRules(value: unknown): BusinessViolation[] {
  const out: BusinessViolation[] = [];
  for (const { path, text } of strings(value)) {
    for (const { rule, re } of BUSINESS_RULES) if (re.test(text)) out.push({ path, rule });
  }
  return out;
}

export type ValidationOutcome =
  | { ok: true; output: unknown }
  | {
      ok: false;
      error_code: 'EMPTY_OUTPUT' | 'VALIDATION_REMOVED_CONTENT';
      issues: { path: string; rule: string }[];
    };

/** Schema first (parse failure is EMPTY_OUTPUT), then business rules (VALIDATION_REMOVED_CONTENT). */
export function validateOutput(output: unknown, schema: JsonSchema): ValidationOutcome {
  if (
    output === undefined ||
    output === null ||
    (typeof output === 'string' && output.trim() === '')
  ) {
    return { ok: false, error_code: 'EMPTY_OUTPUT', issues: [{ path: '$', rule: 'empty' }] };
  }
  const issues = checkSchema(output, schema);
  if (issues.length > 0) return { ok: false, error_code: 'EMPTY_OUTPUT', issues };
  const violations = checkBusinessRules(output);
  if (violations.length > 0)
    return { ok: false, error_code: 'VALIDATION_REMOVED_CONTENT', issues: violations };
  return { ok: true, output };
}
