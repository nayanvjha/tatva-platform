'use client';

import studio from '../studio.module.css';
import { StatusWord } from '../FindingCard';
import styles from './editor3d.module.css';
import {
  countWords,
  needingLook,
  SIMPLE_VALIDATION_ROWS,
  VALIDATION_COPY,
  type ValidationGroup,
  type ValidationRow,
} from './validation';

/**
 * AHS-P05.8 (doc 23 section 5.11): the Validation tab. Findings grouped by how serious they are,
 * each status with its icon and word. A row selects what it is about and brings it into view in
 * 3D. Simple: the count and the top three. Professional: every row with its rule id, and the rule
 * versions the checks used.
 */
export function ValidationPanel({
  groups,
  pro,
  partsVersion,
  onShow,
}: {
  groups: readonly ValidationGroup[];
  pro: boolean;
  /** The part checks' version when a modelled piece was checked (null: none). */
  partsVersion: string | null;
  onShow: (elementIds: string[], levelId: string | null) => void;
}) {
  const row = (r: ValidationRow, withStatus: boolean) => (
    <li key={r.key} className={styles.row}>
      <button
        type="button"
        className={styles.findingBtn}
        disabled={!r.element_ids.length}
        onClick={() => onShow(r.element_ids, r.level_id)}
        data-testid="editor3d-finding"
      >
        {withStatus ? <StatusWord status={r.status} /> : null}
        <span className={styles.rowText}>
          <span>{r.title}</span>
          {r.where ? <span className={studio.caption}>{r.where}</span> : null}
          {pro && r.rule_id ? (
            <code className={studio.caption} data-testid="editor3d-rule-id">
              {r.rule_id}
            </code>
          ) : null}
        </span>
      </button>
    </li>
  );
  const top = needingLook(groups).slice(0, SIMPLE_VALIDATION_ROWS);
  return (
    <div className={styles.dockBody} data-testid="editor3d-validation">
      <p className={styles.dockHead} role="status">
        <strong>{countWords(groups)}</strong>
      </p>
      {pro ? (
        <>
          <p className={studio.caption}>
            {VALIDATION_COPY.rulesPlan}
            {partsVersion ? `. ${VALIDATION_COPY.rulesParts(partsVersion)}` : ''}
          </p>
          {groups.map((g) => (
            <section key={g.status} aria-label={g.words} className={styles.group}>
              <h3 className={studio.h3}>
                <StatusWord status={g.status} />
                <span>{` (${g.rows.length})`}</span>
              </h3>
              <ul className={styles.rows}>{g.rows.map((r) => row(r, false))}</ul>
            </section>
          ))}
        </>
      ) : top.length ? (
        <ul className={styles.rows}>{top.map((r) => row(r, true))}</ul>
      ) : null}
    </div>
  );
}
