'use client';

/*
 * AI3-09: furniture specs in the web Spec tab, the same content as the phone. The member picks what
 * they are designing and describes it; one Tatva AI call proposes values and the server decides
 * what is kept. Each spec shows the status chip, every value with "You gave this" or "Proposed by
 * Tatva AI" and its Tatva range (assumptions say so), the materials from the Tatva library, and the
 * "Missing before it can be made" list, where the member adds each missing value. Strength always
 * reads "needs test data". "Make a concept picture" starts AI3-07's "Start from an idea" run with
 * the spec's brief (no sizes) and opens its result. Everything shown comes from the server. Hidden
 * while the switch is off (404). Existing tokens and classes only.
 */

import {
  FURNITURE_MATERIAL_PART_LABELS,
  FURNITURE_SPEC_CATEGORIES,
  FURNITURE_SPEC_CATEGORY_LABELS,
  FURNITURE_VALUE_ORIGIN_LABELS,
  furnitureConceptBrief,
  furnitureValueText,
  type AiImageRun,
  type CreateFurnitureSpecInput,
  type FurnitureRuleRef,
  type FurnitureSpecCategory,
  type FurnitureSpecList,
  type FurnitureSpecMissing,
  type FurnitureSpecView,
  type ImageConceptBody,
  type UpdateFurnitureSpec,
} from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useState } from 'react';
import { buttonClass } from '@/components/ui/button-class';
import type { MemberResult } from '@/lib/member-api';
import { DesignStatusChip } from './DesignStatusChip';
import { ideaRunPath } from './paths';
import { startConcept } from './studio-client';
import {
  createFurnitureSpec,
  deleteFurnitureSpec,
  listFurnitureSpecs,
  updateFurnitureSpec,
} from './workspace-client';
import { t } from './workspace-copy';
import styles from './workspace.module.css';

export interface FurnitureApi {
  list: (projectId: string, signal?: AbortSignal) => Promise<MemberResult<FurnitureSpecList>>;
  create: (
    projectId: string,
    body: CreateFurnitureSpecInput,
  ) => Promise<MemberResult<FurnitureSpecView>>;
  update: (
    projectId: string,
    specId: string,
    body: UpdateFurnitureSpec,
  ) => Promise<MemberResult<FurnitureSpecView>>;
  remove: (projectId: string, specId: string) => Promise<MemberResult<unknown>>;
  startConcept: (body: ImageConceptBody) => Promise<MemberResult<AiImageRun>>;
}

const defaultApi: FurnitureApi = {
  list: (id, signal) => listFurnitureSpecs(id, { signal }),
  create: (id, body) => createFurnitureSpec(id, body),
  update: (id, specId, body) => updateFurnitureSpec(id, specId, body),
  remove: (id, specId) => deleteFurnitureSpec(id, specId),
  startConcept: (body) => startConcept(body),
};

export type FurnitureLoad =
  | { kind: 'loading' }
  | { kind: 'off' }
  | { kind: 'error' }
  | { kind: 'ready'; items: FurnitureSpecView[] };

/** Reads the project's specs; a 404 means the switch is off and nothing is read again. */
export function useFurnitureSpecs(projectId: string, api: FurnitureApi = defaultApi) {
  const [load, setLoad] = useState<FurnitureLoad>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const gone = load.kind === 'off';
  useEffect(() => {
    if (gone) return;
    const ctl = new AbortController();
    void api.list(projectId, ctl.signal).then((r) => {
      if (ctl.signal.aborted) return;
      if (r.ok) setLoad({ kind: 'ready', items: r.data.items });
      else if (r.status === 404) setLoad({ kind: 'off' });
      else setLoad({ kind: 'error' });
    });
    return () => ctl.abort();
  }, [api, gone, projectId, attempt]);
  const reload = useCallback(() => {
    setLoad({ kind: 'loading' });
    setAttempt((n) => n + 1);
  }, []);
  /** Put one spec in place (new ones first), or drop it with `null`. */
  const put = useCallback((id: string, spec: FurnitureSpecView | null) => {
    setLoad((l) => {
      if (l.kind !== 'ready') return l;
      if (!spec) return { kind: 'ready', items: l.items.filter((x) => x.id !== id) };
      const at = l.items.findIndex((x) => x.id === id);
      const items = [...l.items];
      if (at >= 0) items[at] = spec;
      else items.unshift(spec);
      return { kind: 'ready', items };
    });
  }, []);
  return { load, reload, put };
}

/** The member's words for a create failure (never the server's text). */
export function createFailureText(status: number): string {
  if (status === 503) return t('ws.furn.fail_setup');
  if (status === 422) return t('ws.furn.fail_blocked');
  if (status === 409) return t('ws.furn.fail_limit');
  if (status === 429) return t('ws.furn.fail_busy');
  return t('ws.furn.fail');
}

/** "Tatva range 430 to 485 mm (FUR-CHR-01, a Tatva assumption)". */
export function rangeLine(rule: FurnitureRuleRef): string {
  const range =
    rule.min !== null && rule.max !== null
      ? t('ws.furn.range_between', { min: rule.min, max: rule.max })
      : rule.min !== null
        ? t('ws.furn.range_min', { min: rule.min })
        : t('ws.furn.range_max', { max: rule.max ?? 0 });
  return t('ws.furn.range', {
    range,
    rule: rule.rule_id,
    basis: rule.assumption ? t('ws.furn.basis_assumption') : t('ws.furn.basis_standard'),
  });
}

/** A typed missing value, or null when it does not read as one (whole numbers for sizes). */
export function parseMissing(m: FurnitureSpecMissing, raw: string): number | string | null {
  const text = raw.trim();
  if (!text) return null;
  if (m.unit === 'text') return text.slice(0, 120);
  return /^\d+$/.test(text) ? Number(text) : null;
}

function MissingRow({
  item,
  disabled,
  onAdd,
}: {
  item: FurnitureSpecMissing;
  disabled: boolean;
  onAdd: (value: number | string) => Promise<boolean>;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const value = parseMissing(item, text);
  return (
    <li className={styles.figureRow} data-furn-missing={item.parameter}>
      <label htmlFor={id} className={styles.chatText}>
        {item.label}
      </label>
      <input
        id={id}
        className={styles.input}
        value={text}
        inputMode={item.unit === 'text' ? 'text' : 'numeric'}
        maxLength={120}
        disabled={disabled || busy}
        onChange={(e) => setText(e.target.value)}
      />
      <button
        type="button"
        className={buttonClass('secondary')}
        aria-label={t('ws.furn.add_label', { label: item.label })}
        disabled={disabled || busy || value === null}
        onClick={() => {
          if (value === null) return;
          setBusy(true);
          void onAdd(value).then((ok) => {
            setBusy(false);
            if (ok) setText('');
          });
        }}
      >
        {t('ws.furn.add')}
      </button>
    </li>
  );
}

export function FurnitureCard({
  spec,
  disabled,
  onUpdate,
  onRemove,
  onPicture,
}: {
  spec: FurnitureSpecView;
  disabled: boolean;
  onUpdate: (
    spec: FurnitureSpecView,
    value: UpdateFurnitureSpec['values'][number],
  ) => Promise<boolean>;
  onRemove: (spec: FurnitureSpecView) => Promise<boolean>;
  onPicture: (spec: FurnitureSpecView) => Promise<boolean>;
}) {
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<'picture' | 'remove' | null>(null);
  return (
    <article className={styles.memoryBox} aria-label={spec.title} data-furn-card={spec.id}>
      <p className={styles.label}>{spec.title}</p>
      <DesignStatusChip status={spec.design_status} />

      <p className={styles.label}>{t('ws.furn.values')}</p>
      {spec.values.length === 0 ? (
        <p className={styles.help}>{t('ws.furn.no_values')}</p>
      ) : (
        <ul className={styles.memoryList}>
          {spec.values.map((v) => (
            <li key={v.parameter} className={styles.figureRow} data-furn-value={v.parameter}>
              <span className={styles.chatText}>
                {t('ws.furn.value', { label: v.label, value: furnitureValueText(v.unit, v.value) })}
                {v.rule ? (
                  <>
                    <br />
                    <span className={styles.meta}>{rangeLine(v.rule)}</span>
                  </>
                ) : null}
                {v.range === 'below' || v.range === 'above' ? (
                  <>
                    <br />
                    <span className={styles.error} data-furn-outside={v.parameter}>
                      {v.range === 'below' ? t('ws.furn.below') : t('ws.furn.above')}
                    </span>
                  </>
                ) : null}
              </span>
              <span className={styles.badge} data-furn-origin={v.origin}>
                {FURNITURE_VALUE_ORIGIN_LABELS[v.origin]}
              </span>
              <button
                type="button"
                className={buttonClass('tertiary')}
                aria-label={t('ws.furn.clear_label', { label: v.label })}
                disabled={disabled || busy !== null}
                data-furn-clear={v.parameter}
                onClick={() => {
                  setNote(null);
                  void onUpdate(spec, { parameter: v.parameter, value: null }).then((ok) => {
                    if (!ok) setNote(t('ws.furn.add_failed'));
                  });
                }}
              >
                {t('ws.furn.clear')}
              </button>
            </li>
          ))}
        </ul>
      )}

      <p className={styles.label}>{t('ws.furn.materials')}</p>
      {spec.materials.length === 0 ? (
        <p className={styles.help}>{t('ws.furn.no_materials')}</p>
      ) : (
        <ul className={styles.memoryList}>
          {spec.materials.map((m) => (
            <li key={`${m.part}:${m.ref_id}`}>
              {t('ws.furn.material', {
                part: FURNITURE_MATERIAL_PART_LABELS[m.part],
                name: m.name,
              })}
            </li>
          ))}
        </ul>
      )}

      <p className={styles.label}>{t('ws.furn.missing')}</p>
      {spec.missing.length === 0 ? (
        <p className={styles.help}>{t('ws.furn.nothing_missing')}</p>
      ) : (
        <ul className={styles.memoryList}>
          {spec.missing.map((m) => (
            <MissingRow
              key={m.parameter}
              item={m}
              disabled={disabled}
              onAdd={async (value) => {
                setNote(null);
                const ok = await onUpdate(spec, { parameter: m.parameter, value });
                if (!ok) setNote(t('ws.furn.add_failed'));
                return ok;
              }}
            />
          ))}
        </ul>
      )}

      <p className={styles.meta} data-furn-structure="">
        {t('ws.furn.structure')}
      </p>
      {note ? (
        <p className={styles.error} role="alert">
          {note}
        </p>
      ) : null}
      <div>
        <button
          type="button"
          className={buttonClass('secondary')}
          disabled={disabled || busy !== null}
          data-furn-picture=""
          onClick={() => {
            setBusy('picture');
            setNote(null);
            void onPicture(spec).then((ok) => {
              setBusy(null);
              if (!ok) setNote(t('ws.furn.picture_failed'));
            });
          }}
        >
          {t('ws.furn.picture')}
        </button>{' '}
        <button
          type="button"
          className={buttonClass('tertiary')}
          aria-label={t('ws.furn.remove_label', { title: spec.title })}
          disabled={disabled || busy !== null}
          data-furn-remove=""
          onClick={() => {
            setBusy('remove');
            setNote(null);
            void onRemove(spec).then((ok) => {
              setBusy(null);
              if (!ok) setNote(t('ws.furn.remove_failed'));
            });
          }}
        >
          {t('ws.furn.remove')}
        </button>
      </div>
    </article>
  );
}

export function FurniturePanel({
  projectId,
  online = true,
  api = defaultApi,
  onConcept,
}: {
  projectId: string;
  online?: boolean;
  api?: FurnitureApi;
  onConcept?: (runId: string) => void;
}) {
  const router = useRouter();
  const textId = useId();
  const specs = useFurnitureSpecs(projectId, api);
  const [category, setCategory] = useState<FurnitureSpecCategory>('chair');
  const [text, setText] = useState('');
  const [making, setMaking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const load = specs.load;
  if (load.kind === 'off') return null;
  const open = onConcept ?? ((runId: string) => router.push(ideaRunPath(runId)));

  const make = () => {
    setMaking(true);
    setFailure(null);
    void api.create(projectId, { category, text: text.trim() }).then((r) => {
      setMaking(false);
      if (r.ok) {
        setText('');
        specs.put(r.data.id, r.data);
      } else setFailure(createFailureText(r.status));
    });
  };

  return (
    <section className={styles.memoryBox} aria-label={t('ws.furn.title')} data-furn="">
      <p className={styles.label}>{t('ws.furn.title')}</p>
      <p className={styles.meta}>{t('ws.furn.note')}</p>
      <div role="radiogroup" aria-label={t('ws.furn.category')} className={styles.chips}>
        {FURNITURE_SPEC_CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={category === c}
            className={styles.chip}
            disabled={!online || making}
            onClick={() => setCategory(c)}
          >
            {FURNITURE_SPEC_CATEGORY_LABELS[c]}
          </button>
        ))}
      </div>
      <label htmlFor={textId} className={styles.label}>
        {t('ws.furn.describe')}
      </label>
      <textarea
        id={textId}
        className={styles.textarea}
        value={text}
        maxLength={600}
        placeholder={t('ws.furn.describe_hint')}
        disabled={!online || making}
        onChange={(e) => setText(e.target.value)}
      />
      {failure ? (
        <p className={styles.error} role="alert">
          {failure}
        </p>
      ) : null}
      <button
        type="button"
        className={buttonClass('primary')}
        disabled={!online || making || text.trim().length === 0}
        onClick={make}
        data-furn-make=""
      >
        {making ? t('ws.furn.making') : t('ws.furn.make')}
      </button>

      {load.kind === 'loading' ? (
        <p role="status">{t('ws.furn.loading')}</p>
      ) : load.kind === 'error' ? (
        <div>
          <p className={styles.error} role="alert">
            {t('ws.furn.error')}
          </p>
          <button type="button" className={buttonClass('secondary')} onClick={specs.reload}>
            {t('ws.furn.retry')}
          </button>
        </div>
      ) : load.items.length === 0 ? (
        <p className={styles.help}>{t('ws.furn.none')}</p>
      ) : (
        load.items.map((spec) => (
          <FurnitureCard
            key={spec.id}
            spec={spec}
            disabled={!online}
            onUpdate={async (sp, v) => {
              const r = await api.update(projectId, sp.id, { version: sp.version, values: [v] });
              if (r.ok) {
                specs.put(sp.id, r.data);
                return true;
              }
              if (r.status === 409 || r.status === 404) {
                setChanged(true);
                specs.reload();
              }
              return false;
            }}
            onRemove={async (sp) => {
              const r = await api.remove(projectId, sp.id);
              if (r.ok || r.status === 404) specs.put(sp.id, null);
              return r.ok || r.status === 404;
            }}
            onPicture={async (sp) => {
              const r = await api.startConcept({ brief: furnitureConceptBrief(sp), count: 1 });
              if (r.ok) open(r.data.run_id);
              return r.ok;
            }}
          />
        ))
      )}
      {changed ? <p role="status">{t('ws.furn.changed')}</p> : null}
    </section>
  );
}
