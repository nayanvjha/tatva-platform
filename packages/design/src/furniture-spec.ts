import {
  deriveDesignStatus,
  FURNITURE_MAX_MATERIALS,
  FURNITURE_PARAMETER_INFO,
  FURNITURE_REQUIRED_PARAMETERS,
  FURNITURE_SPEC_CATEGORY_LABELS,
  FURNITURE_TEXT_MAX,
  FURNITURE_VALUE_BOUNDS,
  type AiRuleBasis,
  type AiRuleConfidence,
  type DesignOutputStatus,
  type FurnitureGivenValue,
  type FurnitureMaterialPart,
  type FurnitureParameter,
  type FurnitureRangeState,
  type FurnitureRuleRef,
  type FurnitureSpecCategory,
  type FurnitureSpecMissing,
  type FurnitureSpecModelOutput,
  type FurnitureSpecValueView,
  type FurnitureStoredMaterial,
  type FurnitureStoredValue,
} from '@tatva/contracts';

/**
 * AI3-09 furniture intelligence (TATVA-DOCS/43-TATVA-AI-3). Pure code: the range rules, the
 * parameter check and the step that turns Tatva AI's answer into stored values. The model proposes;
 * this file decides what is kept.
 *
 * Range rules (`FUR-*`). Every value is quoted from TATVA-DOCS/27 doc 06 section 3 with its label
 * there. Most are Tatva assumptions ("PA" in doc 06): they warn only and are shown as assumptions.
 * Seed 106 copies them into the rulebook (`ai_rules`, kind `check`, domain `furniture`) as drafts
 * for staff review, generated from `FURNITURE_RULEBOOK_SEED` with an equality test. The check runs
 * from these compiled values (as AI3-03's clearance rules do), because a `check` row cannot be
 * written or promoted with values yet.
 *
 * Parameters with no sourced range (back angle, leg section, material grade, joint types, intended
 * load, and the overall sizes of most categories) are never proposed: without the member's value
 * they stay on the "missing before it can be made" list (North Star P5).
 */

export interface FurnitureRangeRule {
  id: string;
  category: FurnitureSpecCategory;
  parameter: FurnitureParameter;
  title: string;
  min: number | null;
  max: number | null;
  basis: AiRuleBasis;
  source: string;
}

const DOC06 = 'TATVA-DOCS/27 doc 06';

export const FURNITURE_RANGE_RULES: readonly FurnitureRangeRule[] = [
  {
    id: 'FUR-CHR-01',
    category: 'chair',
    parameter: 'seat_height',
    title: 'Chair seat height',
    min: 430,
    max: 485,
    basis: 'assumption',
    source: `${DOC06} 3.2: 430 to 485 (ADA s903.5 bench range, F7); residential use a Tatva assumption`,
  },
  {
    id: 'FUR-CHR-02',
    category: 'chair',
    parameter: 'seat_depth',
    title: 'Dining chair seat depth',
    min: 400,
    max: 450,
    basis: 'assumption',
    source: `${DOC06} 3.2: 400 to 450 for dining (Tatva assumption)`,
  },
  {
    id: 'FUR-CHR-03',
    category: 'chair',
    parameter: 'seat_width',
    title: 'Chair seat width per person',
    min: 450,
    max: null,
    basis: 'assumption',
    source: `${DOC06} 3.2: 450 minimum per person (Tatva assumption, Indian hip breadth to confirm)`,
  },
  {
    id: 'FUR-SOF-01',
    category: 'sofa',
    parameter: 'seat_height',
    title: 'Sofa seat height',
    min: 400,
    max: 450,
    basis: 'assumption',
    source: `${DOC06} 3.3: 400 to 450 (Tatva assumption, Panero and Neufert to confirm)`,
  },
  {
    id: 'FUR-SOF-02',
    category: 'sofa',
    parameter: 'seat_depth',
    title: 'Sofa seat depth',
    min: 500,
    max: 650,
    basis: 'assumption',
    source: `${DOC06} 3.3: 500 to 600, deep lounge up to 650 (Tatva assumption)`,
  },
  {
    id: 'FUR-SOF-03',
    category: 'sofa',
    parameter: 'overall_depth',
    title: 'Sofa overall depth',
    min: 800,
    max: 1000,
    basis: 'assumption',
    source: `${DOC06} 3.3: 800 to 1000 (Tatva assumption)`,
  },
  {
    id: 'FUR-DIN-01',
    category: 'dining_table',
    parameter: 'table_height',
    title: 'Dining table height',
    min: 710,
    max: 865,
    basis: 'standard',
    source: `${DOC06} 3.6: ADA accessible range 710 to 865 (F7); NKBA seated dining 762 (24/r06 DIN-01)`,
  },
  {
    id: 'FUR-BED-01',
    category: 'bed',
    parameter: 'mattress_top_height',
    title: 'Bed mattress top height',
    min: 450,
    max: 550,
    basis: 'assumption',
    source: `${DOC06} 3.7: 450 to 550 (Tatva assumption)`,
  },
  {
    id: 'FUR-WRD-01',
    category: 'wardrobe',
    parameter: 'overall_depth',
    title: 'Hanging wardrobe depth',
    min: 550,
    max: 650,
    basis: 'assumption',
    source: `${DOC06} 3.8: 550 to 650 overall for hanging (Tatva assumption)`,
  },
  {
    id: 'FUR-WRD-02',
    category: 'wardrobe',
    parameter: 'shutter_width',
    title: 'Hinged shutter width',
    min: 400,
    max: 600,
    basis: 'assumption',
    source: `${DOC06} 3.8: hinged leaves commonly 400 to 600 (Tatva assumption)`,
  },
];

export function furnitureRule(
  category: FurnitureSpecCategory,
  parameter: FurnitureParameter,
): FurnitureRangeRule | null {
  return (
    FURNITURE_RANGE_RULES.find((r) => r.category === category && r.parameter === parameter) ?? null
  );
}

export interface FurnitureRulebookSeedRow {
  id: string;
  domain: 'furniture';
  kind: 'check';
  title: string;
  value: {
    category: FurnitureSpecCategory;
    parameter: FurnitureParameter;
    unit: 'mm';
    min_mm: number | null;
    max_mm: number | null;
  };
  source: string;
  basis: AiRuleBasis;
  confidence: AiRuleConfidence;
}

/** Seed 106's rulebook rows: every range rule, version 1, draft. */
export const FURNITURE_RULEBOOK_SEED: readonly FurnitureRulebookSeedRow[] =
  FURNITURE_RANGE_RULES.map((r) => ({
    id: r.id,
    domain: 'furniture',
    kind: 'check',
    title: r.title,
    value: {
      category: r.category,
      parameter: r.parameter,
      unit: 'mm',
      min_mm: r.min,
      max_mm: r.max,
    },
    source: r.source,
    basis: r.basis,
    confidence: r.basis === 'assumption' ? 'low' : 'medium',
  }));

/** The parts a category's materials may name (a closed list per category for the prompt). */
export const FURNITURE_MATERIAL_PARTS: Readonly<
  Record<FurnitureSpecCategory, readonly FurnitureMaterialPart[]>
> = {
  chair: ['frame', 'seat', 'back', 'legs', 'upholstery'],
  sofa: ['frame', 'upholstery', 'legs'],
  dining_table: ['top', 'legs', 'frame'],
  bed: ['frame', 'headboard', 'legs', 'upholstery'],
  wardrobe: ['carcass', 'shutters'],
};

// ---- Turning the model's answer into stored values ---------------------------------------------

/** One material Tatva may recommend: an active knowledge card or a confirmed catalogue finish. */
export interface FurnitureAllowedMaterial {
  source: 'knowledge' | 'catalogue';
  ref_id: string;
  /** The knowledge key (`oak`) or the finish slug (`teak-honey`). */
  key: string;
}

export interface FinishFurnitureSpecInput {
  category: FurnitureSpecCategory;
  /** The member's words after the personal-data strip. */
  memberText: string;
  given: readonly FurnitureGivenValue[];
  /** The model's answer (already schema- and hook-checked), or null when no call was made. */
  output: FurnitureSpecModelOutput | null;
  allowedMaterials: readonly FurnitureAllowedMaterial[];
}

export interface FinishedFurnitureSpec {
  title: string;
  /** Numbers (mm, degrees, seats): `furniture_specs.dims`. */
  dims: FurnitureStoredValue[];
  /** Words (grade, joints, load): `furniture_specs.construction`. */
  construction: FurnitureStoredValue[];
  materials: FurnitureStoredMaterial[];
  /** What code removed from the answer, for the log (never shown). */
  dropped: { values: number; materials: number };
}

const isText = (p: FurnitureParameter) => FURNITURE_PARAMETER_INFO[p].unit === 'text';
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** The numbers written in the member's words ("450", "1,800", "12.5"). */
export function furnitureNumbersIn(text: string): number[] {
  return [...text.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, '')));
}

function inBounds(p: FurnitureParameter, v: number): boolean {
  const unit = FURNITURE_PARAMETER_INFO[p].unit;
  if (unit === 'text') return false;
  const b = FURNITURE_VALUE_BOUNDS[unit];
  return Number.isInteger(v) && v >= b.min && v <= b.max;
}

function withinRule(rule: FurnitureRangeRule, v: number): boolean {
  return (rule.min === null || v >= rule.min) && (rule.max === null || v <= rule.max);
}

/**
 * Code's part of a furniture spec. In order, per required parameter of the category:
 * 1. a value the member typed is kept as `specified`, whatever the model said;
 * 2. a value the model says the member gave is `specified` only when the member's text holds the
 *    same number (or, for words, the same words); otherwise it is treated as a proposal;
 * 3. a proposal is kept only for a parameter with a range rule and only inside that range;
 * 4. anything else is dropped, so the parameter is listed as missing.
 * Parameters outside the category are dropped. Materials are kept only when their key is an
 * allowed one, once per part.
 */
export function finishFurnitureSpec(input: FinishFurnitureSpecInput): FinishedFurnitureSpec {
  const required = FURNITURE_REQUIRED_PARAMETERS[input.category];
  const text = norm(input.memberText);
  const said = new Set(furnitureNumbersIn(input.memberText));
  const given = new Map(input.given.map((g) => [g.parameter, g.value]));
  const answered = new Map<FurnitureParameter, FurnitureSpecModelOutput['values'][number]>();
  let droppedValues = 0;
  for (const v of input.output?.values ?? []) {
    if (!required.includes(v.parameter) || answered.has(v.parameter)) droppedValues += 1;
    else answered.set(v.parameter, v);
  }

  const dims: FurnitureStoredValue[] = [];
  const construction: FurnitureStoredValue[] = [];
  for (const p of required) {
    const push = (value: number | string, origin: FurnitureStoredValue['origin']) =>
      (isText(p) ? construction : dims).push({ parameter: p, value, origin });
    const typed = given.get(p);
    if (typed !== undefined) {
      push(typeof typed === 'string' ? typed.slice(0, FURNITURE_TEXT_MAX) : typed, 'specified');
      continue;
    }
    const a = answered.get(p);
    if (!a) continue;
    if (isText(p)) {
      const words = a.text ? norm(a.text) : '';
      // Words are only ever the member's: a grade, a joint or a load is never proposed.
      if (a.from_member && words && text.includes(words)) push(a.text!.trim(), 'specified');
      else droppedValues += 1;
      continue;
    }
    const n = typeof a.number === 'number' ? Math.round(a.number) : null;
    if (n === null || !inBounds(p, n)) {
      droppedValues += 1;
      continue;
    }
    if (a.from_member && said.has(n)) {
      push(n, 'specified');
      continue;
    }
    const rule = furnitureRule(input.category, p);
    if (rule && withinRule(rule, n)) push(n, 'proposed');
    else droppedValues += 1;
  }

  const allowed = new Map(input.allowedMaterials.map((m) => [m.key.toLowerCase(), m]));
  const materials: FurnitureStoredMaterial[] = [];
  let droppedMaterials = 0;
  for (const m of input.output?.materials ?? []) {
    const hit = allowed.get(m.key.trim().toLowerCase());
    if (
      !hit ||
      !FURNITURE_MATERIAL_PARTS[input.category].includes(m.part) ||
      materials.length >= FURNITURE_MAX_MATERIALS ||
      materials.some((x) => x.part === m.part && x.ref_id === hit.ref_id)
    ) {
      droppedMaterials += 1;
      continue;
    }
    materials.push({ part: m.part, source: hit.source, ref_id: hit.ref_id });
  }

  const title = (input.output?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return {
    title: title || FURNITURE_SPEC_CATEGORY_LABELS[input.category],
    dims,
    construction,
    materials,
    dropped: { values: droppedValues, materials: droppedMaterials },
  };
}

/**
 * A member's edit: each value set is `specified`; a null clears it (it goes back on the missing
 * list). Parameters outside the category are ignored. Returns new lists in the category's order.
 */
export function applyFurnitureValues(
  category: FurnitureSpecCategory,
  current: readonly FurnitureStoredValue[],
  updates: readonly { parameter: FurnitureParameter; value: number | string | null }[],
): { dims: FurnitureStoredValue[]; construction: FurnitureStoredValue[] } {
  const required = FURNITURE_REQUIRED_PARAMETERS[category];
  const byParam = new Map(current.map((v) => [v.parameter, v]));
  for (const u of updates) {
    if (!required.includes(u.parameter)) continue;
    if (u.value === null) byParam.delete(u.parameter);
    else byParam.set(u.parameter, { parameter: u.parameter, value: u.value, origin: 'specified' });
  }
  const ordered = required.flatMap((p) => (byParam.has(p) ? [byParam.get(p)!] : []));
  return {
    dims: ordered.filter((v) => !isText(v.parameter)),
    construction: ordered.filter((v) => isText(v.parameter)),
  };
}

// ---- The parameter check -----------------------------------------------------------------------

export interface FurnitureParameterCheckInput {
  category: FurnitureSpecCategory;
  values: readonly FurnitureStoredValue[];
}

export interface FurnitureParameterCheck {
  values: FurnitureSpecValueView[];
  missing: FurnitureSpecMissing[];
  /** Values outside their range rule (warnings: every furniture rule warns only). */
  outside: number;
  design_status: DesignOutputStatus;
}

function ruleRef(rule: FurnitureRangeRule): FurnitureRuleRef {
  return {
    rule_id: rule.id,
    min: rule.min,
    max: rule.max,
    basis: rule.basis,
    assumption: rule.basis === 'assumption',
    source: rule.source,
  };
}

/**
 * `furnitureParameterCheck(spec)`: the required parameters of the category, each with its value
 * (and range rule, when one exists) or on the missing list. A value outside its rule is shown as
 * below or above, never changed. The status is AI3-02's: a spec is a design whose sizes are
 * estimates until measured, so it is `preliminary_design`; no record here can lift it.
 */
export function furnitureParameterCheck(
  input: FurnitureParameterCheckInput,
): FurnitureParameterCheck {
  const byParam = new Map(input.values.map((v) => [v.parameter, v]));
  const values: FurnitureSpecValueView[] = [];
  const missing: FurnitureSpecMissing[] = [];
  let outside = 0;
  for (const p of FURNITURE_REQUIRED_PARAMETERS[input.category]) {
    const info = FURNITURE_PARAMETER_INFO[p];
    const v = byParam.get(p);
    if (!v) {
      missing.push({ parameter: p, label: info.label, unit: info.unit });
      continue;
    }
    const rule = info.unit === 'text' ? null : furnitureRule(input.category, p);
    let range: FurnitureRangeState | null = null;
    if (rule && typeof v.value === 'number') {
      range =
        rule.min !== null && v.value < rule.min
          ? 'below'
          : rule.max !== null && v.value > rule.max
            ? 'above'
            : 'within';
      if (range !== 'within') outside += 1;
    }
    values.push({
      parameter: p,
      label: info.label,
      unit: info.unit,
      value: v.value,
      origin: v.origin,
      rule: rule ? ruleRef(rule) : null,
      range,
    });
  }
  const sizes = values.filter((v) => v.unit === 'mm').map(() => 'estimated' as const);
  return {
    values,
    missing,
    outside,
    design_status: deriveDesignStatus({ hasDesign: true, sizes }),
  };
}
