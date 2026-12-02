'use client';

import {
  DEFAULT_ERROR_MESSAGE,
  SpecificationLine,
  SpecificationList,
  SpecOptions,
  type ErrorCode,
  type SpecSubjectKind,
} from '@tatva/contracts';
import { useCallback, useEffect, useId, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import styles from '../studio.module.css';

/**
 * Scenario 2 W3.01: the Specification panel of a plan saved to the account. Each line names the
 * exact product for a room floor, wall face, ceiling or furniture piece: maker, code, SKU, finish,
 * sheen and the code's source, always as text (a swatch is never the only cue). Editors add,
 * propose and remove lines that are not locked; viewers read. Hidden while
 * `features.plan_specification` is off (the server answers 404).
 */
export const SPEC_COPY = {
  title: 'Specification',
  hint: 'Name the exact product for each surface: maker, code, finish and sheen, with its source.',
  empty: 'No specification yet.',
  csv: 'Download the schedule (CSV)',
  add: 'Add a line',
  subject: 'Surface or element',
  kind: 'Product',
  pick: 'Choose',
  exact: 'Exact product needed',
  sheen: 'Sheen',
  coats: 'Coats',
  draft: 'Save as draft',
  propose: 'Propose',
  remove: 'Remove',
  retired: 'Retired product',
  orphan: 'Not in the current plan',
  failed: 'The line was not saved.',
} as const;

const KIND_LABEL = {
  finish: 'Finish',
  colour: 'Paint or colour code',
  variant: 'Catalogue product',
};
type Kind = keyof typeof KIND_LABEL;

/** "Fixture Paints, FX 1001 Chalk, eggshell (maker_published: shade card, page 7)". */
export function specLineText(l: SpecificationLine): string {
  const p = l.product;
  const head = [p.maker, [p.code, p.name].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const sku = p.sku ? `, SKU ${p.sku}` : '';
  const sheen = l.sheen ?? p.sheen;
  return `${head}${sku}${sheen ? `, ${sheen}` : ''}${l.coats ? `, ${l.coats} coats` : ''}${
    p.source ? ` (${p.source})` : ''
  }`;
}

export function SpecificationPanel({ accountPlanId }: { accountPlanId: string }) {
  const formId = useId();
  const [list, setList] = useState<SpecificationList | null>(null);
  const [off, setOff] = useState(false);
  const [subject, setSubject] = useState('');
  const [kind, setKind] = useState<Kind>('colour');
  const [options, setOptions] = useState<SpecOptions | null>(null);
  const [pick, setPick] = useState('');
  const [exact, setExact] = useState(true);
  const [sheen, setSheen] = useState('');
  const [coats, setCoats] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    const r = await memberFetch(`/plans/${accountPlanId}/specification`, SpecificationList);
    if (r.ok) setList(r.data);
    else if (r.status === 404) setOff(true);
  }, [accountPlanId]);
  useEffect(() => {
    let stopped = false;
    void memberFetch(`/plans/${accountPlanId}/specification`, SpecificationList).then((r) => {
      if (stopped) return;
      if (r.ok) setList(r.data);
      else if (r.status === 404) setOff(true);
    });
    return () => {
      stopped = true;
    };
  }, [accountPlanId]);

  const subjectKind = (subject.split('|')[0] || null) as SpecSubjectKind | null;
  useEffect(() => {
    if (!subjectKind) return;
    let stopped = false;
    void memberFetch(
      `/plans/${accountPlanId}/specification/options?subject_kind=${subjectKind}`,
      SpecOptions,
    ).then((r) => {
      if (!stopped && r.ok) setOptions(r.data);
    });
    return () => {
      stopped = true;
    };
  }, [accountPlanId, subjectKind]);

  if (off || !list) return null;
  const label = new Map(list.subjects.map((s) => [`${s.kind}|${s.id}`, s.label]));

  const save = async (state: 'draft' | 'proposed') => {
    if (!subjectKind || !pick) return;
    const [, ...rest] = subject.split('|');
    const r = await memberFetch(
      `/plans/${accountPlanId}/specification/lines/${crypto.randomUUID()}`,
      SpecificationLine,
      {
        method: 'PUT',
        body: {
          subject_kind: subjectKind,
          subject_id: rest.join('|'),
          ...(kind === 'finish'
            ? { finish_id: pick }
            : kind === 'colour'
              ? { colour_id: pick }
              : { variant_id: pick }),
          requires_exact: exact,
          ...(sheen.trim() ? { sheen: sheen.trim() } : {}),
          ...(coats ? { coats: Number(coats) } : {}),
          state,
        },
      },
    );
    if (r.ok) {
      setMessage('');
      setPick('');
      await load();
    } else setMessage(DEFAULT_ERROR_MESSAGE[r.code as ErrorCode] ?? SPEC_COPY.failed);
  };

  const remove = async (lineId: string) => {
    const r = await memberFetch(`/plans/${accountPlanId}/specification/lines/${lineId}`, null, {
      method: 'DELETE',
    });
    if (r.ok) await load();
    else setMessage(DEFAULT_ERROR_MESSAGE[r.code as ErrorCode] ?? SPEC_COPY.failed);
  };

  const choices =
    kind === 'finish'
      ? (options?.finishes ?? []).map((f) => ({
          id: f.id,
          text: `${f.label} (${f.family})`,
        }))
      : kind === 'colour'
        ? (options?.colours ?? []).map((c) => ({
            id: c.id,
            text: `${c.maker}, ${c.code} ${c.name} (${c.source_kind}: ${c.source_ref})`,
          }))
        : (options?.variants ?? []).map((v) => ({
            id: v.id,
            text: `${v.maker}, ${v.name}, ${v.sku ? `SKU ${v.sku}` : v.code}`,
          }));

  return (
    <section aria-labelledby={`${formId}-title`} data-testid="spec-panel">
      <h3 id={`${formId}-title`} className={styles.cardTitle}>
        {SPEC_COPY.title}
      </h3>
      <p className={styles.caption}>{SPEC_COPY.hint}</p>
      {list.lines.length === 0 ? (
        <p className={styles.muted}>{SPEC_COPY.empty}</p>
      ) : (
        <ul className={styles.list}>
          {list.lines.map((l) => (
            <li key={l.id} className={styles.versionRow} data-line={l.id}>
              <strong>{label.get(`${l.subject_kind}|${l.subject_id}`) ?? l.subject_id}</strong>
              {`: ${specLineText(l)}. `}
              <span className={styles.muted}>{l.state}</span>
              {l.product.retired ? (
                <span className={styles.muted}>{` ${SPEC_COPY.retired}.`}</span>
              ) : null}
              {l.orphan ? <span className={styles.muted}>{` ${SPEC_COPY.orphan}.`}</span> : null}
              {l.state !== 'locked' ? (
                <button type="button" className={styles.btn} onClick={() => void remove(l.id)}>
                  {SPEC_COPY.remove}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <a className={styles.btn} href={`/api/v1/plans/${accountPlanId}/specification.csv`}>
        {SPEC_COPY.csv}
      </a>
      <fieldset className={styles.boqUnits}>
        <legend className={styles.caption}>{SPEC_COPY.add}</legend>
        <label className={styles.boqRadio}>
          {SPEC_COPY.subject}
          <select value={subject} onChange={(e) => setSubject(e.target.value)}>
            <option value="">{SPEC_COPY.pick}</option>
            {list.subjects.map((s) => (
              <option key={`${s.kind}|${s.id}`} value={`${s.kind}|${s.id}`}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.boqRadio}>
          {SPEC_COPY.kind}
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as Kind);
              setPick('');
            }}
          >
            {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.boqRadio}>
          {KIND_LABEL[kind]}
          <select value={pick} onChange={(e) => setPick(e.target.value)} disabled={!subjectKind}>
            <option value="">{SPEC_COPY.pick}</option>
            {choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.text}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.boqRadio}>
          <input type="checkbox" checked={exact} onChange={(e) => setExact(e.target.checked)} />
          {SPEC_COPY.exact}
        </label>
        <label className={styles.boqRadio}>
          {SPEC_COPY.sheen}
          <input value={sheen} maxLength={40} onChange={(e) => setSheen(e.target.value)} />
        </label>
        <label className={styles.boqRadio}>
          {SPEC_COPY.coats}
          <input
            type="number"
            min={1}
            max={9}
            value={coats}
            onChange={(e) => setCoats(e.target.value)}
          />
        </label>
        <button
          type="button"
          className={styles.btn}
          disabled={!subjectKind || !pick}
          onClick={() => void save('draft')}
        >
          {SPEC_COPY.draft}
        </button>
        <button
          type="button"
          className={styles.btnPrimary}
          disabled={!subjectKind || !pick}
          onClick={() => void save('proposed')}
        >
          {SPEC_COPY.propose}
        </button>
      </fieldset>
      <p className={styles.muted} role="status" aria-live="polite">
        {message}
      </p>
    </section>
  );
}
