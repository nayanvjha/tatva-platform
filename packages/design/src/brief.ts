import {
  type AssistantBrief,
  type AssistantNumber,
  type BedSize,
  type BriefConflict,
  type BriefPatch,
  type BriefWeights,
  BRIEF_WEIGHT_KEYS,
  DEFAULT_BRIEF_WEIGHTS,
  type DesignSceneAny,
  type LengthArg,
  type LibraryItem,
  type Opening,
  type SceneObject,
  type ToldLength,
  type WallSide,
} from '@tatva/contracts';
import { footprint, overlaps } from './geometry';
import { DEMO_LIBRARY } from './library';
import { outlineArea, servicesOf, wallSpan } from './outline';
import { type RuleSet, rulesForScene } from './rules';
import { measurement } from './scene';
import { BENCH_ASSUMPTIONS } from './sizing';
import { parseLength } from './units';
import { DOUBLE_BED_MIN_WIDTH_MM, doorSweep, windowZone } from './validate';

/**
 * TB-9 brief engine (D-TB-73, D-TB-76, D-TB-77). Pure functions: merge a model's brief patch,
 * check the brief against the room before any layout, and score a candidate layout against the
 * member's weights. Every conflict carries the numbers it computed, so the reply about it can be
 * checked by the number guard. Sizes come from the object library and clearances from the rule
 * table; nothing here is a new engineering value.
 */

const ALL_WALLS: WallSide[] = ['north', 'east', 'south', 'west'];

export function emptyBrief(): AssistantBrief {
  return {
    room_use: null,
    people: null,
    must_keep: [],
    wants: {
      bed_size: null,
      wardrobe: false,
      desk: false,
      seating: 0,
      storage: false,
      tv: false,
      puja_unit: false,
    },
    light_note: null,
    privacy_note: null,
    style_ids: [],
    weights: { ...DEFAULT_BRIEF_WEIGHTS },
    told_lengths: [],
  };
}

// ---------------------------------------------------------------------------------------------
// Lengths from the member's words (D-TB-73)

export type LengthArgResult =
  | { ok: true; value_mm: number; quote: string }
  | {
      ok: false;
      quote: string;
      reason: 'not_member_words' | 'no_length' | 'ambiguous' | 'out_of_range';
    };

const LENGTH_IN_TEXT =
  /(\d+(?:\.\d+)?)\s*(mm|cm|metres|meters|metre|meter|m|feet|foot|ft|inches|inch|in|'|")(?:\s*(\d+(?:\.\d+)?)\s*(?:inches|inch|in|"))?(?![a-z])/gi;

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Reads a `LengthArg`: the quote must be the member's own words (found in `memberText`), and must
 * hold exactly one length with a unit, read by `parseLength`. A bare number is refused: "12" could
 * be feet or metres, and the engine never guesses.
 */
export function readLengthArg(arg: LengthArg, memberText: string): LengthArgResult {
  const quote = arg.quote.trim();
  if (!squash(memberText).includes(squash(quote))) {
    return { ok: false, quote, reason: 'not_member_words' };
  }
  const hits = [...quote.replace(/,/g, '').matchAll(LENGTH_IN_TEXT)];
  if (!hits.length) return { ok: false, quote, reason: 'no_length' };
  if (hits.length > 1) return { ok: false, quote, reason: 'ambiguous' };
  const raw = hits[0]![0]
    .toLowerCase()
    .replace(/metres|meters|metre|meter/, 'm')
    .replace(/feet|foot/, 'ft');
  const mm = parseLength(raw);
  if (mm === null) return { ok: false, quote, reason: 'no_length' };
  if (mm < 1 || mm > 100_000) return { ok: false, quote, reason: 'out_of_range' };
  return { ok: true, value_mm: mm, quote };
}

export interface BriefPatchResult {
  brief: AssistantBrief;
  /** Lengths read from this patch, stored as typed by the member (estimated). */
  told: ToldLength[];
  refused: { quote: string; reason: Exclude<LengthArgResult, { ok: true }>['reason'] }[];
}

const MAX_TOLD = 12;

/**
 * Merges a patch into a brief and returns a new brief; the input is not changed. `wants` and
 * `weights` merge key by key; lists replace. A told length replaces an earlier one about the same
 * thing (except `other`). Lengths are read from the member's words only; a quote that is not in
 * `memberText` is refused and changes nothing.
 */
export function applyBriefPatch(
  brief: AssistantBrief,
  patch: BriefPatch,
  memberText: string,
): BriefPatchResult {
  const next: AssistantBrief = {
    ...brief,
    must_keep: [...brief.must_keep],
    wants: { ...brief.wants },
    style_ids: [...brief.style_ids],
    weights: { ...brief.weights },
    told_lengths: [...brief.told_lengths],
  };
  if (patch.room_use !== undefined) next.room_use = patch.room_use;
  if (patch.people !== undefined) next.people = patch.people;
  if (patch.must_keep) next.must_keep = [...new Set(patch.must_keep)];
  if (patch.wants) {
    for (const [k, v] of Object.entries(patch.wants)) {
      if (v !== undefined) (next.wants as Record<string, unknown>)[k] = v;
    }
  }
  if (patch.light_note !== undefined) next.light_note = patch.light_note;
  if (patch.privacy_note !== undefined) next.privacy_note = patch.privacy_note;
  if (patch.style_ids) next.style_ids = [...new Set(patch.style_ids)];
  if (patch.weights) {
    for (const [k, v] of Object.entries(patch.weights)) {
      if (v !== undefined) next.weights[k as keyof BriefWeights] = v;
    }
  }
  const told: ToldLength[] = [];
  const refused: BriefPatchResult['refused'] = [];
  for (const t of patch.told ?? []) {
    const read = readLengthArg(t.length, memberText);
    if (!read.ok) {
      refused.push({ quote: read.quote, reason: read.reason });
      continue;
    }
    const entry: ToldLength = {
      about: t.about,
      quote: read.quote.slice(0, 80),
      measurement: measurement(read.value_mm, 'typed_by_user', { note: 'Told in the assistant' }),
    };
    told.push(entry);
    next.told_lengths = next.told_lengths.filter((x) => x.about === 'other' || x.about !== t.about);
    next.told_lengths.push(entry);
  }
  if (next.told_lengths.length > MAX_TOLD) next.told_lengths = next.told_lengths.slice(-MAX_TOLD);
  return { brief: next, told, refused };
}

/** The numbers the brief itself holds, which a reply may repeat (D-TB-74). */
export function briefNumbers(brief: AssistantBrief): AssistantNumber[] {
  const out: AssistantNumber[] = [];
  if (brief.people !== null) out.push({ value: brief.people, unit: 'nos', source: 'brief people' });
  if (brief.wants.seating > 0)
    out.push({ value: brief.wants.seating, unit: 'nos', source: 'brief seats wanted' });
  for (const t of brief.told_lengths) {
    out.push({
      value: t.measurement.value_mm,
      unit: 'mm',
      source: `told by the member: ${t.about}`,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Library sizes for wants

/**
 * Bed size words to library bed widths. Single is below the validator's double-bed minimum
 * (1,200 mm, `DOUBLE_BED_MIN_WIDTH_MM`); the bands above it follow the library's own beds (queen
 * 1,620 to 1,650, king 1,920). A size with no library bed in its band takes the narrowest bed
 * above the band's lower edge, and says so in the number's source.
 */
export const BED_SIZE_MIN_WIDTH_MM: Record<BedSize, number> = {
  single: 0,
  double: DOUBLE_BED_MIN_WIDTH_MM,
  queen: 1_500,
  king: 1_800,
};
const BED_SIZE_MAX_WIDTH_MM: Record<BedSize, number> = {
  single: DOUBLE_BED_MIN_WIDTH_MM,
  double: 1_500,
  queen: 1_800,
  king: Infinity,
};

export function bedForSize(
  size: BedSize,
  library: readonly LibraryItem[] = DEMO_LIBRARY,
): { item: LibraryItem; in_band: boolean } | null {
  const beds = library.filter((i) => i.category === 'bed').sort((a, b) => a.width_mm - b.width_mm);
  const min = BED_SIZE_MIN_WIDTH_MM[size];
  const max = BED_SIZE_MAX_WIDTH_MM[size];
  const inBand = beds.find((b) => b.width_mm >= min && b.width_mm < max);
  if (inBand) return { item: inBand, in_band: true };
  const above = beds.find((b) => b.width_mm >= min);
  return above ? { item: above, in_band: false } : null;
}

function narrowest(category: LibraryItem['category'], library: readonly LibraryItem[]) {
  return (
    library.filter((i) => i.category === category).sort((a, b) => a.width_mm - b.width_mm)[0] ??
    null
  );
}

// ---------------------------------------------------------------------------------------------
// Wall runs

/** Clear stretches of one wall between its ends (less notches) and its openings, in mm. */
export function freeRuns(scene: DesignSceneAny, wall: WallSide): number[] {
  const span = wallSpan(scene, wall);
  const cuts = scene.room.openings
    .filter((o) => o.wall === wall)
    .map((o) => [o.offset_mm, o.offset_mm + o.width.value_mm] as const)
    .sort((a, b) => a[0] - b[0]);
  const runs: number[] = [];
  let at = span.from_mm;
  for (const [a, b] of cuts) {
    if (a > at) runs.push(Math.min(a, span.to_mm) - at);
    at = Math.max(at, b);
  }
  if (span.to_mm > at) runs.push(span.to_mm - at);
  return runs.filter((r) => r > 0);
}

// ---------------------------------------------------------------------------------------------
// Conflicts (D-TB-77)

const mmNum = (value: number, source: string): AssistantNumber => ({
  value: Math.round(value),
  unit: 'mm',
  source,
});
const fmt = (mm: number) => `${Math.round(mm).toLocaleString('en-IN')} mm`;

export interface ConflictOptions {
  rules?: RuleSet;
  library?: readonly LibraryItem[];
}

/**
 * Checks a brief against the room before any layout: the bed and its side strips against every
 * wall, a desk and a wardrobe against the clear wall runs, each must-keep piece against the door
 * swing, the doorway and the windows, and a TV against the switch boards of a v2 room. Same brief
 * and scene, same list, in a fixed order.
 */
export function checkBriefConflicts(
  brief: AssistantBrief,
  scene: DesignSceneAny,
  options: ConflictOptions = {},
): BriefConflict[] {
  const rules = options.rules ?? rulesForScene(scene);
  const library = options.library ?? DEMO_LIBRARY;
  const out: BriefConflict[] = [];
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const roomNums = [mmNum(W, 'room width'), mmNum(D, 'room depth')];

  // Bed plus side strips (BED-01) and the foot space (BED-02), on any wall.
  const size = brief.wants.bed_size;
  const bed = size ? bedForSize(size, library) : null;
  if (size && bed) {
    const { item } = bed;
    const sides = item.width_mm >= DOUBLE_BED_MIN_WIDTH_MM ? 2 : 1;
    const side = rules.bed_side.value_mm;
    const needAlong = item.width_mm + sides * side;
    const needOut = item.depth_mm + rules.bed_foot.value_mm;
    const fitsSomewhere = ALL_WALLS.some((w) => {
      const span = wallSpan(scene, w);
      const across = w === 'north' || w === 'south' ? D : W;
      return span.to_mm - span.from_mm >= needAlong && across >= needOut;
    });
    if (!fitsSomewhere) {
      const src = bed.in_band ? `library ${item.id}` : `library ${item.id}, nearest to ${size}`;
      out.push({
        id: `bed_too_wide:${size}`,
        kind: 'bed_too_wide',
        rule_id: rules.bed_side.id,
        message: `A ${size} bed is ${fmt(item.width_mm)} wide; with ${sides === 2 ? 'two side strips' : 'one side strip'} of ${fmt(side)} it needs ${fmt(needAlong)} along a wall and ${fmt(needOut)} out from it. The room is ${fmt(W)} by ${fmt(D)}.`,
        numbers: [
          mmNum(item.width_mm, `${src} width`),
          mmNum(item.depth_mm, `${src} length`),
          mmNum(side, `${rules.bed_side.id} side strip`),
          mmNum(rules.bed_foot.value_mm, `${rules.bed_foot.id} foot space`),
          mmNum(needAlong, 'bed width plus side strips'),
          mmNum(needOut, 'bed length plus foot space'),
          ...roomNums,
        ],
      });
    }
  }

  // Desk and wardrobe against the clear wall runs (GEO-01: every piece sits inside the walls).
  if (brief.wants.desk && brief.wants.wardrobe) {
    const desk = narrowest('desk', library);
    const wardrobe = narrowest('wardrobe', library);
    if (desk && wardrobe) {
      const runs = ALL_WALLS.flatMap((w) => freeRuns(scene, w)).sort((a, b) => b - a);
      const r0 = runs[0] ?? 0;
      const r1 = runs[1] ?? 0;
      const big = Math.max(desk.width_mm, wardrobe.width_mm);
      const small = Math.min(desk.width_mm, wardrobe.width_mm);
      const together = desk.width_mm + wardrobe.width_mm;
      const ok = r0 >= together || (r0 >= big && r1 >= small);
      if (!ok) {
        out.push({
          id: 'wall_run_too_short:desk+wardrobe',
          kind: 'wall_run_too_short',
          rule_id: 'GEO-01',
          message: `A desk (${fmt(desk.width_mm)}) and a wardrobe (${fmt(wardrobe.width_mm)}) need ${fmt(together)} of clear wall on one wall, or two clear stretches; the longest clear stretch is ${fmt(r0)} and the next ${fmt(r1)}.`,
          numbers: [
            mmNum(desk.width_mm, `library ${desk.id} width`),
            mmNum(wardrobe.width_mm, `library ${wardrobe.id} width`),
            mmNum(together, 'desk plus wardrobe'),
            mmNum(r0, 'longest clear wall stretch'),
            mmNum(r1, 'next clear wall stretch'),
          ],
        });
      }
    }
  }

  // Must-keep pieces against the door (OPN-01) and the windows (OPN-02).
  for (const keepId of brief.must_keep) {
    const obj = scene.objects.find((o) => o.id === keepId);
    if (!obj || obj.floor_layer) continue;
    const poly = footprint(obj);
    for (const op of scene.room.openings) {
      if (op.kind === 'door') {
        const sweep = doorSweep(op, W, D);
        const doorway = windowZone(op, W, D, 600);
        if ((sweep && overlaps(poly, sweep)) || overlaps(poly, doorway)) {
          out.push({
            id: `must_keep_blocks_door:${obj.id}:${op.id}`,
            kind: 'must_keep_blocks_door',
            rule_id: 'OPN-01',
            message: `${obj.label}, which you want to keep, is in the way of the door (${fmt(op.width.value_mm)} wide) as it opens or in the doorway.`,
            numbers: [
              mmNum(op.width.value_mm, `${op.id} width`),
              mmNum(obj.width_mm, `${obj.id} width`),
              mmNum(obj.depth_mm, `${obj.id} depth`),
            ],
          });
        }
      } else if (blocksWindow(obj, op, W, D)) {
        out.push({
          id: `must_keep_blocks_window:${obj.id}:${op.id}`,
          kind: 'must_keep_blocks_window',
          rule_id: 'OPN-02',
          message: `${obj.label}, which you want to keep, stands in front of a window and its top (${fmt(obj.elevation_mm + obj.height_mm)}) is above the sill (${fmt(op.sill_mm)}).`,
          numbers: [
            mmNum(obj.elevation_mm + obj.height_mm, `${obj.id} top`),
            mmNum(op.sill_mm, `${op.id} sill`),
          ],
        });
      }
    }
  }

  // A TV needs a switch board (SRV-01), known only on a v2 room where services are drawn.
  if (brief.wants.tv && scene.schema_version === 2) {
    const boards = servicesOf(scene).filter((s) => s.kind === 'switch_board').length;
    if (boards === 0) {
      out.push({
        id: 'service_missing:tv:switch_board',
        kind: 'service_missing',
        rule_id: rules.service_gap.id,
        message:
          'A TV needs a switch board on its wall, and none is drawn in this room. Add the switch boards you have, or say the TV can wait.',
        numbers: [{ value: boards, unit: 'nos', source: 'switch boards drawn in the room' }],
      });
    }
  }
  return out;
}

function blocksWindow(obj: SceneObject, op: Opening, W: number, D: number): boolean {
  if (op.kind !== 'window' || obj.floor_layer) return false;
  const top = obj.elevation_mm + obj.height_mm;
  if (top <= op.sill_mm || obj.elevation_mm >= op.sill_mm + op.height_mm) return false;
  return overlaps(footprint(obj), windowZone(op, W, D));
}

/** All the numbers a list of conflicts carries. */
export function conflictNumbers(conflicts: readonly BriefConflict[]): AssistantNumber[] {
  return conflicts.flatMap((c) => c.numbers);
}

// ---------------------------------------------------------------------------------------------
// Weights (D-TB-76)

export type WeightParts = Record<keyof BriefWeights, number>;

const STORAGE: SceneObject['category'][] = ['wardrobe', 'dresser', 'tv_unit'];
const round = (n: number) => Math.round(n * 10_000) / 10_000;

function seatsOf(o: SceneObject): number {
  if (o.category === 'chair') return 1;
  if (o.category === 'sofa' || o.category === 'bench') {
    return Math.max(1, Math.floor(o.width_mm / BENCH_ASSUMPTIONS.seat_width_comfortable_mm));
  }
  return 0;
}

/**
 * How well a layout serves each concern, 0 to 1, and the weighted sum. Storage: storage fronts
 * (wardrobe, dresser, TV unit) over the longest wall. Seating: seats (sofa and bench by the
 * comfortable seat width, a chair one) over the people in the brief, or four. Circulation: the
 * floor left free. Light: the share of windows nothing tall stands in front of. Privacy: the bed
 * kept out of the strip seen through the door. Work: a desk placed. Same scene, same score.
 */
export function weightsScore(
  scene: DesignSceneAny,
  weights: BriefWeights,
  people: number | null = null,
): { score: number; parts: WeightParts } {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const objs = scene.objects;
  const solid = objs.filter((o) => !o.floor_layer);
  const longest = Math.max(
    ...ALL_WALLS.map((w) => {
      const s = wallSpan(scene, w);
      return s.to_mm - s.from_mm;
    }),
  );
  const storageRun = objs
    .filter((o) => STORAGE.includes(o.category))
    .reduce((a, o) => a + o.width_mm, 0);
  const seats = objs.reduce((a, o) => a + seatsOf(o), 0);
  const area = outlineArea(scene);
  const used = solid.reduce((a, o) => a + o.width_mm * o.depth_mm, 0);
  const windows = scene.room.openings.filter((o) => o.kind === 'window');
  const clearWindows = windows.filter((w) => !solid.some((o) => blocksWindow(o, w, W, D))).length;
  const bed = objs.find((o) => o.category === 'bed');
  const doors = scene.room.openings.filter((o) => o.kind === 'door');
  const seen =
    bed &&
    doors.some((d) =>
      overlaps(
        footprint(bed),
        windowZone(d, W, D, d.wall === 'north' || d.wall === 'south' ? D : W),
      ),
    );
  const parts: WeightParts = {
    storage: round(Math.min(1, longest > 0 ? storageRun / longest : 0)),
    seating: round(Math.min(1, seats / (people ?? 4))),
    circulation: round(Math.max(0, Math.min(1, area > 0 ? 1 - used / area : 0))),
    light: round(windows.length ? clearWindows / windows.length : 0),
    privacy: seen ? 0 : 1,
    work: objs.some((o) => o.category === 'desk') ? 1 : 0,
  };
  const score = round(BRIEF_WEIGHT_KEYS.reduce((a, k) => a + weights[k] * parts[k], 0));
  return { score, parts };
}
