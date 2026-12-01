'use client';

/*
 * AI3-06: "What Tatva remembers" on the web, the same behaviour as the phone list: the lines the
 * member asked Tatva AI to remember in this project ("remember this" in the chat), each with
 * Remove. Hidden while the switch is off (the list answers 404) or when there is nothing yet. Also
 * the reply's engine figures, each tagged "Estimate" or "Measured". Existing tokens only.
 */

import type { ChatFigure, ProjectMemoryItem } from '@tatva/contracts';
import { useCallback, useEffect, useState } from 'react';
import type { MemberResult } from '@/lib/member-api';
import { deleteMemory, listMemory } from './workspace-client';
import { t } from './workspace-copy';
import styles from './workspace.module.css';

export interface MemoryState {
  items: ProjectMemoryItem[];
  /** False while the switch is off or the list could not be read: nothing is shown. */
  on: boolean;
  removing: string | null;
  failed: boolean;
  remove: (memoryId: string) => Promise<void>;
}

export interface MemoryApi {
  list: (projectId: string) => Promise<MemberResult<{ items: ProjectMemoryItem[] }>>;
  remove: (projectId: string, memoryId: string) => Promise<MemberResult<unknown>>;
}

const defaultApi: MemoryApi = {
  list: (id) => listMemory(id),
  remove: (id, memoryId) => deleteMemory(id, memoryId),
};

/** Reads the list, again whenever `refreshKey` changes (the newest turn id). */
export function useProjectMemory(
  projectId: string,
  refreshKey: string | number,
  api: MemoryApi = defaultApi,
): MemoryState {
  const [items, setItems] = useState<ProjectMemoryItem[]>([]);
  const [on, setOn] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  // A 404 means the switch is off: no more reads for this project.
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (gone) return;
    let live = true;
    void api.list(projectId).then((r) => {
      if (!live) return;
      setOn(r.ok);
      setItems(r.ok ? r.data.items : []);
      if (!r.ok && r.status === 404) setGone(true);
    });
    return () => {
      live = false;
    };
  }, [api, gone, projectId, refreshKey]);

  const remove = useCallback(
    async (memoryId: string) => {
      setRemoving(memoryId);
      setFailed(false);
      const r = await api.remove(projectId, memoryId);
      setRemoving(null);
      if (r.ok || r.status === 404) setItems((now) => now.filter((i) => i.id !== memoryId));
      else setFailed(true);
    },
    [api, projectId],
  );

  return { items, on, removing, failed, remove };
}

export function MemoryList({ memory }: { memory: MemoryState }) {
  if (!memory.on || memory.items.length === 0) return null;
  return (
    <section className={styles.memoryBox} aria-label={t('ws.memory.title')} data-memory="">
      <p className={styles.label}>{t('ws.memory.title')}</p>
      <p className={styles.meta}>{t('ws.memory.note')}</p>
      <ul className={styles.memoryList}>
        {memory.items.map((item) => (
          <li key={item.id} className={styles.figureRow} data-memory-item="">
            <span className={styles.chatText}>{item.text}</span>
            <button
              type="button"
              className={styles.linkButton}
              aria-label={t('ws.memory.remove_label', { text: item.text })}
              disabled={memory.removing !== null}
              onClick={() => void memory.remove(item.id)}
            >
              {t('ws.memory.remove')}
            </button>
          </li>
        ))}
      </ul>
      {memory.failed ? (
        <p className={styles.error} role="alert">
          {t('ws.memory.remove_failed')}
        </p>
      ) : null}
    </section>
  );
}

/** "600 mm", "12.5 m²": the engine's value and unit as the reply writes it. */
export function figureValue(f: Pick<ChatFigure, 'value' | 'unit'>): string {
  const v = Number.isInteger(f.value) ? f.value : Math.round(f.value * 100) / 100;
  const unit = { mm: ' mm', m: ' m', m2: ' m²', nos: '', pct: '%' }[f.unit];
  return `${v.toLocaleString('en-IN')}${unit}`;
}

/** AI3-06: the reply's engine figures, each with its "Estimate" or "Measured" tag. */
export function FigureList({ figures }: { figures: readonly ChatFigure[] }) {
  if (!figures.length) return null;
  return (
    <div className={styles.chatFigures} data-chat-figures="">
      <p className={styles.label}>{t('ws.chat.figures')}</p>
      <ul className={styles.memoryList}>
        {figures.map((f) => (
          <li key={f.ref} className={styles.figureRow} data-figure-basis={f.basis}>
            <span>{t('ws.chat.figure_line', { label: f.label, value: figureValue(f) })}</span>
            <span className={styles.badge}>
              {f.basis === 'measured' ? t('ws.chat.figure_measured') : t('ws.chat.figure_estimate')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
