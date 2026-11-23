import type { SpatialFinding, SpatialFindingColour } from '@tatva/contracts';
import { floorOutline, interiorPoint, type PlanAnalysis } from '@tatva/design';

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
