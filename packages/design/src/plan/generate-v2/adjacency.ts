import { ADJACENCY_RULES, type AdjacencyKind, type AdjacencyRuleKey } from '../india';
import type { Programme } from './programme';

/**
 * The adjacency graph (DS-019 sub-task 4): nodes are the programme's rooms plus `entrance` and
 * `outside`; each edge comes from a row of `ADJACENCY_RULES` (Tatva assumptions, D-DS-155).
 * `must` edges are hard: a layout that misses one is never returned.
 */

export const ENTRANCE = 'entrance';
export const OUTSIDE = 'outside';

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

export function buildAdjacency(p: Programme): AdjacencyEdge[] {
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
  const entry = has('foyer')[0] ?? has('living')[0]!;
  add(
    'entrance_living',
    entry.id,
    ENTRANCE,
    entry.key === 'foyer' ? [has('living')[0]!.id] : undefined,
  );
  const kitchen = has('kitchen')[0]!;
  const dining = has('dining')[0];
  const living = has('living')[0]!;
  if (dining) add('kitchen_dining', kitchen.id, dining.id);
  if (dining) add('living_dining', living.id, dining.id);
  if (has('foyer')[0]) add('foyer_living', has('foyer')[0]!.id, living.id);
  for (const u of has('utility')) add('utility_kitchen', u.id, kitchen.id);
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
  for (const b of p.rooms.filter((r) => r.key === 'bath_common'))
    add('bath_door_kitchen', b.id, 'kitchen_or_dining', [
      kitchen.id,
      ...(dining ? [dining.id] : []),
    ]);
  return out;
}
