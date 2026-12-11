'use client';

import {
  PlanComparison,
  PlanDetail,
  PlanVersionList,
  type PlanScene,
  PlanVersionSummary,
} from '@tatva/contracts';
import { useCallback, useEffect, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import { Modal } from '../Modal';
import { SpecificationPanel } from './SpecificationPanel';
import { DrawingIssues } from './DrawingIssues';
import styles from '../studio.module.css';

/** DS-011 with BF-081 item 7 (D-BF-0813) words. */
export const VERSION_COPY = {
  title: 'Earlier versions of this design',
  advanced_title: 'Saved versions',
  restore: 'Restore this version',
  restoring: 'Restoring',
  confirm: (n: number, next: number) =>
    `Restore version ${n}? This makes a new version ${next} with the same plan. Nothing is deleted.`,
  yes: 'Restore',
  cancel: 'Cancel',
  compare: 'Compare with current',
  alternative: 'Start an alternative from this',
  show_autosaves: 'Show autosaves',
  more: 'Show more',
  loading: 'Loading versions',
  empty: 'There are no earlier versions yet.',
  failed: 'The versions could not be loaded. Try again.',
  conflict: 'This design was saved somewhere else just now. Close this and choose a version first.',
  limit: 'This plan has 500 saved versions, the most allowed. Duplicate the plan to keep editing.',
  alt_done: (title: string) => `"${title}" was added to this project.`,
  close: 'Close',
  // Scenario 2 W1.08: named checkpoints.
  name_label: 'Name this point',
  name_hint:
    'Names the last saved version, for example "Layout the client signed off". Nothing is changed.',
  name_button: 'Name it',
  name_naming: 'Naming',
  name_done: (label: string) => `Named "${label}".`,
  name_invalid: 'A name is 1 to 80 characters.',
} as const;

const KIND_WORDS: Record<PlanVersionSummary['kind'], string> = {
  save: 'Saved',
  autosave: 'Saved automatically',
  restore: 'Restored',
  import: 'Imported',
  duplicate: 'Copied',
  alternative: 'Started as an option',
  checkpoint: 'Named',
};

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/**
 * DS-011 Versions list for an account plan. Simple mode: "Earlier versions of this design" with
 * "Restore this version" only (compare and alternatives stay in Advanced, D-BF-0813). Restore
 * always makes a new version; nothing is deleted. The list is newest first and paged.
 */
export function VersionHistory({
  open,
  onClose,
  accountPlanId,
  simple,
  onRestored,
}: {
  open: boolean;
  onClose: () => void;
  accountPlanId: string;
  simple: boolean;
  /** The restored scene and the plan's new current version. */
  onRestored: (scene: PlanScene, version: number) => void;
}) {
  const [items, setItems] = useState<PlanVersionSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [autosaves, setAutosaves] = useState(false);
  const [confirm, setConfirm] = useState<PlanVersionSummary | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [comparison, setComparison] = useState<{ version: number; c: PlanComparison } | null>(null);
  // The plan's current version (autosaves may be hidden from the list, so it is read on open).
  const [current, setCurrent] = useState(0);
  const [label, setLabel] = useState('');

  const load = useCallback(
    async (after: string | null) => {
      const q = new URLSearchParams({ limit: '20' });
      if (after) q.set('cursor', after);
      if (simple || !autosaves) q.set('autosaves', 'false');
      const r = await memberFetch(
        `/plans/${accountPlanId}/versions?${q.toString()}`,
        PlanVersionList,
      );
      if (!r.ok) {
        setState('failed');
        return;
      }
      setItems((prev) => (after ? [...prev, ...r.data.items] : r.data.items));
      setCursor(r.data.next_cursor);
      setState('ready');
    },
    [accountPlanId, simple, autosaves],
  );

  useEffect(() => {
    if (!open) return;
    // The head first (the current version), then the first page of the list.
    void memberFetch(`/plans/${accountPlanId}`, PlanDetail).then((r) => {
      if (r.ok) setCurrent(r.data.current_version);
      return load(null);
    });
  }, [open, load, accountPlanId]);

  const restore = async (v: PlanVersionSummary) => {
    setConfirm(null);
    setMessage(VERSION_COPY.restoring);
    const r = await memberFetch(
      `/plans/${accountPlanId}/versions/${v.version}/restore`,
      PlanDetail,
      {
        method: 'POST',
        body: { base_version: current },
      },
    );
    if (r.ok) {
      setMessage(null);
      setCurrent(r.data.current_version);
      onRestored(r.data.scene, r.data.current_version);
      return;
    }
    setMessage(
      r.code === 'DESIGN_VERSION_CONFLICT'
        ? VERSION_COPY.conflict
        : r.code === 'DESIGN_LIMIT_REACHED'
          ? VERSION_COPY.limit
          : VERSION_COPY.failed,
    );
  };

  const compare = async (v: PlanVersionSummary) => {
    const r = await memberFetch(
      `/plans/${accountPlanId}/compare?a=${v.version}&b=${current}`,
      PlanComparison,
    );
    if (r.ok) setComparison({ version: v.version, c: r.data });
    else setMessage(VERSION_COPY.failed);
  };

  const alternative = async (v: PlanVersionSummary) => {
    const r = await memberFetch(`/plans/${accountPlanId}/alternatives`, PlanDetail, {
      method: 'POST',
      body: { from_version: v.version },
    });
    setMessage(
      r.ok
        ? VERSION_COPY.alt_done(r.data.title)
        : r.code === 'DESIGN_LIMIT_REACHED'
          ? VERSION_COPY.limit
          : VERSION_COPY.failed,
    );
  };

  const nameIt = async () => {
    const trimmed = label.trim();
    if (trimmed.length < 1 || trimmed.length > 80) {
      setMessage(VERSION_COPY.name_invalid);
      return;
    }
    setMessage(VERSION_COPY.name_naming);
    const r = await memberFetch(`/plans/${accountPlanId}/checkpoints`, PlanVersionSummary, {
      method: 'POST',
      body: { base_version: current, label: trimmed },
    });
    if (r.ok) {
      setLabel('');
      setCurrent(r.data.version);
      setMessage(VERSION_COPY.name_done(trimmed));
      await load(null);
      return;
    }
    setMessage(
      r.code === 'DESIGN_VERSION_CONFLICT'
        ? VERSION_COPY.conflict
        : r.code === 'DESIGN_LIMIT_REACHED'
          ? VERSION_COPY.limit
          : VERSION_COPY.failed,
    );
  };

  const earlier = items.filter((v) => v.version !== current);
  const close = () => {
    setState('loading');
    setMessage(null);
    setComparison(null);
    setConfirm(null);
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={close}
      title={simple ? VERSION_COPY.title : VERSION_COPY.advanced_title}
    >
      <div className={styles.column} data-testid="version-history">
        <form
          className={styles.column}
          onSubmit={(e) => {
            e.preventDefault();
            void nameIt();
          }}
        >
          <label className={styles.column}>
            {VERSION_COPY.name_label}
            <input
              value={label}
              maxLength={80}
              onChange={(e) => setLabel(e.target.value)}
              aria-describedby="checkpoint-hint"
            />
          </label>
          <p id="checkpoint-hint" className={styles.muted}>
            {VERSION_COPY.name_hint}
          </p>
          <button type="submit" className={styles.btn} disabled={current === 0}>
            {VERSION_COPY.name_button}
          </button>
        </form>
        {simple ? null : (
          <label className={styles.moveRow}>
            <input
              type="checkbox"
              checked={autosaves}
              onChange={(e) => setAutosaves(e.target.checked)}
            />
            {VERSION_COPY.show_autosaves}
          </label>
        )}
        {state === 'loading' ? <p className={styles.muted}>{VERSION_COPY.loading}</p> : null}
        {state === 'failed' ? (
          <p className={styles.error} role="alert">
            {VERSION_COPY.failed}
          </p>
        ) : null}
        {message ? (
          <p className={styles.muted} role="status">
            {message}
          </p>
        ) : null}
        {state === 'ready' && earlier.length === 0 ? (
          <p className={styles.muted}>{VERSION_COPY.empty}</p>
        ) : null}
        <ul className={styles.list}>
          {earlier.map((v) => (
            <li key={v.version} className={styles.versionRow}>
              <span>
                Version {v.version}, {when(v.created_at)}
                {simple ? null : `, ${KIND_WORDS[v.kind]}, ${v.author.label}`}
                {v.label ? `, "${v.label}"` : ''}
                {v.note ? `: ${v.note}` : ''}
              </span>
              <span className={styles.row}>
                <button type="button" className={styles.btn} onClick={() => setConfirm(v)}>
                  {VERSION_COPY.restore}
                </button>
                {simple ? null : (
                  <>
                    <button
                      type="button"
                      className={styles.btnGhost}
                      onClick={() => void compare(v)}
                    >
                      {VERSION_COPY.compare}
                    </button>
                    <button
                      type="button"
                      className={styles.btnGhost}
                      onClick={() => void alternative(v)}
                    >
                      {VERSION_COPY.alternative}
                    </button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
        {cursor ? (
          <button type="button" className={styles.btnGhost} onClick={() => void load(cursor)}>
            {VERSION_COPY.more}
          </button>
        ) : null}
        {comparison ? <ComparisonTable version={comparison.version} c={comparison.c} /> : null}
        {comparison?.c.parts?.length ? (
          <PartChangesTable version={comparison.version} c={comparison.c} />
        ) : null}
        {confirm ? (
          <div className={styles.column} role="alertdialog" aria-label={VERSION_COPY.restore}>
            <p>{VERSION_COPY.confirm(confirm.version, current + 1)}</p>
            <div className={styles.row}>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                onClick={() => void restore(confirm)}
              >
                {VERSION_COPY.yes}
              </button>
              <button type="button" className={styles.btnGhost} onClick={() => setConfirm(null)}>
                {VERSION_COPY.cancel}
              </button>
            </div>
          </div>
        ) : null}
        <button type="button" className={styles.btn} onClick={close}>
          {VERSION_COPY.close}
        </button>
        {simple ? null : <DrawingIssues accountPlanId={accountPlanId} />}
        {simple ? null : <SpecificationPanel accountPlanId={accountPlanId} />}
      </div>
    </Modal>
  );
}

const m2 = (mm2: number) => (mm2 / 1_000_000).toFixed(1);
const ft2 = (mm2: number) => Math.round(mm2 / 92_903.04);

/** DS-011: the comparison as a table with proper headers (Advanced only). */
function ComparisonTable({ version, c }: { version: number; c: PlanComparison }) {
  return (
    <table className={styles.boq}>
      <caption>Version {version} compared with the current version</caption>
      <thead>
        <tr>
          <th scope="col">Room</th>
          <th scope="col">Before</th>
          <th scope="col">After</th>
        </tr>
      </thead>
      <tbody>
        {c.rooms.added.map((r) => (
          <tr key={`a-${r.id}`}>
            <th scope="row">{r.name} (added)</th>
            <td>None</td>
            <td>
              {m2(r.area_mm2)} m² ({ft2(r.area_mm2)} sq ft)
            </td>
          </tr>
        ))}
        {c.rooms.removed.map((r) => (
          <tr key={`r-${r.id}`}>
            <th scope="row">{r.name} (removed)</th>
            <td>
              {m2(r.area_mm2)} m² ({ft2(r.area_mm2)} sq ft)
            </td>
            <td>None</td>
          </tr>
        ))}
        {c.rooms.resized.map((r) => (
          <tr key={`s-${r.id}`}>
            <th scope="row">{r.name} (resized)</th>
            <td>
              {m2(r.area_before_mm2)} m² ({ft2(r.area_before_mm2)} sq ft)
            </td>
            <td>
              {m2(r.area_after_mm2)} m² ({ft2(r.area_after_mm2)} sq ft)
            </td>
          </tr>
        ))}
        <tr>
          <th scope="row">Rooms</th>
          <td>{c.totals.rooms_before}</td>
          <td>{c.totals.rooms_after}</td>
        </tr>
        <tr>
          <th scope="row">Checks raised</th>
          <td>{c.checks.only_before.length + c.checks.unchanged}</td>
          <td>{c.checks.only_after.length + c.checks.unchanged}</td>
        </tr>
      </tbody>
    </table>
  );
}

/** "1200 x 600 x 25 mm": a part's box, width by depth by height, from the diff row. */
const boxText = (b: { min: readonly number[]; max: readonly number[] } | null) =>
  b ? `${b.max.map((v, i) => Math.round(v - (b.min[i] ?? 0))).join(' x ')} mm` : 'None';

const FIELD_WORDS: Record<string, string> = {
  frame: 'size or place',
  ops: 'shape',
  finish_id: 'finish',
  parent: 'attachment',
  board_mm: 'board',
  grain: 'grain',
};
/** "added", "removed", or "changed: shape, finish" in plain words. */
const changeText = (r: { change: string; fields: readonly string[] }) =>
  r.change !== 'changed'
    ? r.change
    : `changed: ${[...new Set(r.fields.map((f) => FIELD_WORDS[f] ?? f))].join(', ')}`;

/**
 * AHS-P03.6: the modelled pieces that changed, part by part (the rows of `diffPartSpecs`). Shown
 * only when the comparison carries `parts` (the API sends it while `part_model` is on).
 */
function PartChangesTable({ version, c }: { version: number; c: PlanComparison }) {
  return (
    <table className={styles.boq} data-testid="part-changes">
      <caption>Modelled pieces: version {version} compared with the current version</caption>
      <thead>
        <tr>
          <th scope="col">Piece and part</th>
          <th scope="col">Before</th>
          <th scope="col">After</th>
        </tr>
      </thead>
      <tbody>
        {(c.parts ?? []).flatMap((p) =>
          p.rows.map((r) => (
            <tr key={`${p.object_id}-${r.part_id}`}>
              <th scope="row">
                {p.label}: {r.part_id.replace(/_/g, ' ')} ({changeText(r)})
              </th>
              <td>{boxText(r.bbox_before)}</td>
              <td>{boxText(r.bbox_after)}</td>
            </tr>
          )),
        )}
      </tbody>
    </table>
  );
}
