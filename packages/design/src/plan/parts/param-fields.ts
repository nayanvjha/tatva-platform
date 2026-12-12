import type { PartSpec } from '@tatva/contracts';
import { PART_FAMILIES } from './commands';
import { isPartOpKey } from './part-ops';
import { FREE_CABINET_RANGES } from './families/free-cabinet';
import { SHELF_UNIT_RANGES } from './families/shelf-unit';
import { TABLE_RANGES } from './families/table';
import type { FamilyGenerator } from './families/types';

/** Which side of the piece's envelope a param sets, if any (the inspector's W, D and H). */
export type EnvelopeSide = 'width' | 'depth' | 'height';

/**
 * AHS-P05.4: one family param as an inspector field. The value is the resolved one (defaults
 * filled), so a field never shows blank for a param the generator has a value for; `null` is a
 * param with no value (a table without a drawer, a shelf count the family works out itself).
 * Ranges are read from the family (its `ParamDef`s, else the range table the generator itself
 * refuses with), never copied: the generator stays the one authority (doc 18 section 5).
 */
export interface PartParamField {
  key: string;
  unit: 'mm' | 'count' | 'choice';
  value: number | string | null;
  min: number | null;
  max: number | null;
  choices?: readonly string[];
  /** Set for the param that drives the envelope's width, depth or height. */
  side: EnvelopeSide | null;
}

/** The params that drive the envelope, first match wins (a table's height is `table_height`). */
const SIDE_KEYS: Readonly<Record<EnvelopeSide, readonly string[]>> = {
  width: ['overall_width'],
  depth: ['overall_depth'],
  height: ['overall_height', 'table_height'],
};

/** The range tables the families without `ParamDef`s refuse with (read, not copied). */
function rangeOf(gen: FamilyGenerator, key: string): { min: number | null; max: number | null } {
  const def = gen.params?.find((d) => d.key === key);
  if (def) return { min: def.min, max: def.max };
  const table =
    gen.family === 'shelf_unit' || gen.family === 'storage'
      ? SHELF_UNIT_RANGES[key]
      : gen.family === 'free_cabinet'
        ? FREE_CABINET_RANGES[key as keyof typeof FREE_CABINET_RANGES]
        : gen.family === 'table' && TABLE_RANGES[key]
          ? { min: TABLE_RANGES[key][0], max: TABLE_RANGES[key][1] }
          : undefined;
  return table ? { min: table.min, max: table.max } : { min: null, max: null };
}

/**
 * The fields of a piece's part spec, in the family's own key order. A length or count with no
 * value is listed only when it is a count (the shelf count the family can work out); the optional
 * drawer lengths of a table appear once the table has a drawer.
 */
export function partParamFields(spec: PartSpec): PartParamField[] {
  const gen = PART_FAMILIES.get(spec.family);
  if (!gen) return [];
  const resolved = gen.resolve(spec.params).params ?? spec.params;
  const sideOf = (key: string): EnvelopeSide | null => {
    for (const side of ['width', 'depth', 'height'] as const) {
      const first = SIDE_KEYS[side].find((k) => gen.keys.includes(k));
      if (first === key) return side;
    }
    return null;
  };
  const out: PartParamField[] = [];
  // AHS-P05.6: the modelling operations have their own panel (`partOpValues`), not this list.
  for (const key of gen.keys.filter((k) => !isPartOpKey(k))) {
    const def = gen.params?.find((d) => d.key === key);
    const unit: PartParamField['unit'] =
      def?.unit ??
      ((gen.choices ?? []).includes(key)
        ? 'choice'
        : (gen.counts ?? []).includes(key)
          ? 'count'
          : 'mm');
    const raw = resolved[key];
    const value = typeof raw === 'number' || typeof raw === 'string' ? raw : null;
    if (value === null && unit !== 'count') continue;
    out.push({
      key,
      unit,
      value,
      ...rangeOf(gen, key),
      ...(def?.choices ? { choices: def.choices } : {}),
      side: sideOf(key),
    });
  }
  return out;
}

/**
 * A typed value checked against the field's range before anything is sent: null when it fits,
 * else the reason naming the range. Never clamps. Choices are checked against their words.
 */
export function partParamProblem(
  field: Pick<PartParamField, 'unit' | 'min' | 'max' | 'choices'>,
  value: number | string,
): 'not_whole' | 'out_of_range' | 'not_a_choice' | null {
  if (field.unit === 'choice')
    return typeof value === 'string' && (field.choices ?? []).includes(value)
      ? null
      : 'not_a_choice';
  if (typeof value !== 'number' || !Number.isInteger(value)) return 'not_whole';
  if ((field.min !== null && value < field.min) || (field.max !== null && value > field.max))
    return 'out_of_range';
  return null;
}
