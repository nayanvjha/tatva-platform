import type {
  AiRuleBasis,
  AiRuleConfidence,
  AiRuleDomain,
  DesignRuleValue,
  RuleBasis,
} from '@tatva/contracts';
import { type ClearanceRule, DEFAULT_RULES, type RuleKey, type RuleSet } from './rules';

/**
 * AI3-03 rulebook bridge (TATVA-DOCS/43-TATVA-AI-3). The compiled `DEFAULT_RULES` stay the
 * fallback everywhere; the API reads the active `constraint` rows of `ai_rules` and turns them
 * into a `RuleSet` with `ruleSetFromValues`. Only `value_mm`, `preferred_mm` and `source` come
 * from a row; title, severity and basis stay in code, so a row can never make an assumption a
 * blocker. Any row that is unknown or out of range is ignored and that rule keeps its default.
 *
 * Seed 093 is generated from `RULEBOOK_CONSTRAINT_SEED` (packages/db/scripts/gen-ai3-rules-seed.mjs)
 * and a test keeps the seed equal to `DEFAULT_RULES`.
 */

const KEYS = Object.keys(DEFAULT_RULES) as RuleKey[];

/** The rulebook domain of each live clearance rule. */
const DOMAIN_OF: Record<string, AiRuleDomain> = {
  'BED-01': 'spatial',
  'BED-02': 'spatial',
  'WRD-01': 'spatial',
  'WRD-02': 'spatial',
  'WRD-03': 'spatial',
  'LIV-01': 'spatial',
  'H5-PATH': 'spatial',
  'BEAM-01': 'architecture',
  'SRV-01': 'engineering',
};

/** The rulebook basis for a validator basis (regulations and guidelines are published standards). */
const BASIS_OF: Record<RuleBasis, AiRuleBasis> = {
  assumption: 'assumption',
  regulation: 'standard',
  guideline: 'standard',
  geometric: 'drawing',
};

export interface RulebookConstraintSeedRow {
  id: string;
  key: RuleKey;
  domain: AiRuleDomain;
  title: string;
  value: { value_mm: number; preferred_mm?: number };
  source: string;
  basis: AiRuleBasis;
  confidence: AiRuleConfidence;
}

/** Seed 093's constraint rows: every rule in `DEFAULT_RULES`, version 1, active. */
export const RULEBOOK_CONSTRAINT_SEED: readonly RulebookConstraintSeedRow[] = KEYS.map((key) => {
  const r = DEFAULT_RULES[key] as ClearanceRule;
  const basis = BASIS_OF[r.basis];
  return {
    id: r.id,
    key,
    domain: DOMAIN_OF[r.id] ?? 'spatial',
    title: r.title,
    value:
      r.preferred_mm === undefined
        ? { value_mm: r.value_mm }
        : { value_mm: r.value_mm, preferred_mm: r.preferred_mm },
    source: r.source,
    basis,
    confidence: basis === 'assumption' ? 'low' : 'medium',
  };
});

const MAX_MM = 100_000;
const okMm = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_MM;

/**
 * The rule set from active values, on top of `base` (the compiled defaults when left out). Per
 * rule: an unknown id, a value out of range, or a preferred value below the minimum leaves that
 * rule at its base value. A rule with no row keeps its base value. Pure.
 */
export function ruleSetFromValues(
  values: readonly Partial<DesignRuleValue>[] | null | undefined,
  base: RuleSet = DEFAULT_RULES,
): RuleSet {
  if (!values?.length) return base;
  const byId = new Map<string, Partial<DesignRuleValue>>();
  for (const v of values) if (typeof v?.id === 'string') byId.set(v.id, v);
  const out = { ...base } as Record<RuleKey, ClearanceRule>;
  for (const key of KEYS) {
    const rule = base[key] as ClearanceRule;
    const row = byId.get(rule.id);
    if (!row || !okMm(row.value_mm)) continue;
    const hasPreferred = rule.preferred_mm !== undefined;
    let preferred: number | undefined;
    if (hasPreferred) {
      const p = row.preferred_mm ?? rule.preferred_mm!;
      if (!okMm(p) || p < row.value_mm) continue;
      preferred = p;
    } else if (row.preferred_mm !== undefined) {
      continue; // a value name this rule does not have
    }
    const source =
      typeof row.source === 'string' && row.source.trim() && row.source.length <= 200
        ? row.source
        : rule.source;
    out[key] = {
      ...rule,
      value_mm: row.value_mm,
      ...(preferred !== undefined ? { preferred_mm: preferred } : {}),
      source,
    };
  }
  return out as RuleSet;
}

/** The values of a rule set in the `DEFAULT_RULES` order (what `GET /design/rules` sends). */
export function ruleValuesOf(set: RuleSet): DesignRuleValue[] {
  return KEYS.map((key) => {
    const r = set[key] as ClearanceRule;
    return {
      id: r.id,
      value_mm: r.value_mm,
      ...(r.preferred_mm !== undefined ? { preferred_mm: r.preferred_mm } : {}),
      source: r.source,
    };
  });
}

/** FNV-1a 32-bit over a string, as 8 hex digits (no node crypto, so it runs on the phone). */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** A stable version for a rule set: equal values give an equal version. */
export function ruleSetVersion(set: RuleSet): string {
  return `rules-${fnv1a(JSON.stringify(ruleValuesOf(set)))}`;
}

/** The version of the compiled defaults (what an unchanged rulebook serves). */
export const DEFAULT_RULES_SET_VERSION = ruleSetVersion(DEFAULT_RULES);

/** True when a rule set has exactly the compiled default values and sources. */
export function isDefaultRuleSet(set: RuleSet): boolean {
  return ruleSetVersion(set) === DEFAULT_RULES_SET_VERSION;
}

/** The rule value names a constraint row may carry for a rule id, or null for an unknown id. */
export function constraintValueNames(ruleId: string): ('value_mm' | 'preferred_mm')[] | null {
  const rule = Object.values(DEFAULT_RULES).find((r) => r.id === ruleId) as
    | ClearanceRule
    | undefined;
  if (!rule) return null;
  return rule.preferred_mm === undefined ? ['value_mm'] : ['value_mm', 'preferred_mm'];
}

export interface RulebookInstructionSeedRow {
  id: string;
  domain: AiRuleDomain;
  title: string;
  text: string;
  source: string;
}

const FRAG = 'packages/ai/src/prompt-engine/fragments.ts (Tatva prompt wording, no new figures)';

/**
 * Seed 093's instruction rows: prompt guidance per domain, all `draft` (no workflow reads them
 * until staff promote one). Wording is taken from the existing prompt fragments; no figures.
 */
export const RULEBOOK_INSTRUCTION_SEED: readonly RulebookInstructionSeedRow[] = [
  {
    id: 'ARC-KEEP-01',
    domain: 'architecture',
    title: 'Keep the architecture',
    text: 'Keep every wall, window, door, the ceiling, the floor plan shape and the camera framing as they are, with the same number of windows and doors.',
    source: FRAG,
  },
  {
    id: 'INT-USE-01',
    domain: 'interior',
    title: 'The room keeps its use',
    text: 'The room keeps its use: no sofa, daybed or TV unit in place of a bed, cot, desk, chair, wardrobe or screen.',
    source: FRAG,
  },
  {
    id: 'INT-COMPACT-01',
    domain: 'interior',
    title: 'Compact rooms',
    text: 'In a compact room use lighter colours, fewer and lighter pieces, and wall-mounted or multi-use furniture.',
    source: FRAG,
  },
  {
    id: 'EXT-BALC-01',
    domain: 'exterior',
    title: 'Balconies',
    text: 'On a balcony use weather-tolerant materials, plants and compact seating; the railings and grilles stay.',
    source: FRAG,
  },
  {
    id: 'FUR-STORE-01',
    domain: 'furniture',
    title: 'Storage first',
    text: 'Prefer built-in and vertical storage, and lofts or under-bed storage where they already exist.',
    source: FRAG,
  },
  {
    id: 'FUR-KIDS-01',
    domain: 'furniture',
    title: 'Kids rooms',
    text: 'In a kids bedroom choose durable, easy-clean finishes, rounded edges, and space to study and play.',
    source: FRAG,
  },
  {
    id: 'WAL-ITEMS-01',
    domain: 'wall',
    title: 'Small wall items stay',
    text: 'Small wall items stay in place, same type and size, only their finish restyled: mirrors, wall clocks, wall shelves, hooks, hanging rails, switchboards.',
    source: FRAG,
  },
  {
    id: 'CEI-KEEP-01',
    domain: 'ceiling',
    title: 'The ceiling stays',
    text: 'Keep the ceiling as it is in the room photo; it is part of the architecture, with the walls, windows and doors.',
    source: FRAG,
  },
  {
    id: 'LGT-BED-01',
    domain: 'lighting',
    title: 'Soft bedside light',
    text: 'In a bedroom the bed is the focus and bedside light is soft.',
    source: FRAG,
  },
  {
    id: 'LGT-TASK-01',
    domain: 'lighting',
    title: 'Light where the task is',
    text: 'Put light above the dining table, at the bathroom mirror and near the study desk; daylight comes first.',
    source: FRAG,
  },
  {
    id: 'DEC-TEXT-01',
    domain: 'decor',
    title: 'No text or people',
    text: 'Do not add people, pets, text, letters, logos, brand names, price tags or measurements to a picture.',
    source: FRAG,
  },
  {
    id: 'MAT-WET-01',
    domain: 'materials',
    title: 'Wet areas',
    text: 'Bathrooms and utility areas use water-tolerant floor and wall finishes; kitchen surfaces are easy to clean.',
    source: FRAG,
  },
  {
    id: 'SPA-PATH-01',
    domain: 'spatial',
    title: 'Keep the walking path',
    text: 'Keep a clear walking path from the door to the window and between the seating; never block a door or a window.',
    source: FRAG,
  },
  {
    id: 'ENG-VENT-01',
    domain: 'engineering',
    title: 'Keep ventilation open',
    text: 'Never block windows, ventilators or balcony doors; keep the paths for cross-ventilation open.',
    source: FRAG,
  },
  {
    id: 'ENG-CLAIM-01',
    domain: 'engineering',
    title: 'No safety claims',
    text: 'Never say a design is structurally safe, certified or approved; say that a qualified engineer must check it.',
    source: 'packages/contracts/src/design-status.ts certification guard (AI3-02)',
  },
  {
    id: 'MFG-KITCHEN-01',
    domain: 'manufacturing',
    title: 'Modular kitchen units',
    text: 'A modular kitchen has base and wall units with tall storage, and the counter follows the work order of storing, washing and cooking.',
    source: FRAG,
  },
];
