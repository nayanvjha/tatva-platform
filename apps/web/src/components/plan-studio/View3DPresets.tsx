'use client';

import type { PresetResult, ViewPresetId, ViewPresets } from '@tatva/design';
import { useState, useSyncExternalStore } from 'react';
import styles from './studio.module.css';

/** BF-100: the 3D view's words, by their BF-010 copy deck key (`design-sheets/copy.md`). */
export const VIEW3D_COPY = {
  'plan.see_3d': 'See my home in 3D',
  'plan.back_2d': 'Back to 2D',
  'view3d.presets_aria': 'Ways to look at your home',
  'view3d.preset.above': 'From above',
  'view3d.preset.front': 'Front',
  'view3d.preset.living': 'Living room',
  'view3d.preset.bedroom': 'Bedroom',
  'view3d.preset.walk': 'Walk through my home',
  'view3d.bedroom_aria': 'Which bedroom',
  'view3d.floor_aria': 'Which floor',
  'view3d.controls_aria': 'Move the view',
  'view3d.turn_left': 'Turn left',
  'view3d.turn_right': 'Turn right',
  'view3d.zoom_in': 'Zoom in',
  'view3d.zoom_out': 'Zoom out',
  'view3d.reset': 'Reset view',
  'view3d.no_walls': 'This floor has no walls yet.',
  'view3d.floor_now': 'Now on {floor}.',
  'view3d.loading': 'Building your home in 3D',
  'view3d.aria': '3D view of your home. {n} rooms. Use the buttons to move the view.',
  'view3d.aria_one': '3D view of your home. 1 room. Use the buttons to move the view.',
  'view3d.lost': '3D stopped working in this browser. The 2D plan still works.',
  'view3d.try_again': 'Try 3D again',
  'view3d.hint': 'This is a view of your plan, not a photo-style render.',
} as const;

/**
 * BF-101 (D-BF-1012): the floor a walk reached by the stairs, while it differs from the editor's
 * floor (`from`). Shared by the 3D view, which shows that floor, and the floor buttons below, which
 * show it as the pressed one. Cleared when the person picks a floor or a preset, or leaves 3D.
 */
export type WalkFloor = { from: string; to: string } | null;
let walkFloor: WalkFloor = null;
const walkFloorListeners = new Set<() => void>();

export function setWalkFloor(next: WalkFloor): void {
  if (walkFloor?.from === next?.from && walkFloor?.to === next?.to) return;
  walkFloor = next;
  for (const fn of walkFloorListeners) fn();
}

const subscribeWalkFloor = (fn: () => void) => {
  walkFloorListeners.add(fn);
  return () => {
    walkFloorListeners.delete(fn);
  };
};

export function useWalkFloor(): WalkFloor {
  return useSyncExternalStore(
    subscribeWalkFloor,
    () => walkFloor,
    () => null,
  );
}

const PRESET_LABEL: Record<ViewPresetId, string> = {
  above: VIEW3D_COPY['view3d.preset.above'],
  front: VIEW3D_COPY['view3d.preset.front'],
  living: VIEW3D_COPY['view3d.preset.living'],
  bedroom: VIEW3D_COPY['view3d.preset.bedroom'],
  walk: VIEW3D_COPY['view3d.preset.walk'],
};

const ORDER: readonly ViewPresetId[] = ['above', 'front', 'living', 'bedroom', 'walk'];

/** The preset the person picked, with a counter so picking the same one again moves back to it. */
export interface PresetChoice {
  id: ViewPresetId;
  /** The bedroom picked from the choice (absent: the default bedroom). */
  roomId?: string;
  key: number;
}

const reasonOf = (r: PresetResult) => ('unavailable' in r ? r.unavailable : null);

/**
 * BF-100 (section 7 item 7): the five presets as a wrapping group (never a sideways scroll), each
 * with its words. An unavailable preset stays in the Tab order with `aria-disabled`; focusing or
 * tapping it shows its reason under the group. With two or more bedrooms, "Bedroom" offers them
 * by name; with two or more floors, the floors. "Back to 2D" comes last.
 */
export function View3DPresets({
  presets,
  active,
  onPreset,
  levels = [],
  activeLevel = null,
  onLevel,
  onBack,
  backLabel = VIEW3D_COPY['plan.back_2d'],
}: {
  presets: ViewPresets;
  active: PresetChoice | null;
  onPreset: (id: ViewPresetId, roomId?: string) => void;
  /** Multi-floor plans: the floors by name (shown with two or more). */
  levels?: readonly { id: string; name: string }[];
  activeLevel?: string | null;
  onLevel?: (levelId: string) => void;
  /** "Back to 2D" (absent: not shown). */
  onBack?: () => void;
  /** BF-150: the back button's words ("Back to plan" on a phone, where 3D is full screen). */
  backLabel?: string;
}) {
  const [reason, setReason] = useState<string | null>(null);
  const reached = useWalkFloor();
  const shownLevel = reached && reached.from === activeLevel ? reached.to : activeLevel;
  const activeBedroom =
    active?.id === 'bedroom'
      ? (active.roomId ?? ('roomId' in presets.bedroom ? (presets.bedroom.roomId ?? null) : null))
      : null;
  return (
    <div className={styles.v3Presets} data-testid="view3d-presets">
      <div className={styles.v3Group} role="group" aria-label={VIEW3D_COPY['view3d.presets_aria']}>
        {ORDER.map((id) => {
          const why = reasonOf(presets[id]);
          const pressed = active?.id === id;
          return (
            <button
              key={id}
              type="button"
              className={`${styles.btn} ${pressed ? styles.active : ''}`}
              aria-pressed={pressed}
              aria-disabled={why ? 'true' : undefined}
              data-preset={id}
              onFocus={() => setReason(why)}
              onBlur={() => setReason(null)}
              onClick={() => {
                if (why) {
                  setReason(why);
                  return;
                }
                setReason(null);
                onPreset(id);
              }}
            >
              {PRESET_LABEL[id]}
            </button>
          );
        })}
        {onBack ? (
          <button type="button" className={styles.btn} onClick={onBack} data-testid="back-to-2d">
            {backLabel}
          </button>
        ) : null}
      </div>
      {reason ? (
        <p className={styles.v3Reason} role="status" data-testid="view3d-reason">
          {reason}
        </p>
      ) : null}
      {active?.id === 'bedroom' && presets.bedrooms.length > 1 ? (
        <div
          className={styles.v3Group}
          role="group"
          aria-label={VIEW3D_COPY['view3d.bedroom_aria']}
        >
          {presets.bedrooms.map((b) => (
            <button
              key={b.roomId}
              type="button"
              className={`${styles.btn} ${activeBedroom === b.roomId ? styles.active : ''}`}
              aria-pressed={activeBedroom === b.roomId}
              onClick={() => onPreset('bedroom', b.roomId)}
            >
              {b.name}
            </button>
          ))}
        </div>
      ) : null}
      {levels.length > 1 && onLevel ? (
        <div className={styles.v3Group} role="group" aria-label={VIEW3D_COPY['view3d.floor_aria']}>
          {levels.map((l) => (
            <button
              key={l.id}
              type="button"
              className={`${styles.btn} ${shownLevel === l.id ? styles.active : ''}`}
              aria-pressed={shownLevel === l.id}
              onClick={() => {
                setWalkFloor(null);
                onLevel(l.id);
              }}
            >
              {l.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
