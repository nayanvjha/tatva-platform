'use client';

import type { PlanFinding, PlanScene, PlanStatusStep } from '@tatva/contracts';
import { type PlanAnalysis, selectionFromIds, type SelectionSet, selectOne } from '@tatva/design';
import { useMemo } from 'react';
import { planOutline } from './a11y/outline';
import { STEP_LABEL } from './format';
import styles from './studio.module.css';

/**
 * "Plan as a list" (DS-030, D-DS-093): the text version of the plan for screen reader users, and
 * a readable side list for anyone. Every room with its size, area, doors, windows and the rooms it
 * opens into; totals; the status step and the checks. Each name is a button that selects that
 * element on the canvas. Plan text is placed as React text, never as markup.
 */
export function PlanOutline({
  plan,
  analysis,
  findings,
  status,
  headingId,
  onSelect,
  vastuZones = [],
}: {
  plan: PlanScene;
  analysis: PlanAnalysis;
  findings: PlanFinding[];
  status: PlanStatusStep;
  /** The heading's id: the top bar button and the skip link move focus to it. */
  headingId: string;
  onSelect: (s: SelectionSet) => void;
  /** BF-193: the Vastu zone of each room ("Kitchen, south-east"), the overlay's text equivalent. */
  vastuZones?: readonly { id: string; text: string }[];
}) {
  const data = useMemo(
    () => planOutline(plan, analysis, findings, status),
    [plan, analysis, findings, status],
  );
  const t = data.totals;
  return (
    <section className={styles.panel} aria-labelledby={headingId} data-testid="plan-outline">
      <h2 id={headingId} className={styles.h2} tabIndex={-1}>
        Plan as a list
      </h2>
      <p className={styles.caption}>
        {`${t.rooms} ${t.rooms === 1 ? 'room' : 'rooms'}, ${t.walls} walls, ${t.doors} doors, ${t.windows} windows. Status: ${STEP_LABEL[data.status]}. ${data.errors} ${data.errors === 1 ? 'error' : 'errors'}, ${data.warnings} ${data.warnings === 1 ? 'warning' : 'warnings'}.`}
      </p>
      {data.rooms.length === 0 ? (
        <p className={styles.muted}>
          No rooms yet. Draw walls that close a space, or add a room box.
        </p>
      ) : null}
      <ul className={styles.outlineList}>
        {data.rooms.map((r) => (
          <li key={r.id} className={styles.outlineRoom} data-room={r.id}>
            <h3 className={styles.h3}>
              <button
                type="button"
                className={styles.linkBtn}
                onClick={() => onSelect(selectOne({ kind: 'room', id: r.id }))}
              >
                {r.name}
              </button>
            </h3>
            <dl className={styles.outlineFacts}>
              <dt>Type</dt>
              <dd>{r.type}</dd>
              <dt>Inside size</dt>
              <dd>{r.size}</dd>
              <dt>Area</dt>
              <dd>{r.area}</dd>
              <dt>Opens into</dt>
              <dd>
                {r.opensInto.length ? r.opensInto.map((x) => x.name).join(', ') : 'No other room'}
              </dd>
            </dl>
            {r.openings.length ? (
              <ul className={styles.list} aria-label={`Doors and windows of ${r.name}`}>
                {r.openings.map((o) => (
                  <li key={o.id}>
                    <button
                      type="button"
                      className={styles.linkBtn}
                      onClick={() => onSelect(selectOne({ kind: 'opening', id: o.id }))}
                    >
                      {o.text}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.caption}>No doors or windows.</p>
            )}
          </li>
        ))}
      </ul>
      <h3 className={styles.h3}>Checks</h3>
      {data.findings.length === 0 ? (
        <p className={styles.muted}>No findings.</p>
      ) : (
        <ul className={styles.list}>
          {data.findings.map((f, i) => (
            <li key={i}>
              <button
                type="button"
                className={styles.linkBtn}
                onClick={() => {
                  const s = selectionFromIds(plan, f.element_ids);
                  if (s.items.length) onSelect(s);
                }}
              >
                {f.text}
              </button>
            </li>
          ))}
        </ul>
      )}
      {vastuZones.length ? (
        <>
          <h3 className={styles.h3}>{VASTU_ZONES_HEADING}</h3>
          <ul className={styles.list} data-testid="outline-vastu-zones">
            {vastuZones.map((z) => (
              <li key={z.id}>{z.text}</li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** BF-193: the heading over the rooms' Vastu zones in the list. */
export const VASTU_ZONES_HEADING = 'Vastu zones';
