import { ADJACENCY_RULES, type AdjacencyKind, type AdjacencyRuleKey } from '../india';
import type { Programme } from './programme';

/**
 * The adjacency graph (DS-019 sub-task 4): nodes are the programme's rooms plus `entrance` and
 * `outside`; each edge comes from a row of `ADJACENCY_RULES` (Tatva assumptions, D-DS-155).
 * `must` edges are hard: a layout that misses one is never returned.
 */

export const ENTRANCE = 'entrance';
export const OUTSIDE = 'outside';
/** BF-044: the road side, for the car porch (its outside wall on the entrance side). */
export const ENTRANCE_ROAD = 'entrance_road';

export interface AdjacencyEdge {
  rule: AdjacencyRuleKey;
  id: string;
  kind: AdjacencyKind;
  a: string;
  /** A room id, `entrance` or `outside`. For `entry`, any of `alternatives` satisfies it. */
  b: string;
  alternatives?: string[];
  weight: number;
  reason: string;
}

export interface AdjacencyOptions {
  /** DS-021: false on an upper floor, entered by its stair rather than a main door. */
  entrance?: boolean;
}

export function buildAdjacency(p: Programme, opts: AdjacencyOptions = {}): AdjacencyEdge[] {
  const out: AdjacencyEdge[] = [];
  const has = (key: string) => p.rooms.filter((r) => r.key === key);
  const add = (rule: AdjacencyRuleKey, a: string, b: string, alternatives?: string[]) => {
    const row = ADJACENCY_RULES[rule];
    out.push({
      rule,
      id: row.id,
      kind: row.kind,
      a,
      b,
      ...(alternatives ? { alternatives } : {}),
      weight: row.weight,
      reason: row.reason,
    });
  };
  for (const r of p.rooms) if (r.attachedTo) add('attached_bath', r.id, r.attachedTo);
  // DS-021: a floor may have no living room or kitchen (an upper floor of a duplex); the rules
  // that name them are then left out. A single-floor programme always has both.
  const living = has('living')[0];
  const entry = has('foyer')[0] ?? living;
  if (entry && opts.entrance !== false)
    add(
      'entrance_living',
      entry.id,
      ENTRANCE,
      entry.key === 'foyer' && living ? [living.id] : undefined,
    );
  const kitchen = has('kitchen')[0];
  const dining = has('dining')[0];
  if (dining && kitchen) add('kitchen_dining', kitchen.id, dining.id);
  if (dining && living) add('living_dining', living.id, dining.id);
  if (has('foyer')[0] && living) add('foyer_living', has('foyer')[0]!.id, living.id);
  if (kitchen) for (const u of has('utility')) add('utility_kitchen', u.id, kitchen.id);
  for (const b of p.rooms.filter((r) => r.zone === 'private' && r.habitable && r.key !== 'study'))
    add('bedroom_outside', b.id, OUTSIDE);
  const wet = p.rooms.filter((r) => r.wet);
  for (const w of wet)
    add(
      'wet_cluster',
      w.id,
      'wet',
      wet.filter((x) => x.id !== w.id).map((x) => x.id),
    );
  for (const s of has('study')) add('study_living', s.id, 'not_bedroom');
  // BF-044: the car porch on the road side (when the floor has a main door), beside a hall.
  for (const c of has('parking')) {
    if (opts.entrance !== false) add('parking_entrance', c.id, ENTRANCE_ROAD);
    const halls = [...has('foyer'), ...(living ? [living] : [])].map((r) => r.id);
    if (halls.length) add('parking_hall', c.id, 'hall', halls);
  }
  // BF-044: the elders' bedroom has its own bathroom or a common one beside it. Left out when the
  // floor has neither (the brief then cannot meet it; nothing to arrange).
  const commons = has('bath_common').map((r) => r.id);
  for (const e of p.rooms.filter((r) => r.elders))
    if (p.bathOf.has(e.id) || commons.length) add('elders_bath', e.id, 'elders_bath', commons);
  const near = [...(kitchen ? [kitchen.id] : []), ...(dining ? [dining.id] : [])];
  if (near.length)
    for (const b of p.rooms.filter((r) => r.key === 'bath_common'))
      add('bath_door_kitchen', b.id, 'kitchen_or_dining', near);
  return out;
}
