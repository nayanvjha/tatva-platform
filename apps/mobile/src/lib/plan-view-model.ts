import type {
  HomeProjectSummary,
  PlanRoomLink,
  PlanScene,
  PlanSource,
  PlanSummary,
} from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import {
  analysePlan,
  areaText,
  LOCK_ZONE_WORDS,
  type PlanAnalysis,
  roomSize,
  roomZone,
  type SimpleUnits,
  simpleUnits,
} from '@tatva/design';
import { PLAN_APP, PROVENANCE_ORDER, PROVENANCE_WORDS } from '@/components/plans/copy';

/**
 * BF-151 / DS-041 (D-BF-1510, D-BF-1514, REVIEW): what the phone's plan screens show, as pure
 * data. Sizes follow SD-29 (DECIDED A, delegated 16 Nov 2026): the person's units, feet and inches
 * by default, metres only for a metric plan (`simpleUnits`). Nothing here reads or writes storage.
 */

/** SD-29 A: feet and inches unless the plan is metric. */
export const planUnits = (plan: PlanScene): SimpleUnits => simpleUnits(plan.display_units);

/** The weakest source of the walls around a room (DS-041 item 7), or null for an open room. */
export function roomProvenance(
  plan: PlanScene,
  roomId: string,
  analysis?: PlanAnalysis,
): PlanSource | null {
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!room) return null;
  const an = analysis ?? analysePlan(plan, room.level_id);
  const g = an.rooms.find((r) => r.room.id === roomId);
  if (!g || g.face === null) return null;
  const wallIds = new Set(an.edges.filter((e) => e.faces.includes(g.face!)).map((e) => e.wall_id));
  const sources = plan.walls.filter((w) => wallIds.has(w.id)).map((w) => w.length.source);
  if (!sources.length) return null;
  return PROVENANCE_ORDER.find((s) => sources.includes(s)) ?? null;
}

export interface RoomRow {
  id: string;
  level_id: string;
  name: string;
  /** "Kitchen", "Pooja room". */
  kind: string;
  /** "13 ft x 11 ft" or null when the room is not closed. */
  size: string | null;
  /** "140 sq ft" or null. */
  area: string | null;
  /** "You said", "Tatva's guess, please check", ... or null. */
  provenance: string | null;
  estimated: boolean;
  /** "south-west", or null when the plan has no facing. */
  zone: string | null;
  /** The room designer project linked to this room (DS-037), if any. */
  design_project_id: string | null;
  /** VoiceOver and TalkBack: "Bedroom 2, 10 ft by 12 ft, south-west" (`06` section 8). */
  a11y: string;
}

export function roomRows(
  plan: PlanScene,
  units: SimpleUnits,
  links: readonly PlanRoomLink[] = [],
): RoomRow[] {
  const byLevel = new Map<string, PlanAnalysis>();
  const an = (levelId: string) => {
    let a = byLevel.get(levelId);
    if (!a) {
      a = analysePlan(plan, levelId);
      byLevel.set(levelId, a);
    }
    return a;
  };
  return plan.rooms.map((room) => {
    const a = an(room.level_id);
    const g = a.rooms.find((r) => r.room.id === room.id);
    let size: string | null = null;
    let area: string | null = null;
    if (g?.polygon) {
      const xs = g.polygon.map((p) => p.x);
      const ys = g.polygon.map((p) => p.y);
      size = roomSize(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), units);
      area = areaText(g.net_area_mm2, units);
    }
    const source = roomProvenance(plan, room.id, a);
    const z = roomZone(plan, room.id, a);
    const zone = z === 'unknown' ? null : LOCK_ZONE_WORDS[z];
    const link = links.find((l) => l.plan_room_id === room.id);
    const a11y = [room.name, size ? size.replace(' x ', ' by ') : PLAN_APP.roomOpen, zone]
      .filter(Boolean)
      .join(', ');
    return {
      id: room.id,
      level_id: room.level_id,
      name: room.name,
      kind: ROOM_LABEL[room.type] ?? ROOM_LABEL.other,
      size,
      area,
      provenance: source ? PROVENANCE_WORDS[source] : null,
      estimated: source === 'ai_estimate',
      zone,
      design_project_id: link?.design_project_id ?? null,
      a11y,
    };
  });
}

export interface ProjectGroup {
  id: string | null;
  name: string;
  plans: PlanSummary[];
}

/** Plans grouped under their home projects, newest first; plans with no project come last. */
export function groupPlans(
  projects: readonly HomeProjectSummary[],
  plans: readonly PlanSummary[],
): ProjectGroup[] {
  const newest = (a: { updated_at: string }, b: { updated_at: string }) =>
    b.updated_at.localeCompare(a.updated_at);
  const sorted = [...plans].sort(newest);
  const groups: ProjectGroup[] = [...projects]
    .filter((p) => !p.archived)
    .sort(newest)
    .map((p) => ({ id: p.id, name: p.name, plans: sorted.filter((x) => x.project_id === p.id) }))
    .filter((g) => g.plans.length > 0);
  const known = new Set(groups.map((g) => g.id));
  const rest = sorted.filter((x) => !x.project_id || !known.has(x.project_id));
  if (rest.length) groups.push({ id: null, name: PLAN_APP.otherPlans, plans: rest });
  return groups;
}
