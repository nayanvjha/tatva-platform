'use client';

import {
  ProjectAssetList,
  type ProjectAsset,
  type ProjectAssetKind,
  type ProjectAssetSource,
} from '@tatva/contracts';
import { buttonClass } from '@tatva/ui-web';
import { EmptyState } from '@tatva/ui-web/states/EmptyState';
import { useCallback, useEffect, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import { signInFor } from '@/lib/member-shell';
import { assetQuery, type AssetFilters, SOURCE_LABEL } from '@/lib/project-spine';
import { AssetGrid, KindChips } from './AssetGrid';
import styles from './spine.module.css';

type Status = 'loading' | 'ready' | 'failed';

/**
 * G-10: `/library` with the project spine on. Every item across the projects the member can view,
 * filtered by kind (chips from the counts), source and "Made with Tatva AI". The filters live in the
 * address so Back restores them.
 */
export function SpineLibrary({ initial }: { initial: AssetFilters }) {
  const [f, setF] = useState<AssetFilters>(initial);
  const [assets, setAssets] = useState<ProjectAsset[]>([]);
  const [counts, setCounts] = useState<Partial<Record<ProjectAssetKind, number>>>({});
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('loading');

  const load = useCallback(
    (after: string | null) =>
      memberFetch(`/me/library?${assetQuery(f, after)}`, ProjectAssetList).then((r) => {
        if (r.status === 401) return window.location.assign(signInFor('/library'));
        if (!r.ok) return setStatus('failed');
        setAssets((x) => (after ? [...x, ...r.data.data] : r.data.data));
        setCounts(r.data.counts);
        setCursor(r.data.next_cursor);
        setStatus('ready');
      }),
    [f],
  );
  useEffect(() => {
    void load(null);
  }, [load]);

  const apply = (next: AssetFilters) => {
    setF(next);
    const q = new URLSearchParams(assetQuery(next, null));
    q.delete('limit');
    window.history.replaceState(null, '', q.size ? `/library?${q}` : '/library');
  };

  const filtered = Boolean(f.kind || f.source || f.made_with_ai);
  return (
    <section className={styles.page} aria-labelledby="library-title">
      <h1 id="library-title" className="t-title-1">
        Library
      </h1>
      <KindChips counts={counts} current={f.kind} onPick={(kind) => apply({ ...f, kind })} />
      <div className={styles.form}>
        <label>
          Where it came from
          <select
            value={f.source ?? ''}
            onChange={(e) =>
              apply({
                ...f,
                source: (e.target.value || undefined) as ProjectAssetSource | undefined,
              })
            }
          >
            <option value="">Anywhere</option>
            {(Object.keys(SOURCE_LABEL) as ProjectAssetSource[]).map((s) => (
              <option key={s} value={s}>
                {SOURCE_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={styles.chip}
          aria-pressed={f.made_with_ai === true}
          onClick={() => apply({ ...f, made_with_ai: f.made_with_ai ? undefined : true })}
        >
          Made with Tatva AI
        </button>
      </div>
      {status === 'loading' ? (
        <p role="status" className={styles.muted}>
          Loading
        </p>
      ) : status === 'failed' ? (
        <div role="alert">
          <p>Something went wrong on our side.</p>
          <button
            type="button"
            className={buttonClass('secondary', 'md')}
            onClick={() => void load(null)}
          >
            Try again
          </button>
        </div>
      ) : assets.length === 0 ? (
        filtered ? (
          <EmptyState icon="filters" title="Nothing matches these filters" headingLevel={2}>
            <button
              type="button"
              className={buttonClass('secondary', 'md')}
              onClick={() => apply({})}
            >
              Clear filters
            </button>
          </EmptyState>
        ) : (
          <EmptyState icon="library" title="Your library is empty" headingLevel={2}>
            Pictures, plans and files from your projects will collect here.
          </EmptyState>
        )
      ) : (
        <AssetGrid assets={assets} label="Everything in your projects" />
      )}
      {cursor ? (
        <button
          type="button"
          className={buttonClass('secondary', 'md')}
          onClick={() => void load(cursor)}
        >
          Show more
        </button>
      ) : null}
    </section>
  );
}
