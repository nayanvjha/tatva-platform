'use client';

import type { PlanCamera } from '@tatva/contracts';
import type { PresetCamera } from '@tatva/design';
import { useState } from 'react';
import styles from '../studio.module.css';

/**
 * G-22: the 3D tools beside the view: ceilings on or off, the sun at an hour of today, and saved views
 * ("Save this view", go to one, remove one). Each part shows only when its switch is on. The view's
 * own camera is read and set through the callbacks; nothing here touches three.js.
 */
export const PRECISION_3D =
  'A model of your plan for ideas, not a photo or a construction drawing.';

const K = 1000;

export function toPlanCamera(name: string, levelId: string | null, c: PresetCamera): PlanCamera {
  const mm = (v: { x: number; y: number; z: number }) => ({
    x_mm: Math.round(v.x * K),
    y_mm: Math.round(v.z * K),
    z_mm: Math.round(v.y * K),
  });
  return {
    name,
    level_id: levelId,
    kind: c.kind,
    target: mm(c.target),
    yaw_deg: Math.round(((c.yaw * 180) / Math.PI) * 10) / 10,
    pitch_deg: Math.max(-90, Math.min(90, Math.round(((c.pitch * 180) / Math.PI) * 10) / 10)),
    distance_mm: c.distance === undefined ? null : Math.round(c.distance * K),
    eye: c.eye ? mm(c.eye) : null,
  };
}

export function fromPlanCamera(p: PlanCamera): PresetCamera {
  const v = (q: { x_mm: number; y_mm: number; z_mm: number }) => ({
    x: q.x_mm / K,
    y: q.z_mm / K,
    z: q.y_mm / K,
  });
  return {
    kind: p.kind,
    target: v(p.target),
    yaw: (p.yaw_deg * Math.PI) / 180,
    pitch: (p.pitch_deg * Math.PI) / 180,
    ...(p.distance_mm !== null ? { distance: p.distance_mm / K } : {}),
    ...(p.eye ? { eye: v(p.eye) } : {}),
  };
}

export function View3DTools({
  ceilings,
  cameras,
  walk,
  saved = [],
  onCeilings,
  onSun,
  onSave,
  onGo,
  onDelete,
}: {
  ceilings: boolean;
  cameras: boolean;
  walk: boolean;
  saved?: readonly PlanCamera[];
  onCeilings: (on: boolean) => void;
  onSun: (hour: number | null) => string | null;
  onSave: (name: string) => void;
  onGo: (c: PlanCamera) => void;
  onDelete: (name: string) => void;
}) {
  const [ceilOn, setCeilOn] = useState(walk);
  const [hour, setHour] = useState<number | null>(null);
  const [sunNote, setSunNote] = useState<string | null>(null);
  const [name, setName] = useState('');
  if (!ceilings && !cameras) return null;
  return (
    <div className={styles.v3Group} role="group" aria-label="3D tools" data-testid="view3d-tools">
      {ceilings ? (
        <>
          <label className={styles.row}>
            <input
              type="checkbox"
              checked={ceilOn}
              onChange={(e) => {
                setCeilOn(e.target.checked);
                onCeilings(e.target.checked);
              }}
            />
            <span>Ceilings</span>
          </label>
          <label className={styles.field}>
            <span>
              {hour === null
                ? 'Sun: as the light mood'
                : `Sun at ${String(Math.floor(hour)).padStart(2, '0')}:${hour % 1 ? '30' : '00'}`}
            </span>
            <input
              type="range"
              aria-label="Time of day"
              min={5}
              max={19.5}
              step={0.5}
              value={hour ?? 12}
              onChange={(e) => {
                const h = Number(e.target.value);
                setHour(h);
                setSunNote(onSun(h));
              }}
            />
          </label>
          {hour !== null ? (
            <button
              type="button"
              className={styles.btn}
              onClick={() => {
                setHour(null);
                setSunNote(onSun(null));
              }}
            >
              Light mood sun
            </button>
          ) : null}
          {sunNote ? (
            <p className={styles.caption} role="status">
              {sunNote}
            </p>
          ) : null}
        </>
      ) : null}
      {cameras ? (
        <div>
          <form
            className={styles.row}
            onSubmit={(e) => {
              e.preventDefault();
              const n = name.trim().slice(0, 40) || `View ${saved.length + 1}`;
              onSave(n);
              setName('');
            }}
          >
            <input
              aria-label="View name"
              placeholder="Name this view"
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
            />
            <button type="submit" className={styles.btn}>
              Save this view
            </button>
          </form>
          {saved.length ? (
            <ul className={styles.list} aria-label="Saved views">
              {saved.map((c) => (
                <li key={c.name} className={styles.row}>
                  <button type="button" className={styles.btn} onClick={() => onGo(c)}>
                    {c.name}
                  </button>
                  <button
                    type="button"
                    className={styles.btn}
                    aria-label={`Remove ${c.name}`}
                    onClick={() => onDelete(c.name)}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      <p className={styles.caption}>{PRECISION_3D}</p>
    </div>
  );
}
