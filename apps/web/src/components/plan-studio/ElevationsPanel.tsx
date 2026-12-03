'use client';

import type { PlanScene } from '@tatva/contracts';
import { elevationOf, elevationSvg, elevationWallIds } from '@tatva/design';
import { useMemo, useState } from 'react';
import type { PlanCommand } from '@tatva/design';
import { PanelTool } from './PanelTool';
import styles from './studio.module.css';

/**
 * Scenario 2 W2.05: wall elevations from the plan open in the editor. Pick a room, then a wall; the
 * drawing is computed from the current scene on every render, so it follows each edit at once, saved
 * or not. Nothing is stored. The same projector serves saved versions through the API.
 */
export function ElevationsPanel({
  plan,
  panels = null,
}: {
  plan: PlanScene;
  /** Scenario 2 W3.05 (PLAN_PANELS): the panel tool under the drawing. */
  panels?: { run: (c: PlanCommand | PlanCommand[]) => void; readOnly: boolean } | null;
}) {
  const rooms = plan.rooms;
  const [roomId, setRoomId] = useState<string>(rooms[0]?.id ?? '');
  const room = rooms.find((r) => r.id === roomId) ?? rooms[0];
  const walls = useMemo(() => (room ? elevationWallIds(plan, room.id) : []), [plan, room]);
  const [wallId, setWallId] = useState<string>('');
  const wall = walls.includes(wallId) ? wallId : walls[0];
  const drawing = useMemo(
    () => (room && wall ? elevationOf(plan, room.id, wall) : null),
    [plan, room, wall],
  );
  if (!room) return <p className={styles.muted}>Draw a room to see its wall elevations.</p>;
  return (
    <div className={styles.panel} data-testid="elevations">
      <p>
        <label htmlFor="elev-room">Room</label>{' '}
        <select id="elev-room" value={room.id} onChange={(e) => setRoomId(e.target.value)}>
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </p>
      {walls.length === 0 ? (
        <p className={styles.muted}>This room is not closed by walls yet.</p>
      ) : (
        <div role="group" aria-label="Walls of this room">
          {walls.map((w, i) => (
            <button
              key={w}
              type="button"
              aria-pressed={w === wall}
              onClick={() => setWallId(w)}
              data-testid="elev-wall"
            >
              Wall {i + 1}
            </button>
          ))}
        </div>
      )}
      {drawing ? (
        <figure>
          {/* A data URL drawn here from the scene; next/image cannot load it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(elevationSvg(drawing))}`}
            alt={`Elevation of ${drawing.room_name}, wall ${walls.indexOf(drawing.wall_id) + 1}, seen from the room: ${drawing.width_mm} mm wide, ${drawing.height_mm} mm high, ${drawing.openings.length} openings`}
            style={{ width: '100%', height: 'auto' }}
            data-testid="elev-drawing"
          />
          <figcaption className={styles.muted}>
            Seen from inside the room. Wall finish: {drawing.finish}.
            {drawing.notes.length ? ` ${drawing.notes.join('. ')}.` : ''}
          </figcaption>
        </figure>
      ) : null}
      {panels && room && wall ? (
        <PanelTool
          plan={plan}
          roomId={room.id}
          wallId={wall}
          run={panels.run}
          readOnly={panels.readOnly}
        />
      ) : null}
    </div>
  );
}
