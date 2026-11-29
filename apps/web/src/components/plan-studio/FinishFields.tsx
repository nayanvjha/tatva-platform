'use client';

import type { PlanRoom, PlanScene } from '@tatva/contracts';
import { simpleFinishes, surfaceAreas, type FinishInfo, type PlanCommand } from '@tatva/design';
import { useMemo, useState } from 'react';
import styles from './studio.module.css';

/**
 * Scenario 2 W2.08: a finish for one wall face (a feature wall) and a dado band per room. Each
 * change is one command, one undo step; the plan engine refuses a finish not made for walls and a
 * dado that is not above 0 and below the room's clear height.
 */

/** The wall's faces in each room it bounds, each with its own finish or the room's. */
export function WallFaceFinishFields({
  plan,
  wallId,
  finishes,
  run,
}: {
  plan: PlanScene;
  wallId: string;
  finishes: readonly FinishInfo[];
  run: (c: PlanCommand) => void;
}) {
  const faces = useMemo(
    () =>
      surfaceAreas(plan).flatMap((rs) =>
        rs.surfaces
          .filter((s) => s.wall_id === wallId && s.band !== 'dado' && s.face_ref)
          .map((s) => ({ room: rs.room, face: s.face_ref! })),
      ),
    [plan, wallId],
  );
  if (faces.length === 0) return null;
  const choices = simpleFinishes('wall', finishes);
  return (
    <fieldset className={styles.field}>
      <legend>Wall finish on each side</legend>
      {faces.map(({ room, face }) => (
        <label key={`${room.id}:${face}`} className={styles.field}>
          <span>{`Facing ${room.name}`}</span>
          <select
            className={styles.select}
            value={room.face_finishes?.[face] ?? ''}
            onChange={(e) =>
              run({
                type: 'update_room',
                id: room.id,
                face_finishes: { [face]: e.target.value || null },
              })
            }
          >
            <option value="">The room&apos;s wall finish</option>
            {choices.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
      ))}
    </fieldset>
  );
}

/** A dado band round the room: its height in millimetres and its finish. */
export function RoomDadoField({
  room,
  finishes,
  run,
}: {
  room: PlanRoom;
  finishes: readonly FinishInfo[];
  run: (c: PlanCommand) => void;
}) {
  const choices = simpleFinishes('wall', finishes);
  const [height, setHeight] = useState(String(room.dado?.height_mm ?? 1_200));
  const finish = room.dado?.finish ?? '';
  const commit = (nextFinish: string, nextHeight: string) => {
    if (!nextFinish) {
      if (room.dado) run({ type: 'update_room', id: room.id, dado: null });
      return;
    }
    const mm = Number(nextHeight);
    if (!Number.isFinite(mm)) return;
    run({
      type: 'update_room',
      id: room.id,
      dado: { height_mm: Math.round(mm), finish: nextFinish },
    });
  };
  return (
    <fieldset className={styles.field}>
      <legend>Dado</legend>
      <label className={styles.field}>
        <span>Dado finish</span>
        <select
          className={styles.select}
          value={finish}
          onChange={(e) => commit(e.target.value, height)}
        >
          <option value="">No dado</option>
          {choices.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      <label className={styles.field}>
        <span>Dado height (mm)</span>
        <input
          className={styles.input}
          inputMode="numeric"
          value={height}
          onChange={(e) => setHeight(e.target.value)}
          onBlur={() => finish && commit(finish, height)}
        />
      </label>
    </fieldset>
  );
}
