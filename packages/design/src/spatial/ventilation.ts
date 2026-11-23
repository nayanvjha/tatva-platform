/**
 * SI-007 (D-SI-14): a geometric cross-ventilation estimate, no CFD. Air crosses a room best when it
 * has openings on opposite walls; adjacent walls are weaker; one wall or a shaft only is poor. The
 * estimate reads the angular separation between a room's exterior window facings, which is
 * independent of true north, so it needs no city or orientation. Labelled estimated, never measured.
 * Pure and deterministic.
 */

import type { PlanScene } from '@tatva/contracts';
import { roomExteriorFacings } from '../solar/exposure';

export type CrossVentilation = 'none' | 'low' | 'moderate' | 'good';

export interface RoomVentilation {
  roomId: string;
  roomName: string;
  levelId: string;
  /** Number of exterior walls with a window. */
  windowWalls: number;
  /** Greatest angular separation (degrees) between two window facings, 0 when fewer than two. */
  maxSeparationDeg: number;
  crossVentilation: CrossVentilation;
  /** 0 to 100 (estimated). */
  score: number;
  method: 'estimated';
}

const SEPARATION = {
  /** At or above this, windows are effectively on opposite walls (good cross-breeze). */
  opposite: 150,
  /** At or above this, windows are on adjacent walls (moderate). */
  adjacent: 45,
};

const angleBetween = (a: number, b: number): number => {
  const d = Math.abs((((a % 360) + 360) % 360) - (((b % 360) + 360) % 360)) % 360;
  return d > 180 ? 360 - d : d;
};

function classify(windowWalls: number, maxSep: number): { cat: CrossVentilation; score: number } {
  if (windowWalls === 0) return { cat: 'none', score: 0 };
  if (windowWalls === 1 || maxSep < SEPARATION.adjacent) return { cat: 'low', score: 30 };
  if (maxSep < SEPARATION.opposite) return { cat: 'moderate', score: 65 };
  return { cat: 'good', score: 100 };
}

/** The per-room cross-ventilation estimate for a scene. */
export function ventilationEstimate(scene: PlanScene): RoomVentilation[] {
  const out: RoomVentilation[] = [];
  for (const level of scene.levels) {
    // Relative facing separations do not depend on north, so a bearing of 0 is fine.
    const facingsByRoom = roomExteriorFacings(scene, level.id, 0);
    for (const [roomId, { name, facings }] of facingsByRoom) {
      const windows = facings.filter((f) => f.hasWindow);
      let maxSep = 0;
      for (let i = 0; i < windows.length; i++)
        for (let j = i + 1; j < windows.length; j++)
          maxSep = Math.max(maxSep, angleBetween(windows[i]!.azimuthDeg, windows[j]!.azimuthDeg));
      const { cat, score } = classify(windows.length, maxSep);
      out.push({
        roomId,
        roomName: name,
        levelId: level.id,
        windowWalls: windows.length,
        maxSeparationDeg: Math.round(maxSep),
        crossVentilation: cat,
        score,
        method: 'estimated',
      });
    }
  }
  return out;
}

/** A plan-level ventilation score (0 to 100): the mean of the rooms that have any exterior wall. */
export function planVentilationScore(scene: PlanScene): number | null {
  const rooms = ventilationEstimate(scene);
  if (!rooms.length) return null;
  return Math.round(rooms.reduce((s, r) => s + r.score, 0) / rooms.length);
}
