'use client';

import type { PlanScene } from '@tatva/contracts';
import { sectionLines, sectionOf, sectionSvg, type PlanCommand } from '@tatva/design';
import { useState } from 'react';
import styles from './studio.module.css';

/**
 * Scenario 2 W2.06: section lines saved in the plan and their cuts, computed from the open scene on
 * every render. An editor adds a line across or down the floor (through the middle of its walls),
 * or removes one; each is a plan command, one undo step. A viewer sees the sections only.
 */
export function SectionsPanel({
  plan,
  run,
  readOnly = false,
}: {
  plan: PlanScene;
  run: (c: PlanCommand | PlanCommand[]) => void;
  readOnly?: boolean;
}) {
  const lines = sectionLines(plan);
  const [chosen, setChosen] = useState<string>('');
  const line = lines.find((l) => l.id === chosen) ?? lines[0];
  const result = line ? sectionOf(plan, line.id) : null;
  const level = plan.levels[0];
  const box = (() => {
    const ns = plan.nodes.filter((n) => !level || n.level_id === level.id);
    if (ns.length === 0) return null;
    const xs = ns.map((n) => n.x_mm);
    const ys = ns.map((n) => n.y_mm);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  })();

  const add = (dir: 'across' | 'down') => {
    if (!box || !level) return;
    const m = 1_000;
    const cx = Math.round((box.x0 + box.x1) / 2);
    const cy = Math.round((box.y0 + box.y1) / 2);
    run({
      type: 'add_section_line',
      level_id: level.id,
      ...(dir === 'across'
        ? { a: { x_mm: box.x0 - m, y_mm: cy }, b: { x_mm: box.x1 + m, y_mm: cy } }
        : { a: { x_mm: cx, y_mm: box.y0 - m }, b: { x_mm: cx, y_mm: box.y1 + m } }),
    });
  };

  return (
    <div className={styles.panel} data-testid="sections">
      {!readOnly ? (
        <div role="group" aria-label="Add a section line">
          <button
            type="button"
            onClick={() => add('across')}
            disabled={!box}
            data-testid="sec-add-across"
          >
            Add a section across
          </button>{' '}
          <button
            type="button"
            onClick={() => add('down')}
            disabled={!box}
            data-testid="sec-add-down"
          >
            Add a section down
          </button>
        </div>
      ) : null}
      {lines.length === 0 ? (
        <p className={styles.muted}>No section lines yet.</p>
      ) : (
        <ul aria-label="Section lines">
          {lines.map((l) => (
            <li key={l.id}>
              <button
                type="button"
                aria-pressed={l.id === line?.id}
                onClick={() => setChosen(l.id)}
              >
                {l.name}
              </button>
              {!readOnly ? (
                <>
                  {' '}
                  <button
                    type="button"
                    onClick={() => run({ type: 'remove_section_line', id: l.id })}
                    aria-label={`Remove ${l.name}`}
                  >
                    Remove
                  </button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {result && 'empty' in result ? (
        <p role="status" data-testid="sec-empty">
          {result.message}
        </p>
      ) : result ? (
        <figure>
          {/* A data URL drawn here from the scene; next/image cannot load it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(sectionSvg(result))}`}
            alt={`${result.name}: a vertical cut through ${result.levels.length} level${result.levels.length === 1 ? '' : 's'}, ${result.cuts.length} walls cut`}
            style={{ width: '100%', height: 'auto' }}
            data-testid="sec-drawing"
          />
          {result.notes.length ? (
            <figcaption className={styles.muted}>{result.notes.join(' ')}</figcaption>
          ) : null}
        </figure>
      ) : null}
    </div>
  );
}
