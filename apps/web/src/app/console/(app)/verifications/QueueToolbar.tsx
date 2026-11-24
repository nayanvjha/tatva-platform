'use client';

import { VERIFICATION_LIMITS } from '@tatva/contracts';
import { Clock, Search, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ButtonLink } from '@/components/ui/Button';
import display from '@tatva/ui-web/ui/display.module.css';
import { useOnline } from '@/components/ui/useOnline';
import {
  clearHref,
  isFiltered,
  KIND_OPTIONS,
  QUEUE_COPY,
  queueHref,
  type QueueKind,
  type QueueParams,
} from '@/lib/verification-queue';
import styles from './queue.module.css';

export const SEARCH_ID = 'verification-search';
const PAUSE_MS = 300;

/**
 * The ADM-03 toolbar: the search (applies after a 300 ms pause or on Enter; shorter than two
 * characters is no search), "Kind" and the "Past 24 hours" chip, then "Clear filters" while any
 * of them is set. Every change replaces the address, so the URL stays the state. Offline every
 * control is disabled (admin shell 38.3).
 */
export function QueueToolbar({ params }: { params: QueueParams }) {
  const router = useRouter();
  const online = useOnline();
  const [text, setText] = useState(params.q ?? '');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [shownQ, setShownQ] = useState(params.q);
  if (shownQ !== params.q) {
    setShownQ(params.q);
    setText(params.q ?? '');
  }

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  function apply(value: string) {
    if (timer.current) clearTimeout(timer.current);
    const q = value.trim();
    if (q.length > 0 && q.length < VERIFICATION_LIMITS.search_min) return;
    const next = q || undefined;
    if (next === params.q) return;
    router.replace(queueHref(params, { q: next, page: 1 }));
  }

  return (
    <div className={styles.toolbar}>
      <form
        role="search"
        className={display.search}
        onSubmit={(e) => {
          e.preventDefault();
          apply(text);
        }}
      >
        <label htmlFor={SEARCH_ID} className="visually-hidden">
          {QUEUE_COPY.search}
        </label>
        <Search size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
        <input
          id={SEARCH_ID}
          type="search"
          className={display.searchInput}
          value={text}
          placeholder={QUEUE_COPY.search}
          autoComplete="off"
          maxLength={80}
          disabled={!online}
          onChange={(e) => {
            const v = e.target.value;
            setText(v);
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => apply(v), PAUSE_MS);
          }}
        />
        {text ? (
          <button
            type="button"
            className={display.searchClear}
            aria-label="Clear search"
            disabled={!online}
            onClick={() => {
              setText('');
              apply('');
            }}
          >
            <X size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
          </button>
        ) : null}
      </form>
      <label className={styles.kind}>
        <select
          value={params.kind ?? ''}
          disabled={!online}
          aria-label="Kind"
          onChange={(e) =>
            router.replace(
              queueHref(params, { kind: (e.target.value || undefined) as QueueKind, page: 1 }),
            )
          }
        >
          {KIND_OPTIONS.map((o) => (
            <option key={o.label} value={o.value}>
              {`Kind: ${o.label}`}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className={styles.chip}
        aria-pressed={params.late}
        disabled={!online}
        onClick={() => router.replace(queueHref(params, { late: !params.late, page: 1 }))}
      >
        <Clock size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
        Past 24 hours
      </button>
      {isFiltered(params) ? (
        <ButtonLink href={clearHref(params)} size="sm" variant="tertiary" disabled={!online}>
          Clear filters
        </ButtonLink>
      ) : null}
    </div>
  );
}
