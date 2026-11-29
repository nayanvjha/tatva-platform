/**
 * SI-007: a circulation heatmap from the door graph. Rooms are nodes, doors are edges; the entry
 * room is where a door opens to the outside. Route density ("traffic") is the betweenness of each
 * room over the shortest paths between every pair of rooms: a room many routes pass through is a
 * pinch point. Dead ends are rooms reachable only through a single door, and unreachable rooms have
 * no path from the entrance. Pure and deterministic; graph algorithms over the existing analysis.
 */

import type { PlanScene } from '@tatva/contracts';
import { analysePlan } from '../plan/analyse';
import { levelView } from '../plan/model';

export interface RoomCirculation {
  roomId: string;
  roomName: string;
  levelId: string;
  /** Number of doors to other rooms. */
  degree: number;
  /** 0 to 100 route density (betweenness, normalised): higher is a busier pinch point. */
  traffic: number;
  /** A room reached only through a single door (a dead end to back out of). */
  deadEnd: boolean;
  /** No path from the entrance (isolated). */
  unreachable: boolean;
  /** A door opens from this room to the outside (an entry room). */
  entry: boolean;
}

export interface CirculationHeatmap {
  rooms: RoomCirculation[];
  entryRoomIds: string[];
  deadEndRoomIds: string[];
  unreachableRoomIds: string[];
}

/** Shortest-path betweenness for every node (unweighted BFS from each source, counting routes that
 * pass through each intermediate node). */
function betweenness(nodes: string[], adj: Map<string, Set<string>>): Map<string, number> {
  const score = new Map<string, number>(nodes.map((n) => [n, 0]));
  for (const s of nodes) {
    // BFS shortest-path counts and predecessors (Brandes' algorithm, unweighted).
    const dist = new Map<string, number>();
    const sigma = new Map<string, number>(nodes.map((n) => [n, 0]));
    const preds = new Map<string, string[]>(nodes.map((n) => [n, []]));
    const order: string[] = [];
    dist.set(s, 0);
    sigma.set(s, 1);
    const queue = [s];
    while (queue.length) {
      const v = queue.shift()!;
      order.push(v);
      for (const w of adj.get(v) ?? []) {
        if (!dist.has(w)) {
          dist.set(w, dist.get(v)! + 1);
          queue.push(w);
        }
        if (dist.get(w) === dist.get(v)! + 1) {
          sigma.set(w, sigma.get(w)! + sigma.get(v)!);
          preds.get(w)!.push(v);
        }
      }
    }
    const delta = new Map<string, number>(nodes.map((n) => [n, 0]));
    for (const w of order.reverse()) {
      for (const v of preds.get(w)!) {
        delta.set(v, delta.get(v)! + (sigma.get(v)! / sigma.get(w)!) * (1 + delta.get(w)!));
      }
      if (w !== s) score.set(w, score.get(w)! + delta.get(w)!);
    }
  }
  return score;
}

export function circulationHeatmap(scene: PlanScene): CirculationHeatmap {
  const rooms: RoomCirculation[] = [];
  const entryRoomIds: string[] = [];
  const deadEndRoomIds: string[] = [];
  const unreachableRoomIds: string[] = [];

  for (const level of scene.levels) {
    const view = levelView(scene, level.id);
    const an = analysePlan(view, level.id);
    const nodeIds = an.rooms.map((g) => g.room.id);
    const names = new Map(an.rooms.map((g) => [g.room.id, g.room.name]));
    const adj = new Map<string, Set<string>>(nodeIds.map((id) => [id, new Set<string>()]));
    const entries = new Set<string>();
    for (const o of an.openings) {
      if (o.opening.kind === 'window') continue;
      const [l, r] = o.sides;
      if (l && r) {
        adj.get(l)?.add(r);
        adj.get(r)?.add(l);
      } else if (l || r) {
        entries.add((l ?? r)!);
      }
    }

    // Reachability from any entry room.
    const reached = new Set<string>();
    const queue = [...entries];
    for (const e of entries) reached.add(e);
    while (queue.length) {
      const v = queue.shift()!;
      for (const w of adj.get(v) ?? [])
        if (!reached.has(w)) {
          reached.add(w);
          queue.push(w);
        }
    }

    const bet = betweenness(nodeIds, adj);
    const maxBet = Math.max(1, ...[...bet.values()]);

    for (const id of nodeIds) {
      const degree = adj.get(id)?.size ?? 0;
      const entry = entries.has(id);
      const unreachable = entries.size > 0 && !reached.has(id);
      const deadEnd = degree <= 1 && !entry;
      if (entry) entryRoomIds.push(id);
      if (deadEnd) deadEndRoomIds.push(id);
      if (unreachable) unreachableRoomIds.push(id);
      rooms.push({
        roomId: id,
        roomName: names.get(id) ?? id,
        levelId: level.id,
        degree,
        traffic: Math.round(((bet.get(id) ?? 0) / maxBet) * 100),
        deadEnd,
        unreachable,
        entry,
      });
    }
  }

  return { rooms, entryRoomIds, deadEndRoomIds, unreachableRoomIds };
}
