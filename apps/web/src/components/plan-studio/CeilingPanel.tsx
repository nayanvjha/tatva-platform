'use client';

import { CEILING_FEATURES_MAX, type PlanCeilingFeature, type PlanScene } from '@tatva/contracts';
import { ceilingFeatureProblem, parseLength, rcpOf, rcpSvg, type PlanCommand } from '@tatva/design';
import { useId, useMemo, useState } from 'react';
import styles from './studio.module.css';

/**
 * Scenario 2 W2.07: the reflected ceiling plan of the active level, computed from the open scene on
 * every render, and the coves and drops of a chosen room. An editor adds one with an offset from the
 * walls and a depth below the ceiling (typed like the ceiling height: 300, 0.3 m or 1 ft); the same
 * rules as the plan command are checked first, so a refusal is shown beside the inputs and the plan
 * is unchanged. Each add or remove is one plan command, one undo step. A viewer sees the drawing and
 * the list only. Lighting points are not modelled.
 */
export function parseFeatureLength(text: string, what: string): number | string {
  const v = parseLength(text.trim());
  if (v === null || !Number.isFinite(v) || v <= 0)
    return `Type the ${what} such as 300, 0.3 m or 1 ft.`;
  return Math.round(v);
}

const mm = (v: number) => `${v.toLocaleString('en-IN')} mm`;

export function CeilingPanel({
  plan,
  run,
  readOnly = false,
  activeLevel,
}: {
  plan: PlanScene;
  run: (c: PlanCommand | PlanCommand[]) => void;
  readOnly?: boolean;
  activeLevel?: string;
}) {
  const levelId = activeLevel ?? plan.levels[0]?.id ?? '';
  const drawing = useMemo(() => rcpOf(plan, levelId), [plan, levelId]);
  const rooms = plan.rooms.filter((r) => r.level_id === levelId);
  const [chosen, setChosen] = useState('');
  const room = rooms.find((r) => r.id === chosen) ?? rooms[0];
  const [kind, setKind] = useState<PlanCeilingFeature['kind']>('cove');
  const [offset, setOffset] = useState('300');
  const [depth, setDepth] = useState('150');
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const errId = `${id}-error`;

  const add = () => {
    if (!room) return;
    const o = parseFeatureLength(offset, 'offset');
    const d = parseFeatureLength(depth, 'depth');
    if (typeof o === 'string') return setError(o);
    if (typeof d === 'string') return setError(d);
    const problem = ceilingFeatureProblem(plan, room, {
      kind,
      offset_mm: o,
      depth_mm: d,
      finish: null,
    });
    if (problem) return setError(problem);
    setError(null);
    run({ type: 'add_ceiling_feature', room_id: room.id, kind, offset_mm: o, depth_mm: d });
  };

  const features = room?.ceiling_features ?? [];
  const full = features.length >= CEILING_FEATURES_MAX;
  return (
    <div className={styles.panel} data-testid="ceiling">
      {rooms.length === 0 ? <p className={styles.muted}>No rooms on this floor yet.</p> : null}
      {room ? (
        <>
          <label>
            Room{' '}
            <select
              value={room.id}
              onChange={(e) => {
                setChosen(e.target.value);
                setError(null);
              }}
              data-testid="ceil-room"
            >
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          {features.length === 0 ? (
            <p className={styles.muted}>A flat ceiling: no cove or drop.</p>
          ) : (
            <ul aria-label={`Coves and drops in ${room.name}`}>
              {features.map((f) => (
                <li key={f.id}>
                  {f.kind === 'cove' ? 'Cove' : 'Drop'}: {mm(f.offset_mm)} in from the walls,{' '}
                  {mm(f.depth_mm)} deep
                  {!readOnly ? (
                    <>
                      {' '}
                      <button
                        type="button"
                        onClick={() =>
                          run({ type: 'remove_ceiling_feature', room_id: room.id, id: f.id })
                        }
                        aria-label={`Remove the ${f.kind} ${f.id} from ${room.name}`}
                      >
                        Remove
                      </button>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {!readOnly && !full ? (
            <div role="group" aria-label={`Add a cove or drop to ${room.name}`}>
              <label>
                Kind{' '}
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as PlanCeilingFeature['kind'])}
                  data-testid="ceil-kind"
                >
                  <option value="cove">Cove (lowered band with a light trough)</option>
                  <option value="drop">Drop (lowered panel)</option>
                </select>
              </label>{' '}
              <label>
                Offset from the walls{' '}
                <input
                  value={offset}
                  onChange={(e) => setOffset(e.target.value)}
                  inputMode="decimal"
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? errId : undefined}
                  data-testid="ceil-offset"
                />
              </label>{' '}
              <label>
                Depth below the ceiling{' '}
                <input
                  value={depth}
                  onChange={(e) => setDepth(e.target.value)}
                  inputMode="decimal"
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? errId : undefined}
                  data-testid="ceil-depth"
                />
              </label>{' '}
              <button type="button" onClick={add} data-testid="ceil-add">
                Add
              </button>
              {error ? (
                <p id={errId} role="alert" data-testid="ceil-error">
                  {error}
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
      {drawing ? (
        <figure>
          {/* A data URL drawn here from the scene; next/image cannot load it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(rcpSvg(drawing))}`}
            alt={`Reflected ceiling plan of ${drawing.level_name}`}
            style={{ width: '100%', height: 'auto' }}
            data-testid="ceil-drawing"
          />
          <figcaption>
            <ul aria-label="Ceiling heights">
              {drawing.rooms
                .filter((r) => r.closed)
                .map((r) => (
                  <li key={r.id}>
                    {r.name}: ceiling {mm(r.height_mm)}
                    {r.features.map((f) =>
                      f.cove_length_mm !== null
                        ? `, cove ${mm(f.cove_length_mm)} long`
                        : `, drop ${(f.area_mm2 / 1e6).toFixed(2)} m²`,
                    )}
                  </li>
                ))}
            </ul>
            {drawing.notes.length ? (
              <p className={styles.muted}>{drawing.notes.join(' ')}</p>
            ) : null}
            <p className={styles.muted}>Lighting points are not modelled.</p>
          </figcaption>
        </figure>
      ) : null}
    </div>
  );
}
