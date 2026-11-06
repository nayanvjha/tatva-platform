import type {
  AdaptCandidate,
  AdaptCandidateV2,
  BriefWeights,
  DesignDna,
  DesignScene,
  DesignSceneAny,
  DesignSceneV2,
  ItemSignal,
  LibraryItem,
  RoomType,
  SceneObject,
  WallSide,
} from '@tatva/contracts';
import { objectFromLibrary } from './commands';
import {
  footprint,
  localRectToPolygon,
  overlaps,
  polygonInsideRect,
  type Polygon,
} from './geometry';
import { weightsScore } from './brief';
import { DEMO_LIBRARY, DEMO_MATERIALS } from './library';
import { solidPolygons, wallSpan } from './outline';
import { type RuleSet, rulesForScene } from './rules';
import { proposeBenchOptions } from './sizing';
import { clearDepth, doorSweep, validateScene, windowZone } from './validate';

/**
 * "Adapt to my room" (master prompt §4.4, §6 stage 4): a rule-based layout proposer. It reads
 * the real room (size, door, windows), picks library items by explainable signals, and places
 * them by enumerating wall-flush positions on a 50 mm step, rejecting any that collide, sit in a
 * door sweep or go through a wall, and preferring positions with the clearances the rule table
 * asks for. Then the full validator checks each candidate. No language model writes coordinates
 * (24/04 §7). This is a heuristic search, not a trained model and not an optimal solver; the
 * CP-SAT proposer in 24/04 §7 is the planned replacement.
 */

export const ADAPT_METHOD = 'rule_based_layout_v1' as const;
const STEP = 50;
const BEDROOMS: RoomType[] = ['bedroom', 'master_bedroom', 'kids_bedroom'];

export interface Strategy {
  key: string;
  title: string;
  intent: string;
  /** Wall preference for the bed headboard, best first. */
  bedWall: (scene: DesignSceneAny) => WallSide[];
  storageWall: (scene: DesignSceneAny, bedWall: WallSide) => WallSide[];
  tone: 'as_inspired' | 'lighter' | 'contrast';
}

const ALL_WALLS: WallSide[] = ['north', 'east', 'south', 'west'];
const opposite: Record<WallSide, WallSide> = {
  north: 'south',
  south: 'north',
  east: 'west',
  west: 'east',
};

/** The solid length of a wall: the whole wall, less any notch at its ends (TB-8). */
function wallLength(scene: DesignSceneAny, w: WallSide) {
  const span = wallSpan(scene, w);
  return span.to_mm - span.from_mm;
}
function openingLength(scene: DesignSceneAny, w: WallSide, kind?: 'door' | 'window') {
  return scene.room.openings
    .filter((o) => o.wall === w && (!kind || o.kind === kind))
    .reduce((a, o) => a + o.width.value_mm, 0);
}
/** Longest solid wall first: wall length minus openings; walls with a door last. */
function solidWalls(scene: DesignSceneAny): WallSide[] {
  return [...ALL_WALLS].sort((a, b) => {
    const da = openingLength(scene, a, 'door') > 0 ? 1 : 0;
    const db = openingLength(scene, b, 'door') > 0 ? 1 : 0;
    if (da !== db) return da - db;
    return (
      wallLength(scene, b) -
      openingLength(scene, b) -
      (wallLength(scene, a) - openingLength(scene, a))
    );
  });
}

export const STRATEGIES: Strategy[] = [
  {
    key: 'bed_long_wall',
    title: 'Calm and centred',
    intent: 'Bed centred on the longest solid wall, storage kept away from the door swing.',
    bedWall: solidWalls,
    storageWall: (scene, bed) => solidWalls(scene).filter((w) => w !== bed),
    tone: 'as_inspired',
  },
  {
    key: 'bed_facing_window',
    title: 'Morning light',
    intent: 'Headboard on the wall opposite the window, so the bed looks out; lighter finishes.',
    bedWall: (scene) => {
      const win = scene.room.openings.find((o) => o.kind === 'window');
      const first = win ? [opposite[win.wall]] : [];
      return [...first, ...solidWalls(scene).filter((w) => !first.includes(w))];
    },
    storageWall: (scene, bed) => solidWalls(scene).filter((w) => w !== bed),
    tone: 'lighter',
  },
  {
    key: 'storage_wall',
    title: 'Storage first',
    intent:
      'The longest solid wall goes to storage; the bed takes the next wall; deeper contrast finishes.',
    bedWall: (scene) => solidWalls(scene).slice(1).concat(solidWalls(scene).slice(0, 1)),
    storageWall: (scene) => solidWalls(scene),
    tone: 'contrast',
  },
];

// ---------------------------------------------------------------------------------------------
// Signals (explainable, separate; master prompt §5)

function styleSignal(item: LibraryItem, dna: DesignDna | null): ItemSignal {
  const wanted = dna?.styles.values ?? [];
  if (!wanted.length)
    return { signal: 'style_match', score: 0.5, reason: 'No style known for the inspiration' };
  const hit = item.styles.filter((s) => wanted.includes(s));
  return hit.length
    ? {
        signal: 'style_match',
        score: 1,
        reason: `Matches the inspiration's style: ${hit.join(', ')}`,
      }
    : { signal: 'style_match', score: 0, reason: 'Different style from the inspiration' };
}

function materialFor(item: LibraryItem, dna: DesignDna | null, tone: Strategy['tone']) {
  const tags = dna?.materials.values ?? [];
  const options = DEMO_MATERIALS.filter((m) => item.material_ids.includes(m.id));
  const tagged = options.find((m) => m.tag_slug && tags.includes(m.tag_slug));
  if (tone === 'as_inspired' && tagged) {
    return {
      id: tagged.id,
      signal: {
        signal: 'material_match',
        score: 1,
        reason: `Uses ${tagged.label}, tagged in the inspiration`,
      } as ItemSignal,
    };
  }
  const wantTone = tone === 'lighter' ? 'light' : tone === 'contrast' ? 'dark' : null;
  const toned = wantTone ? options.find((m) => m.tone === wantTone) : undefined;
  if (toned) {
    return {
      id: toned.id,
      signal: {
        signal: 'material_match',
        score: 0.5,
        reason: `${toned.label}: a ${wantTone} finish for this concept${tagged ? `; ${tagged.label} is the inspiration's material` : ''}`,
      } as ItemSignal,
    };
  }
  if (tagged) {
    return {
      id: tagged.id,
      signal: {
        signal: 'material_match',
        score: 1,
        reason: `Uses ${tagged.label}, tagged in the inspiration`,
      } as ItemSignal,
    };
  }
  return {
    id: item.default_material_id,
    signal: {
      signal: 'material_match',
      score: tags.length ? 0 : 0.5,
      reason: tags.length
        ? 'No finish for this item matches the inspiration'
        : 'No material known for the inspiration',
    } as ItemSignal,
  };
}

// ---------------------------------------------------------------------------------------------
// Placement

interface Placed {
  obj: SceneObject;
  poly: Polygon;
}

const ROT: Record<WallSide, number> = { north: 0, east: 90, south: 180, west: 270 };

function wallPose(scene: DesignSceneAny, wall: WallSide, along: number, depth: number) {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  switch (wall) {
    case 'north':
      return { x: along, y: depth / 2 };
    case 'south':
      return { x: along, y: D - depth / 2 };
    case 'west':
      return { x: depth / 2, y: along };
    case 'east':
      return { x: W - depth / 2, y: along };
  }
}

function fits(
  scene: DesignSceneAny,
  placed: Placed[],
  obj: SceneObject,
  avoidWindows: boolean,
): boolean {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const poly = footprint(obj);
  if (!polygonInsideRect(poly, W, D)) return false;
  // TB-8 (D-TB-65): never into a notch or a column.
  if (solidPolygons(scene).some((s) => overlaps(poly, s))) return false;
  if (!obj.floor_layer && placed.some((p) => !p.obj.floor_layer && overlaps(poly, p.poly)))
    return false;
  for (const op of scene.room.openings) {
    const sweep = doorSweep(op, W, D);
    if (sweep && !obj.floor_layer && overlaps(poly, sweep)) return false;
    if (op.kind === 'door' && !obj.floor_layer) {
      // Keep the doorway itself clear even for sliding and out-swinging doors.
      const zone = windowZone(op, W, D, 600);
      if (overlaps(poly, zone)) return false;
    }
    if (
      avoidWindows &&
      op.kind === 'window' &&
      obj.height_mm > op.sill_mm &&
      overlaps(poly, windowZone(op, W, D))
    ) {
      return false;
    }
  }
  return true;
}

function needFront(obj: SceneObject, rules: RuleSet) {
  if (obj.category === 'bed') return rules.bed_foot.value_mm;
  if (obj.front_access === 'hinged_doors') return rules.wardrobe_hinged.value_mm;
  if (obj.front_access === 'sliding_doors') return rules.wardrobe_sliding.value_mm;
  if (obj.front_access === 'drawers') return obj.depth_mm + rules.drawer_standing.value_mm;
  return 0;
}

function placeOnWalls(
  scene: DesignSceneAny,
  placed: Placed[],
  base: SceneObject,
  walls: WallSide[],
  rules: RuleSet,
  prefer: 'centre' | 'any',
): SceneObject | null {
  let best: { obj: SceneObject; score: number } | null = null;
  walls.forEach((wall, wallRank) => {
    const span = wallSpan(scene, wall);
    const len = span.to_mm - span.from_mm;
    for (
      let along = span.from_mm + base.width_mm / 2;
      along <= span.to_mm - base.width_mm / 2;
      along += STEP
    ) {
      const pose = wallPose(scene, wall, along, base.depth_mm);
      const obj = {
        ...base,
        x_mm: Math.round(pose.x),
        y_mm: Math.round(pose.y),
        rotation_deg: ROT[wall],
      };
      if (!fits(scene, placed, obj, obj.height_mm > 1_000)) continue;
      const ctx = {
        W: scene.room.width.value_mm,
        D: scene.room.depth.value_mm,
        blockers: placed.filter((p) => !p.obj.floor_layer),
        solids: solidPolygons(scene),
      };
      const front = needFront(obj, rules);
      let score = -wallRank * 1_000;
      if (front) score += Math.min(clearDepth(ctx, obj, 'front', front), front) >= front ? 500 : 0;
      if (obj.category === 'bed') {
        const span: [number, number] = [0, obj.depth_mm / 2];
        const sides = [
          clearDepth(ctx, obj, 'left', rules.bed_side.value_mm, span),
          clearDepth(ctx, obj, 'right', rules.bed_side.value_mm, span),
        ];
        score += sides.filter((s) => s >= rules.bed_side.value_mm).length * 300;
      }
      if (prefer === 'centre') score -= Math.abs(along - (span.from_mm + len / 2)) / 10;
      if (!best || score > best.score) best = { obj, score };
    }
  });
  return best ? (best as { obj: SceneObject }).obj : null;
}

function relativeTo(
  anchor: SceneObject,
  base: SceneObject,
  lx: number,
  ly: number,
  rotation = anchor.rotation_deg,
): SceneObject {
  const [p] = localRectToPolygon(anchor, { minX: lx, maxX: lx, minY: ly, maxY: ly });
  return { ...base, x_mm: Math.round(p!.x), y_mm: Math.round(p!.y), rotation_deg: rotation };
}

// ---------------------------------------------------------------------------------------------

export interface AdaptOptions {
  dna?: DesignDna | null;
  rules?: RuleSet;
  library?: readonly LibraryItem[];
  /**
   * TB-9 (D-TB-76): the member's weights from the assistant brief. When given, candidates are
   * ordered by `weightsScore` after the DNA signal has chosen the items (a stable sort, so ties keep
   * the strategy order). Left out, the order is exactly as before.
   */
  weights?: BriefWeights | null;
  /** People in the brief, for the seating part of the weighted score. */
  people?: number | null;
}

function ranked(
  category: LibraryItem['category'],
  dna: DesignDna | null,
  library: readonly LibraryItem[],
) {
  return library
    .filter((i) => i.category === category)
    .map((item) => ({ item, style: styleSignal(item, dna) }))
    .sort((a, b) => b.style.score - a.style.score || b.item.width_mm - a.item.width_mm);
}

/**
 * Candidates for a v1 or v2 room; each candidate's scene has the version of the input. On a v2 room
 * the search keeps out of notches and columns, and any candidate the validator still finds GEO-03
 * in is dropped (D-TB-65). Rules: `options.rules`, else the defaults with the scene's overrides.
 */
export function adaptRoom(scene: DesignScene, options?: AdaptOptions): AdaptCandidate[];
export function adaptRoom(scene: DesignSceneV2, options?: AdaptOptions): AdaptCandidateV2[];
export function adaptRoom(
  scene: DesignSceneAny,
  options?: AdaptOptions,
): (AdaptCandidate | AdaptCandidateV2)[];
export function adaptRoom(
  scene: DesignSceneAny,
  options: AdaptOptions = {},
): (AdaptCandidate | AdaptCandidateV2)[] {
  const rules = options.rules ?? rulesForScene(scene);
  // Each candidate scene is `{ ...scene, objects }`, so it keeps the input's version.
  const out = adaptAny(scene, { ...options, rules }).filter(
    (c) => !c.validation.findings.some((f) => f.rule_id === 'GEO-03'),
  ) as (AdaptCandidate | AdaptCandidateV2)[];
  const weights = options.weights;
  if (!weights) return out;
  const scored = out.map((c) => ({
    c,
    score: weightsScore(c.scene, weights, options.people ?? null).score,
  }));
  return scored.sort((a, b) => b.score - a.score).map((s) => s.c);
}

type AnyCandidate = Omit<AdaptCandidate, 'scene'> & { scene: DesignSceneAny };

function adaptAny(scene: DesignSceneAny, options: AdaptOptions): AnyCandidate[] {
  const dna = options.dna ?? null;
  const rules = options.rules!;
  const library = options.library ?? DEMO_LIBRARY;
  if (scene.room.room_type === 'living') return adaptLiving(scene, dna, rules, library);
  if (!BEDROOMS.includes(scene.room.room_type)) return [];
  const seen = new Set<string>();
  const out: AnyCandidate[] = [];
  // A master bedroom gets a double bed (room_suitability); a kids' bedroom tries single beds first.
  const all = ranked('bed', dna, library);
  const beds =
    scene.room.room_type === 'master_bedroom'
      ? all.filter((b) => b.item.width_mm >= 1_200)
      : scene.room.room_type === 'kids_bedroom'
        ? [
            ...all.filter((b) => b.item.width_mm < 1_200),
            ...all.filter((b) => b.item.width_mm >= 1_200),
          ]
        : all;
  for (const strategy of STRATEGIES) {
    // Search over the bed choice: each bed is laid out in full, and the layout with the fewest
    // errors, then missing essentials (bed, wardrobe), then warnings wins; ties keep the ranking
    // order (style first, then size).
    const cost = (c: AnyCandidate) => [
      c.validation.errors,
      c.unplaced.filter((u) => u === 'bed' || u === 'wardrobe').length,
      c.validation.warnings,
    ];
    const better = (a: number[], b: number[]) => {
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
      return false;
    };
    let candidate: AnyCandidate | null = null;
    for (let i = 0; i < beds.length; i++) {
      const trial = runStrategy(scene, strategy, dna, rules, library, beds.slice(i));
      if (!candidate || better(cost(trial), cost(candidate))) candidate = trial;
      if (cost(trial).every((n) => n === 0)) break;
    }
    if (!candidate) continue;
    const key = candidate.scene.objects
      .map((o) => `${o.catalog_id}@${o.x_mm},${o.y_mm},${o.rotation_deg}`)
      .join('|');
    if (seen.has(key)) continue; // identical layouts are not distinct concepts
    seen.add(key);
    out.push(candidate);
  }
  return out;
}

function runStrategy(
  scene: DesignSceneAny,
  strategy: Strategy,
  dna: DesignDna | null,
  rules: RuleSet,
  library: readonly LibraryItem[],
  bedChoices: ReturnType<typeof ranked>,
): AnyCandidate {
  const placed: Placed[] = [];
  const picks: AdaptCandidate['picks'] = [];
  const unplaced: string[] = [];
  const add = (obj: SceneObject, item: LibraryItem, signals: ItemSignal[]) => {
    placed.push({ obj, poly: footprint(obj) });
    picks.push({ object_id: obj.id, catalog_id: item.id, signals });
  };
  const build = (item: LibraryItem, id: string) => {
    const mat = materialFor(item, dna, strategy.tone);
    const obj = { ...objectFromLibrary(item.id, id, 0, 0), material_id: mat.id };
    return { obj, mat };
  };
  const room: ItemSignal = { signal: 'room_suitability', score: 1, reason: 'Part of a bedroom' };

  // Bed: try styles best first, larger first, on the strategy's walls in order. The first pose
  // that keeps both access rules (sides and foot) wins; if none does, the best pose found is used
  // and the validator reports what it misses.
  let bed: SceneObject | null = null;
  let bedWall: WallSide = 'north';
  let fallback: {
    pose: SceneObject;
    wall: WallSide;
    item: LibraryItem;
    signals: ItemSignal[];
  } | null = null;
  const bedCtx = {
    W: scene.room.width.value_mm,
    D: scene.room.depth.value_mm,
    blockers: placed,
    solids: solidPolygons(scene),
  };
  search: for (const { item, style } of bedChoices) {
    const { obj, mat } = build(item, 'bed-1');
    for (const wall of strategy.bedWall(scene)) {
      const pose = placeOnWalls(scene, placed, obj, [wall], rules, 'centre');
      if (!pose) continue;
      const span: [number, number] = [0, pose.depth_mm / 2];
      const sides = [
        clearDepth(bedCtx, pose, 'left', rules.bed_side.value_mm, span),
        clearDepth(bedCtx, pose, 'right', rules.bed_side.value_mm, span),
      ];
      const sidesOk =
        pose.width_mm >= 1_200
          ? sides.every((c) => c >= rules.bed_side.value_mm)
          : sides.some((c) => c >= rules.bed_side.value_mm);
      const footOk =
        clearDepth(bedCtx, pose, 'front', rules.bed_foot.value_mm) >= rules.bed_foot.value_mm;
      const clean = sidesOk && footOk;
      const signals: ItemSignal[] = [
        style,
        mat.signal,
        clean
          ? {
              signal: 'geometric_fit',
              score: 1,
              reason: `Fits on the ${wall} wall with side and foot access kept`,
            }
          : {
              signal: 'geometric_fit',
              score: 0.5,
              reason: `Fits on the ${wall} wall but misses an access rule`,
            },
        room,
      ];
      if (clean) {
        bed = pose;
        bedWall = wall;
        add(pose, item, signals);
        break search;
      }
      fallback ??= { pose, wall, item, signals };
    }
  }
  if (!bed && fallback) {
    bed = fallback.pose;
    bedWall = fallback.wall;
    add(fallback.pose, fallback.item, fallback.signals);
  }
  if (!bed) unplaced.push('bed');

  // Wardrobe: hinged first; sliding when the hinged one cannot keep its front zone.
  let wardrobeDone = false;
  for (const { item, style } of ranked('wardrobe', dna, library)) {
    const { obj, mat } = build(item, 'wardrobe-1');
    const pose = placeOnWalls(
      scene,
      placed,
      obj,
      strategy.storageWall(scene, bedWall),
      rules,
      'any',
    );
    if (!pose) continue;
    const ctx = {
      W: scene.room.width.value_mm,
      D: scene.room.depth.value_mm,
      blockers: placed,
      solids: solidPolygons(scene),
    };
    const need = needFront(pose, rules);
    const clear = clearDepth(ctx, pose, 'front', need);
    if (clear < need && item.front_access === 'hinged_doors') continue;
    add(pose, item, [
      style,
      mat.signal,
      {
        signal: 'geometric_fit',
        score: clear >= need ? 1 : 0.5,
        reason: `${clear} mm clear in front (${need} mm asked)`,
      },
      room,
    ]);
    wardrobeDone = true;
    break;
  }
  if (!wardrobeDone) unplaced.push('wardrobe');

  // Side tables at the head, one per side for a double bed.
  if (bed) {
    const choice = ranked('side_table', dna, library)[0];
    if (choice) {
      const sides = bed.width_mm >= 1_200 ? [-1, 1] : [1, -1];
      let n = 0;
      for (const s of sides) {
        if (bed.width_mm < 1_200 && n === 1) break;
        const { obj, mat } = build(choice.item, `side-${n + 1}`);
        const pose = relativeTo(
          bed,
          obj,
          s * (bed.width_mm / 2 + obj.width_mm / 2 + 20),
          -bed.depth_mm / 2 + obj.depth_mm / 2,
        );
        if (fits(scene, placed, pose, false)) {
          add(pose, choice.item, [
            choice.style,
            mat.signal,
            { signal: 'geometric_fit', score: 1, reason: 'Fits beside the headboard' },
            room,
          ]);
          n++;
        }
      }
      if (n === 0) unplaced.push('side_table');
    }
  }

  // Desk and chair where they fit, nearest the window for daylight.
  const deskChoice = ranked('desk', dna, library)[0];
  if (deskChoice) {
    const { obj, mat } = build(deskChoice.item, 'desk-1');
    const win = scene.room.openings.find((o) => o.kind === 'window');
    const walls = win ? [win.wall, ...ALL_WALLS.filter((w) => w !== win.wall)] : ALL_WALLS;
    const desk = placeOnWalls(scene, placed, obj, walls, rules, 'any');
    if (desk) {
      const chairChoice = ranked('chair', dna, library)[0];
      const chair = chairChoice ? build(chairChoice.item, 'chair-1') : null;
      const chairPose = chair
        ? relativeTo(
            desk,
            chair.obj,
            0,
            desk.depth_mm / 2 + chair.obj.depth_mm / 2 - 100,
            (desk.rotation_deg + 180) % 360,
          )
        : null;
      const ctx = {
        W: scene.room.width.value_mm,
        D: scene.room.depth.value_mm,
        blockers: placed,
        solids: solidPolygons(scene),
      };
      const room900 = clearDepth(ctx, desk, 'front', 900) >= 900;
      if (room900) {
        add(desk, deskChoice.item, [
          deskChoice.style,
          mat.signal,
          { signal: 'geometric_fit', score: 1, reason: 'Fits with 900 mm to pull out a chair' },
          { signal: 'room_suitability', score: 0.5, reason: 'Optional in a bedroom' },
        ]);
        if (chair && chairChoice && chairPose && fits(scene, placed, chairPose, false)) {
          add(chairPose, chairChoice.item, [
            chairChoice.style,
            chair.mat.signal,
            { signal: 'geometric_fit', score: 1, reason: 'Tucked at the desk' },
            { signal: 'room_suitability', score: 0.5, reason: 'Goes with the desk' },
          ]);
        }
      } else unplaced.push('desk');
    } else unplaced.push('desk');
  }

  // No bench at the foot: the foot rule (BED-02) would count it as an obstruction. Benches stay in
  // the library for the person to add, and the validator then says what it costs.

  // Rug under the lower two thirds of the bed.
  if (bed) {
    const rug = ranked('rug', dna, library)[0];
    if (rug) {
      const { obj, mat } = build(rug.item, 'rug-1');
      const pose = relativeTo(bed, obj, 0, bed.depth_mm / 2 - obj.depth_mm / 2 + 600);
      if (fits(scene, placed, pose, false)) {
        add(pose, rug.item, [
          rug.style,
          mat.signal,
          { signal: 'geometric_fit', score: 1, reason: 'Sits inside the room under the bed' },
          { signal: 'room_suitability', score: 0.5, reason: 'Optional' },
        ]);
      }
    }
  }

  const next: DesignSceneAny = {
    ...scene,
    objects: placed.map((p) => p.obj),
    origin: {
      kind: dna ? 'adapted_from_idea' : 'blank',
      idea_id: dna?.idea_id ?? null,
      strategy: strategy.key,
    },
  };
  return {
    strategy: strategy.key,
    title: strategy.title,
    intent: strategy.intent,
    scene: next,
    validation: validateScene(next, { rules }),
    picks,
    unplaced,
  };
}

// ---------------------------------------------------------------------------------------------
// Living rooms (TB-7, D-TB-48; 27/17 M-6): a sofa on a clear wall, a coffee table at the LIV-01
// distance in front of it, a TV unit facing the sofa where it fits, and a bench from the bench
// engine on another wall when one fits. The same placement search and the full validator as for
// bedrooms; no language model writes coordinates.

interface LivingStrategy {
  key: string;
  title: string;
  intent: string;
  sofaWalls: (scene: DesignSceneAny) => WallSide[];
  tone: Strategy['tone'];
}

export const LIVING_STRATEGIES: LivingStrategy[] = [
  {
    key: 'sofa_long_wall',
    title: 'Gather round',
    intent:
      'The sofa takes the longest solid wall, the TV faces it, a bench adds seats where it fits.',
    sofaWalls: (scene) => solidWalls(scene),
    tone: 'as_inspired',
  },
  {
    key: 'sofa_cross_wall',
    title: 'Open floor',
    intent: 'The sofa takes the next solid wall, leaving the long wall free; lighter finishes.',
    sofaWalls: (scene) => solidWalls(scene).slice(1).concat(solidWalls(scene).slice(0, 1)),
    tone: 'lighter',
  },
];

function adaptLiving(
  scene: DesignSceneAny,
  dna: DesignDna | null,
  rules: RuleSet,
  library: readonly LibraryItem[],
): AnyCandidate[] {
  const out: AnyCandidate[] = [];
  const seen = new Set<string>();
  for (const strategy of LIVING_STRATEGIES) {
    const c = runLiving(scene, strategy, dna, rules, library);
    if (!c) continue;
    const key = c.scene.objects
      .map((o) => `${o.catalog_id}@${o.x_mm},${o.y_mm},${o.rotation_deg}`)
      .join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

function runLiving(
  scene: DesignSceneAny,
  strategy: LivingStrategy,
  dna: DesignDna | null,
  rules: RuleSet,
  library: readonly LibraryItem[],
): AnyCandidate | null {
  const placed: Placed[] = [];
  const picks: AdaptCandidate['picks'] = [];
  const unplaced: string[] = [];
  const room: ItemSignal = {
    signal: 'room_suitability',
    score: 1,
    reason: 'Part of a living room',
  };
  const add = (obj: SceneObject, item: LibraryItem, signals: ItemSignal[]) => {
    placed.push({ obj, poly: footprint(obj) });
    picks.push({ object_id: obj.id, catalog_id: item.id, signals });
  };
  const tone = strategy.tone === 'as_inspired' ? 'as_inspired' : 'lighter';
  const build = (item: LibraryItem, id: string) => {
    const mat = materialFor(item, dna, tone);
    return { obj: { ...objectFromLibrary(item.id, id, 0, 0), material_id: mat.id }, mat };
  };

  // Sofa: the first wall of the strategy where it fits, centred.
  let sofa: SceneObject | null = null;
  let sofaWall: WallSide | null = null;
  for (const { item, style } of ranked('sofa', dna, library)) {
    const { obj, mat } = build(item, 'sofa-1');
    for (const wall of strategy.sofaWalls(scene)) {
      const pose = placeOnWalls(scene, placed, obj, [wall], rules, 'centre');
      if (!pose) continue;
      sofa = pose;
      sofaWall = wall;
      add(pose, item, [
        style,
        mat.signal,
        { signal: 'geometric_fit', score: 1, reason: `Fits on the ${wall} wall` },
        room,
      ]);
      break;
    }
    if (sofa) break;
  }
  if (!sofa || !sofaWall) return null;

  // Coffee table in front of the sofa at the preferred LIV-01 distance.
  const gap = rules.sofa_table_min.preferred_mm ?? rules.sofa_table_min.value_mm;
  const table = ranked('coffee_table', dna, library)[0];
  if (table) {
    const { obj, mat } = build(table.item, 'table-1');
    const pose = relativeTo(sofa, obj, 0, sofa.depth_mm / 2 + gap + obj.depth_mm / 2, 0);
    if (fits(scene, placed, pose, false)) {
      add(pose, table.item, [
        table.style,
        mat.signal,
        { signal: 'geometric_fit', score: 1, reason: `${gap} mm from the sofa front (LIV-01)` },
        room,
      ]);
    } else unplaced.push('coffee_table');
  }

  // TV unit on the wall facing the sofa, centred, where it fits.
  const tv = ranked('tv_unit', dna, library)[0];
  if (tv) {
    const { obj, mat } = build(tv.item, 'tv-1');
    const pose = placeOnWalls(scene, placed, obj, [opposite[sofaWall]], rules, 'centre');
    if (pose) {
      add(pose, tv.item, [
        tv.style,
        mat.signal,
        { signal: 'geometric_fit', score: 1, reason: 'Faces the sofa' },
        room,
      ]);
    } else unplaced.push('tv_unit');
  }

  // A bench from the bench engine on a side wall, when an option fits cleanly.
  const sideWalls = ALL_WALLS.filter((w) => w !== sofaWall && w !== opposite[sofaWall]);
  const withPlaced: DesignSceneAny = { ...scene, objects: placed.map((p) => p.obj) };
  let benchDone = false;
  for (const wall of sideWalls) {
    const proposal = proposeBenchOptions(withPlaced, { wall, users: 2, rules });
    const best = proposal.options.find((o) => o.recommended && o.object);
    if (!best?.object) continue;
    const item = library.find((i) => i.category === 'bench') ?? null;
    const obj = { ...best.object, id: 'bench-1' };
    placed.push({ obj, poly: footprint(obj) });
    picks.push({
      object_id: obj.id,
      catalog_id: item?.id ?? obj.catalog_id,
      signals: [
        { signal: 'geometric_fit', score: 1, reason: `${best.label} fits on the ${wall} wall` },
        room,
      ],
    });
    benchDone = true;
    break;
  }
  if (!benchDone) unplaced.push('bench');

  const next: DesignSceneAny = {
    ...scene,
    objects: placed.map((p) => p.obj),
    origin: {
      kind: dna ? 'adapted_from_idea' : 'blank',
      idea_id: dna?.idea_id ?? null,
      strategy: strategy.key,
    },
  };
  return {
    strategy: strategy.key,
    title: strategy.title,
    intent: strategy.intent,
    scene: next,
    validation: validateScene(next, { rules }),
    picks,
    unplaced,
  };
}
