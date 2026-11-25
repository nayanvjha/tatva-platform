'use client';

/*
 * Concept strip (02-SCREEN-SPECS 4.3): the newest run's concepts first, earlier runs grouped under
 * their time. A concept still being made is a sunken placeholder with "Concept 2 is on its way" (no
 * percentage); one that could not be made says so. A `listbox` with roving focus and arrow keys;
 * selecting a concept shows it on the canvas. ARD 06: each made concept shows its name (cut to 32
 * characters) and a "Kept" or "Not kept" tag.
 */

import type { WorkspaceProject, WorkspaceRun } from '@tatva/contracts';
import { Check } from 'lucide-react';
import { useRef, type KeyboardEvent } from 'react';
import { fileSrc } from '@/components/wall-studio/paths';
import { t } from './workspace-copy';
import { askedConcepts, conceptName, isActiveRun, runsNewestFirst } from './workspace-model';
import styles from './workspace.module.css';

export interface StripItem {
  key: string;
  run: WorkspaceRun;
  index: number;
  outputId: string | null;
  fileId: string | null;
  kept: boolean;
  state: 'ready' | 'waiting' | 'failed' | 'held';
  label: string;
  /** ARD 13: `checking` while the image check has not approved it. */
  review?: 'checking' | 'held';
}

/** Every concept slot of the runs worth showing, newest run first. */
export function stripGroups(
  p: Pick<WorkspaceProject, 'runs'>,
): { run: WorkspaceRun; items: StripItem[] }[] {
  return runsNewestFirst(p)
    .filter((r) => r.concepts.length > 0 || isActiveRun(r))
    .map((run) => {
      const asked = askedConcepts(run);
      const items: StripItem[] = Array.from({ length: asked }, (_, i) => {
        const c = run.concepts[i];
        const n = i + 1;
        const state: StripItem['state'] =
          c?.review === 'held'
            ? 'held'
            : c?.file_id
              ? 'ready'
              : isActiveRun(run)
                ? 'waiting'
                : 'failed';
        return {
          key: `${run.run_id}-${i}`,
          run,
          index: i,
          outputId: c?.output_id ?? null,
          fileId: c?.file_id ?? null,
          kept: c?.kept ?? false,
          state,
          label: conceptName(c?.concept_label ?? null, n),
          ...(c?.review ? { review: c.review } : {}),
        };
      });
      return { run, items };
    });
}

export function ConceptStrip({
  project,
  selectedOutputId,
  onSelect,
}: {
  project: Pick<WorkspaceProject, 'runs'>;
  selectedOutputId: string | null;
  onSelect: (item: StripItem) => void;
}) {
  const groups = stripGroups(project);
  const flat = groups.flatMap((g) => g.items);
  const refs = useRef(new Map<string, HTMLLIElement>());
  if (flat.length === 0) return null;
  const selectable = flat.filter((i) => i.state === 'ready');
  const focusKey =
    selectable.find((i) => i.outputId === selectedOutputId)?.key ??
    selectable[0]?.key ??
    flat[0]!.key;

  const onKey = (e: KeyboardEvent<HTMLLIElement>, item: StripItem) => {
    const i = flat.findIndex((x) => x.key === item.key);
    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (item.state === 'ready') onSelect(item);
      return;
    }
    if (!step && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? flat.length - 1
          : (i + step + flat.length) % flat.length;
    const target = flat[next]!;
    refs.current.get(target.key)?.focus();
    if (target.state === 'ready') onSelect(target);
  };

  return (
    <div>
      {groups.map((g, gi) => (
        <div key={g.run.run_id}>
          <p className={styles.eyebrow}>
            {gi === 0
              ? t('ws.concepts.title')
              : new Date(g.run.created_at).toLocaleString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                  hour: 'numeric',
                  minute: '2-digit',
                })}
          </p>
          <ul
            className={styles.strip}
            role="listbox"
            aria-label={t('ws.concepts.title')}
            aria-orientation="horizontal"
          >
            {g.items.map((item) => {
              const selected = item.outputId !== null && item.outputId === selectedOutputId;
              return (
                <li
                  key={item.key}
                  ref={(el) => {
                    if (el) refs.current.set(item.key, el);
                    else refs.current.delete(item.key);
                  }}
                  role="option"
                  aria-selected={selected}
                  aria-disabled={item.state !== 'ready' || undefined}
                  tabIndex={item.key === focusKey ? 0 : -1}
                  className={styles.thumb}
                  data-state={item.state}
                  onClick={() => item.state === 'ready' && onSelect(item)}
                  onKeyDown={(e) => onKey(e, item)}
                >
                  {item.state === 'ready' && item.fileId ? (
                    // A private image through the API (cookie, signed redirect); never next/image.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className={styles.thumbImage} src={fileSrc(item.fileId, 'thumb')} alt="" />
                  ) : (
                    <span
                      className={styles.thumbWait}
                      data-held={item.state === 'held' || undefined}
                    >
                      {item.state === 'held'
                        ? t('ws.review.held')
                        : item.state === 'waiting'
                          ? t('ws.concepts.waiting', { n: item.index + 1 })
                          : t('ws.concepts.failed', { n: item.index + 1 })}
                    </span>
                  )}
                  <span className={styles.thumbLabel}>{item.label}</span>
                  {item.state === 'ready' ? (
                    item.kept ? (
                      <span className={`${styles.badge} ${styles.badgeCurrent}`} data-kept="true">
                        <Check size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                        {t('ws.canvas.kept')}
                      </span>
                    ) : (
                      <span className={styles.badge} data-kept="false">
                        {t('ws.canvas.not_kept')}
                      </span>
                    )
                  ) : null}
                  {selected ? (
                    <span className="visually-hidden">{t('ws.concepts.selected')}</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
