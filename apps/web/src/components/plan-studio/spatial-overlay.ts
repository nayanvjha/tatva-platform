import type { SpatialFinding, SpatialFindingColour } from '@tatva/contracts';
import {
  type CirculationHeatmap,
  floorOutline,
  interiorPoint,
  type PlanAnalysis,
  type RoomSunByHour,
  type RoomVentilation,
} from '@tatva/design';

/**
 * SI-004/007: what the Spatial Intelligence overlays draw on the 2D canvas. Pure builders, computed
 * from the engine's own per-room results on every render and never stored. Each overlay joins a
 * room-id-keyed engine result to the active level's room polygons (`analysis.rooms[].polygon`), so
 * findings/sun/heatmap/ventilation for other levels simply do not match and are not drawn. Colour is
 * never the only signal (D-SI-08): every room also carries a short text marker.
 */

type Pt = { x: number; y: number };

export interface SpatialOverlayRoom {
  id: string;
  poly: Pt[];
  /** Interior label point for the marker. */
  at: Pt;
  colour: SpatialFindingColour;
  /** A short non-colour signal, e.g. "!" critical, "→" improve, "◐" environmental, "✓" resolved. */
  marker: string;
  focus: boolean;
}

export interface SpatialOverlayDrawing {
  rooms: SpatialOverlayRoom[];
}

const SEVERITY_MARKER: Record<SpatialFinding['severity'], string> = {
  critical: '!',
  improvement: '→',
  environmental: '◐',
  resolved: '✓',
};

/**
 * SI-004: the findings drawn on the plan. Each room-scoped finding tints its room by severity colour
 * and places a marker at the room's interior point. Findings are already ranked worst-first, so when
 * several target one room the worst one wins.
 */
export function spatialFindingsDrawing(
  analysis: PlanAnalysis,
  findings: readonly SpatialFinding[],
  focusRoomId?: string | null,
): SpatialOverlayDrawing | null {
  const byRoom = new Map<string, SpatialFinding>();
  for (const f of findings) {
    if (f.roomId && !byRoom.has(f.roomId)) byRoom.set(f.roomId, f);
  }
  if (!byRoom.size) return null;
  const rooms: SpatialOverlayRoom[] = [];
  for (const [roomId, f] of byRoom) {
    const g = analysis.rooms.find((r) => r.room.id === roomId);
    if (!g || !g.polygon || g.polygon.length < 3) continue;
    const poly = floorOutline(g);
    if (poly.length < 3) continue;
    rooms.push({
      id: roomId,
      poly,
      at: interiorPoint(poly),
      colour: f.colour,
      marker: SEVERITY_MARKER[f.severity],
      focus: focusRoomId === roomId,
    });
  }
  return rooms.length ? { rooms } : null;
}

/**
 * SI-007: the environmental simulation overlays. One unified drawing keyed by room id with a 0 (low:
 * cool / dark / no cross-breeze) to 3 (high: busy / lit / good cross-breeze) level, so the canvas
 * ramps one colour family per kind. All estimated.
 */
export type SpatialSimKind = 'sun' | 'heatmap' | 'ventilation';
export type SpatialSimLevel = 0 | 1 | 2 | 3;

export interface SpatialSimRoom {
  id: string;
  poly: Pt[];
  at: Pt;
  level: SpatialSimLevel;
  label?: string;
}

export interface SpatialSimDrawing {
  kind: SpatialSimKind;
  rooms: SpatialSimRoom[];
}

function roomShape(analysis: PlanAnalysis, roomId: string): { poly: Pt[]; at: Pt } | null {
  const g = analysis.rooms.find((r) => r.room.id === roomId);
  if (!g || !g.polygon || g.polygon.length < 3) return null;
  const poly = floorOutline(g);
  return poly.length >= 3 ? { poly, at: interiorPoint(poly) } : null;
}

/** SI-007: which rooms catch direct sun at the chosen hour (lit → level 3, dark → level 0). */
export function sunShadingDrawing(
  analysis: PlanAnalysis,
  sun: readonly RoomSunByHour[],
  hourIndex: number,
): SpatialSimDrawing | null {
  const rooms: SpatialSimRoom[] = [];
  for (const r of sun) {
    const shape = roomShape(analysis, r.roomId);
    if (!shape) continue;
    const lit = r.hours[hourIndex]?.lit ?? false;
    rooms.push({ id: r.roomId, ...shape, level: lit ? 3 : 0, label: lit ? 'sun' : undefined });
  }
  return rooms.length ? { kind: 'sun', rooms } : null;
}

/** SI-007: route density per room (betweenness), with dead ends marked. */
export function circulationDrawing(
  analysis: PlanAnalysis,
  heatmap: CirculationHeatmap,
): SpatialSimDrawing | null {
  const rooms: SpatialSimRoom[] = [];
  for (const r of heatmap.rooms) {
    const shape = roomShape(analysis, r.roomId);
    if (!shape) continue;
    const level: SpatialSimLevel =
      r.traffic >= 75 ? 3 : r.traffic >= 50 ? 2 : r.traffic >= 25 ? 1 : 0;
    rooms.push({
      id: r.roomId,
      ...shape,
      level,
      label: r.unreachable ? 'cut off' : r.deadEnd ? 'dead end' : undefined,
    });
  }
  return rooms.length ? { kind: 'heatmap', rooms } : null;
}

const VENT_LEVEL: Record<RoomVentilation['crossVentilation'], SpatialSimLevel> = {
  none: 0,
  low: 1,
  moderate: 2,
  good: 3,
};

/** SI-007: cross-ventilation per room from the angular separation of its window facings. */
export function ventilationDrawing(
  analysis: PlanAnalysis,
  vent: readonly RoomVentilation[],
): SpatialSimDrawing | null {
  const rooms: SpatialSimRoom[] = [];
  for (const r of vent) {
    const shape = roomShape(analysis, r.roomId);
    if (!shape) continue;
    rooms.push({
      id: r.roomId,
      ...shape,
      level: VENT_LEVEL[r.crossVentilation],
      label: r.crossVentilation,
    });
  }
  return rooms.length ? { kind: 'ventilation', rooms } : null;
}
