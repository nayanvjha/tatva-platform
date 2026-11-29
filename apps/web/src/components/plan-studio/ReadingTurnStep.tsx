'use client';

import {
  dominantWallAngle,
  type PlanReading,
  rotateReading,
  STRAIGHT_TOL_DEG,
  straightenReading,
} from '@tatva/design';
import { useState } from 'react';
import styles from './studio.module.css';

/**
 * G-21 (`features.plan_input`): the rotate step in the upload review for a drawing read from a DXF.
 * When the walls lean (a drawing exported or drawn at an angle), "Straighten" turns the reading so
 * the main walls run along the sheet; the quarter turns put the drawing's top where the person
 * wants it. Nothing is placed until "Use this drawing".
 */
export function leanWords(lean: number | null): string {
  if (lean === null) return 'No walls were read, so there is nothing to turn.';
  if (Math.abs(lean) < STRAIGHT_TOL_DEG) return 'The walls run straight along the sheet.';
  const deg = Math.abs(lean).toLocaleString('en-IN', { maximumFractionDigits: 1 });
  return `The main walls lean by about ${deg} degrees from the sheet. Straighten turns them square to it.`;
}

export function ReadingTurnStep({
  reading,
  name,
  onUse,
  onCancel,
}: {
  reading: PlanReading;
  name: string;
  onUse: (r: PlanReading) => void;
  onCancel: () => void;
}) {
  const [r, setR] = useState(reading);
  const lean = dominantWallAngle(r.walls);
  const straight = lean === null || Math.abs(lean) < STRAIGHT_TOL_DEG;
  return (
    <div
      className={styles.field}
      role="group"
      aria-label="Turn the drawing"
      data-testid="reading-turn"
    >
      <p className={styles.muted}>{`Read ${r.walls.length} walls from ${name}.`}</p>
      <p className={styles.caption} role="status">
        {leanWords(lean)}
      </p>
      <div className={styles.row}>
        {!straight ? (
          <button
            type="button"
            className={styles.btn}
            onClick={() => setR(straightenReading(r).reading)}
          >
            Straighten
          </button>
        ) : null}
        <button type="button" className={styles.btn} onClick={() => setR(rotateReading(r, -90))}>
          Turn left 90 degrees
        </button>
        <button type="button" className={styles.btn} onClick={() => setR(rotateReading(r, 90))}>
          Turn right 90 degrees
        </button>
        {r !== reading ? (
          <button type="button" className={styles.btnGhost} onClick={() => setR(reading)}>
            Back to as read
          </button>
        ) : null}
      </div>
      <div className={styles.row}>
        <button type="button" className={styles.btnPrimary} onClick={() => onUse(r)}>
          Use this drawing
        </button>
        <button type="button" className={styles.btnGhost} onClick={onCancel}>
          Choose another file
        </button>
      </div>
    </div>
  );
}
