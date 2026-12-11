'use client';

import type { PartInspectionView, PlanScene } from '@tatva/contracts';
import { CHECK_STATUS_WORDS, pieceInspectionViews, pieceVolume } from '@tatva/design';
import { useId, useMemo } from 'react';
import { usePartModelOn } from './furniture-flag';
import styles from './studio.module.css';

/**
 * AHS-P03.3: the read-only "Part checks" section (under the piece's plan Checks) of a selected piece that has a part spec, behind
 * `features.part_model` (web `PART_MODEL`). It shows the piece's AHS-P02.8 part checks through
 * `pieceInspectionViews` (no second checker): a summary line, the findings as a list in plain
 * words with their rule and basis, and a small table per part (size, volume, closed or not, what
 * it touches and overlaps), so it reads in the narrow inspector column. The label "Geometry preview, not manufacturing-ready" is always shown.
 * Nothing here edits the piece. Status is in words as well as the existing severity colours.
 *
 * The browser has no built 3D preview of a piece, so it checks the parts list and the plan (layers
 * 1 and 3) on the plan on screen; the parts are not measured here, and the section says so.
 */

export const PART_CHECKS_COPY = {
  heading: 'Part checks',
  showParts: 'Show the parts',
  size: 'Size (mm)',
  volume: 'Volume',
  closed: 'Closed solid',
  touches: 'Touches',
  overlaps: 'Overlaps',
  yes: 'Yes',
  no: 'No',
  notMeasured: 'Not measured',
  notWorkedOut: 'Not worked out',
  none: 'None',
  joined: 'joined by design',
  fromSpec: 'Sizes and volumes come from the parts list, not from a measured 3D preview.',
  fromPreview: 'Sizes and volumes are measured from the 3D preview.',
} as const;

/** The three summary words, in the checks screen's own words. */
const SUMMARY_WORD: Readonly<Record<PartInspectionView['summary'], string>> = {
  pass: CHECK_STATUS_WORDS.looks_good,
  needs_attention: CHECK_STATUS_WORDS.needs_attention,
  could_not_check: CHECK_STATUS_WORDS.not_checked,
};

const SEVERITY_CLASS = {
  error: styles.sevError,
  warning: styles.sevWarning,
  info: styles.sevInfo,
} as const;

/** The section for one view. Pure: it renders what the view says. */
export function PartChecks({ view }: { view: PartInspectionView }) {
  const headingId = useId();
  const C = PART_CHECKS_COPY;
  const names = new Map(view.parts.map((p) => [p.part_id, p.name]));
  const name = (id: string) => names.get(id) ?? id;
  return (
    <section className={styles.partChecks} aria-labelledby={headingId} data-testid="part-checks">
      <h3 className={styles.h3} id={headingId}>
        {C.heading}
      </h3>
      <p className={styles.caption} data-testid="part-checks-label">
        {view.label}
      </p>
      <p className={styles.muted} data-testid="part-checks-summary">
        <strong>{SUMMARY_WORD[view.summary]}.</strong> {view.summary_text}
      </p>
      {view.findings.length ? (
        <ul className={styles.list} data-testid="part-checks-findings">
          {view.findings.map((f) => (
            <li key={f.id} className={`${styles.finding} ${SEVERITY_CLASS[f.severity]}`}>
              <strong>{CHECK_STATUS_WORDS[f.status]}:</strong> {f.sentence}
              <br />
              <span className={styles.caption}>{f.rule_line}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className={styles.caption}>{view.measured_from === 'spec' ? C.fromSpec : C.fromPreview}</p>
      <details>
        <summary className={styles.muted}>
          {C.showParts} ({view.parts.length})
        </summary>
        <div className={styles.partTables} data-testid="part-checks-table">
          {view.parts.map((p) => (
            <table key={p.part_id} className={styles.table}>
              <caption className={styles.partCaption}>{p.name}</caption>
              <tbody>
                <tr>
                  <th scope="row">{C.size}</th>
                  <td className={styles.num}>{p.size_mm.join(' x ')}</td>
                </tr>
                <tr>
                  <th scope="row">{C.volume}</th>
                  <td className={styles.num}>
                    {p.volume_mm3 === null ? C.notWorkedOut : pieceVolume(p.volume_mm3)}
                  </td>
                </tr>
                <tr>
                  <th scope="row">{C.closed}</th>
                  <td>{p.watertight === null ? C.notMeasured : p.watertight ? C.yes : C.no}</td>
                </tr>
                <tr>
                  <th scope="row">{C.touches}</th>
                  <td>{p.contacts.length ? p.contacts.map(name).join(', ') : C.none}</td>
                </tr>
                <tr>
                  <th scope="row">{C.overlaps}</th>
                  <td>
                    {p.intersections.length
                      ? p.intersections
                          .map(
                            (x) =>
                              `${name(x.part_id)} (${x.joint ? C.joined : pieceVolume(x.volume_mm3)})`,
                          )
                          .join(', ')
                      : C.none}
                  </td>
                </tr>
              </tbody>
            </table>
          ))}
        </div>
      </details>
    </section>
  );
}

/**
 * The section for the selected piece: nothing while `part_model` is off or the piece has no part
 * spec. The view is worked out from the plan on screen, so it always matches the spec shown.
 */
export function PieceChecks({ plan, id }: { plan: PlanScene; id: string }) {
  const on = usePartModelOn();
  const modelled = on && plan.furniture.some((f) => f.id === id && f.part_spec);
  const view = useMemo(
    () => (modelled ? (pieceInspectionViews(plan, [id]).get(id) ?? null) : null),
    [modelled, plan, id],
  );
  return view ? <PartChecks view={view} /> : null;
}
