'use client';

import Link from 'next/link';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { z } from 'zod';
import { itemPath } from './paths';
import { WEB_PRODUCTS_COPY as C } from './copy';
import styles from './products.module.css';

/**
 * EC-P-01 "Recently viewed" (D-EC-0608): kept only in this browser (no account, no server record),
 * at most eight products. Storage can be missing or blocked; then the row is simply not shown.
 */
export const RECENT_KEY = 'tatva.products.recent';
const MAX = 8;

export interface RecentProduct {
  id: string;
  name: string;
  brand: string;
}

const RecentList = z
  .array(
    z.object({
      id: z.string().regex(/^[0-9a-f-]{36}$/i),
      name: z.string().max(200),
      brand: z.string().max(200),
    }),
  )
  .catch([]);

export function parseRecent(raw: string | null | undefined): RecentProduct[] {
  if (!raw) return [];
  try {
    return RecentList.parse(JSON.parse(raw)).slice(0, MAX);
  } catch {
    return [];
  }
}

export function readRecent(store: Pick<Storage, 'getItem'> | undefined): RecentProduct[] {
  try {
    return parseRecent(store?.getItem(RECENT_KEY));
  } catch {
    return [];
  }
}

export function remember(
  store: Pick<Storage, 'getItem' | 'setItem'> | undefined,
  p: RecentProduct,
): void {
  try {
    const next = [p, ...readRecent(store).filter((x) => x.id !== p.id)].slice(0, MAX);
    store?.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Private window or blocked storage: nothing to remember.
  }
}

const browserStore = () => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

/** On a product page: adds it to this browser's recent list. Renders nothing. */
export function RememberViewed(p: RecentProduct) {
  useEffect(() => {
    remember(browserStore(), { id: p.id, name: p.name, brand: p.brand });
  }, [p.id, p.name, p.brand]);
  return null;
}

const noSubscribe = () => () => undefined;
const rawRecent = () => {
  try {
    return browserStore()?.getItem(RECENT_KEY) ?? null;
  } catch {
    return null;
  }
};

/** On the products home: the recent list, or nothing when it is empty (and on the server). */
export function RecentlyViewed() {
  const raw = useSyncExternalStore(noSubscribe, rawRecent, () => null);
  const items = useMemo(() => parseRecent(raw), [raw]);
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="recent" className={styles.section}>
      <h2 id="recent" className="t-title-2">
        {C.recent}
      </h2>
      <ul className={styles.textList}>
        {items.map((i) => (
          <li key={i.id}>
            <Link href={itemPath(i.id)}>{i.name}</Link>{' '}
            <span className={styles.meta}>{i.brand}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
