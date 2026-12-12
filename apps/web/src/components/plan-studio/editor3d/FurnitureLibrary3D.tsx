'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  dropPlacement,
  familyAddCommands,
  familyLibrary,
  genericFurniture,
  type PlanAnalysis,
  type PlanCommand,
} from '@tatva/design';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { FurniturePicker, type LibraryDragData } from '../FurniturePicker';
import type { Units } from '../format';
import studio from '../studio.module.css';
import styles from './editor3d.module.css';

/** AHS-P05.10: the drag data type of a library item (only the 3D view accepts it). */
export const LIBRARY_DRAG_TYPE = 'application/x-tatva-library';

export const LIBRARY3D_COPY = {
  title: 'Furniture library',
  open: '+ Add',
  openLong: 'Add furniture',
  room: 'Room',
  noRooms: 'Draw a room first, then add furniture to it.',
  dropOutside: 'Drop the piece inside a room.',
  unknown: 'Tatva does not know that piece.',
  close: 'Close',
} as const;

/**
 * AHS-P05.10 (doc 23 section 5.9): the 3D editor's furniture library. It is Plan Studio's own
 * `FurniturePicker` (generic pieces, verified products, your own item) with the library options:
 * a room choice, type and "Fits this space" filters, the parametric families for Professional, and
 * drag onto the 3D view. Every add goes through `run`, so it is one undo step shared with 2D.
 */
export function FurnitureLibrary3D({
  plan,
  levelId,
  roomId: initialRoom,
  units,
  run,
  pro,
  onClose,
}: {
  plan: PlanScene;
  levelId: string;
  /** The room to start in (the selection's room); otherwise the floor's first room. */
  roomId: string | null;
  units: Units;
  run: (c: PlanCommand | PlanCommand[]) => void;
  /** Professional at a medium or wide window: the families too. */
  pro: boolean;
  onClose: () => void;
}) {
  const rooms = plan.rooms.filter((r) => r.level_id === levelId);
  const [chosen, setChosen] = useState<string | null>(initialRoom);
  const roomId = rooms.some((r) => r.id === chosen) ? chosen! : (rooms[0]?.id ?? null);
  const selectId = useId();
  // One analysis of the floor for every "fits this space" answer on the page.
  const analysis = useMemo(() => analysePlan(plan, levelId), [plan, levelId]);
  const ref = useRef<HTMLDivElement>(null);

  // The library takes focus when it opens (its room choice), so the keyboard path starts there.
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('select, button')?.focus();
  }, []);

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    onClose();
  };

  return (
    <div
      ref={ref}
      className={styles.library}
      role="region"
      aria-label={LIBRARY3D_COPY.title}
      data-testid="furniture-library"
      onKeyDown={onKey}
    >
      {rooms.length ? (
        <>
          <label className={studio.furnFilter} htmlFor={selectId}>
            <span>{LIBRARY3D_COPY.room}</span>
            <select
              id={selectId}
              className={studio.select}
              value={roomId ?? ''}
              data-testid="library-room"
              onChange={(e) => setChosen(e.target.value)}
            >
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <FurniturePicker
            key={roomId}
            plan={plan}
            roomId={roomId!}
            units={units}
            run={run}
            onClose={onClose}
            placement="sheet"
            library={{
              families: pro,
              analysis,
              dragType: LIBRARY_DRAG_TYPE,
            }}
          />
        </>
      ) : (
        <>
          <p className={styles.empty}>{LIBRARY3D_COPY.noRooms}</p>
          <button type="button" className={studio.btn} onClick={onClose}>
            {LIBRARY3D_COPY.close}
          </button>
        </>
      )}
    </div>
  );
}

/**
 * AHS-P05.10: the commands for a library item dropped on the 3D view at `point` (plan mm): the
 * engine's free spot nearest the point in the room under it (`dropPlacement`), then the same
 * commands a click sends. A drop off every room, or with no free floor, is refused with words.
 */
export function libraryDropCommands(
  plan: PlanScene,
  raw: string,
  levelId: string,
  point: { x_mm: number; y_mm: number },
  analysis?: PlanAnalysis,
): { ok: true; commands: PlanCommand[] } | { ok: false; message: string } {
  let data: LibraryDragData | null = null;
  try {
    data = JSON.parse(raw) as LibraryDragData;
  } catch {
    data = null;
  }
  const family =
    data?.kind === 'family' ? familyLibrary().find((f) => f.family === data.key) : undefined;
  const generic = data?.kind === 'generic' ? genericFurniture(data.key) : undefined;
  const size = family ?? generic;
  if (!size) return { ok: false, message: LIBRARY3D_COPY.unknown };
  const drop = dropPlacement(plan, size, levelId, { x: point.x_mm, y: point.y_mm }, analysis);
  if (!drop) return { ok: false, message: LIBRARY3D_COPY.dropOutside };
  const at = drop.at;
  if (!at.ok) return { ok: false, message: at.message };
  const spot = { x_mm: at.x_mm, y_mm: at.y_mm, rotation_deg: at.rotation_deg };
  if (family)
    return { ok: true, commands: familyAddCommands(plan, family, drop.room_id, spot).commands };
  return {
    ok: true,
    commands: [{ type: 'add_furniture', key: generic!.key, room_id: drop.room_id, at: spot }],
  };
}
