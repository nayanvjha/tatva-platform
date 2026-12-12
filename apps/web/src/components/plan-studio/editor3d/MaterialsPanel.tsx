'use client';

import type { PlanScene } from '@tatva/contracts';
import { finishById, type FinishInfo, type PlanCommand, type SelectionItem } from '@tatva/design';
import { type DragEvent, useId, useMemo, useState } from 'react';
import type { Units } from '../format';
import { FinishScheduleTable, FurnitureFinishTable } from '../FinishViews';
import { useCatalogueFinishes } from '../real-products';
import studio from '../studio.module.css';
import { refusalOf } from './inspector3d';
import {
  defaultTargetKey,
  finishName,
  MATERIALS_COPY as C,
  materialSubject,
  materialTargets,
  type MaterialTarget,
  pieceScheduleOf,
  roomScheduleOf,
  swatchesFor,
  swatchNote,
} from './materials';
import styles from './materials.module.css';

type Run = (c: PlanCommand | PlanCommand[]) => void;

/** The drag payload type of a swatch (a finish id). */
export const FINISH_DRAG_TYPE = 'application/x-tatva-finish';

/** A finish's own stored colour, drawn from data (never a theme colour). */
function Swatch({ hex }: { hex: string | null }) {
  return (
    <svg className={styles.chip} width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      {hex ? <rect width="20" height="20" rx="3" fill={hex} /> : null}
    </svg>
  );
}

/**
 * AHS-P05.7 (doc 23 section 5.8): the 3D editor's materials panel, inside the object inspector.
 * Pick a place ("Apply to"), then a swatch; Enter or a click applies it. A swatch can also be
 * dragged onto a place in the list. Each assignment is tried on a copy of the plan first
 * (`refusalOf`) and then sent as one `run` call, so it is one undo step and the 2D plan, the 3D
 * floor and the finish schedule (shown below, from `finishSchedule` and `furnitureFinishRows`)
 * change together. Simple: room floor and walls, and a modelled piece as a whole (or the selected
 * part). Professional adds the ceiling, each wall face and every part. Viewers and locked pieces
 * read only.
 */
export function MaterialsPanel({
  plan,
  item,
  units,
  run,
  pro,
  readOnly,
}: {
  plan: PlanScene;
  item: SelectionItem | undefined;
  units: Units;
  run: Run;
  pro: boolean;
  readOnly: boolean;
}) {
  const list = useCatalogueFinishes();
  const ids = useId();
  const targets = useMemo(() => materialTargets(plan, item, pro), [plan, item, pro]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const subject = materialSubject(plan, item);
  const active: MaterialTarget | undefined =
    targets.find((t) => t.key === chosen) ??
    targets.find((t) => t.key === defaultTargetKey(targets, item));
  const swatches = active ? swatchesFor(active.surface, list, !pro) : [];

  if (!subject) return null;

  const assign = (target: MaterialTarget, finish: FinishInfo) => {
    const cmds = target.commands(finish.id);
    const why = refusalOf(plan, cmds);
    setProblem(why);
    if (why) {
      setSaid(null);
      return;
    }
    run(cmds.length === 1 ? cmds[0]! : cmds);
    setSaid(C.applied(target.label, finish.label));
  };
  const dropOn = (target: MaterialTarget) => (e: DragEvent) => {
    e.preventDefault();
    const id = e.dataTransfer.getData(FINISH_DRAG_TYPE);
    const finish = swatchesFor(target.surface, list, !pro).find((f) => f.id === id);
    setChosen(target.key);
    if (!finish) {
      setProblem(`That finish cannot be used on ${target.label.toLowerCase()}.`);
      setSaid(null);
      return;
    }
    assign(target, finish);
  };
  const allowDrop = (e: DragEvent) => {
    if (e.dataTransfer.types.includes(FINISH_DRAG_TYPE)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  const currentWords = (t: MaterialTarget) => {
    const name = finishName(t.current, list);
    if (!name) return t.key === 'piece' ? C.mixed : C.noneChosen;
    return t.inherited ? `${name} (${C.planDefault.toLowerCase()})` : name;
  };
  const hexOf = (id: string | null) =>
    id ? (finishById(id, list)?.hex ?? finishById(id)?.hex ?? null) : null;

  return (
    <section
      className={styles.panel}
      aria-labelledby={`${ids}-title`}
      data-testid="materials-panel"
    >
      <h3 id={`${ids}-title`} className={studio.h3}>
        {C.title}
      </h3>
      {targets.length === 0 ? (
        <p className={studio.caption}>{C.noParts}</p>
      ) : (
        <>
          {readOnly ? (
            <ul className={styles.targets} aria-label={C.applyTo}>
              {targets.map((t) => (
                <li key={t.key} className={styles.target} data-testid={`material-target-${t.key}`}>
                  <span>{t.label}</span>
                  <span className={styles.current}>
                    <Swatch hex={t.current ? hexOf(t.current) : null} />
                    {currentWords(t)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <>
              <p className={studio.caption}>{C.hint}</p>
              <fieldset className={styles.group}>
                <legend className={styles.legend}>{C.applyTo}</legend>
                <div className={styles.targets}>
                  {targets.map((t) => (
                    <label
                      key={t.key}
                      className={styles.target}
                      data-testid={`material-target-${t.key}`}
                      data-active={active?.key === t.key ? 'true' : undefined}
                      onDragOver={allowDrop}
                      onDrop={dropOn(t)}
                    >
                      <input
                        type="radio"
                        name={`${ids}-target`}
                        value={t.key}
                        checked={active?.key === t.key}
                        onChange={() => {
                          setChosen(t.key);
                          setProblem(null);
                        }}
                      />
                      <span>{t.label}</span>
                      <span className={styles.current}>
                        <Swatch hex={t.current ? hexOf(t.current) : null} />
                        {currentWords(t)}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              {active ? (
                <div
                  className={styles.swatches}
                  role="group"
                  aria-label={`${C.finishes}: ${active.label}`}
                >
                  {swatches.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={styles.swatch}
                      aria-pressed={!active.inherited && active.current === f.id}
                      draggable
                      data-testid={`swatch-${f.id}`}
                      onDragStart={(e) => {
                        e.dataTransfer.setData(FINISH_DRAG_TYPE, f.id);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() => assign(active, f)}
                    >
                      <Swatch hex={f.hex} />
                      <span className={styles.swatchText}>
                        <span>{f.label}</span>
                        <span className={styles.note}>{swatchNote(f)}</span>
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
              {problem ? (
                <p className={studio.error} role="alert">
                  {problem}
                </p>
              ) : null}
              <p className={studio.caption} role="status" data-testid="materials-status">
                {said ?? ''}
              </p>
            </>
          )}
          <p className={studio.caption}>{C.sampleNote}</p>
        </>
      )}
      <div className={styles.schedule} data-testid="materials-schedule">
        <h4 className={styles.legend}>{C.schedule}</h4>
        {subject.kind === 'room' ? (
          <FinishScheduleTable
            schedule={roomScheduleOf(plan, subject.id, units, list)}
            units={units}
          />
        ) : (
          <FurnitureFinishTable rows={pieceScheduleOf(plan, subject.id, list)} />
        )}
      </div>
    </section>
  );
}
