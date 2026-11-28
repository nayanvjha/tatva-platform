'use client';

import type { CanvasImport, CanvasImportCandidate, CanvasImportTab } from '@tatva/contracts';
import { useEffect, useState } from 'react';
import { webEvent } from '@/lib/web-events';
import { fileSrc } from '@/components/wall-studio/paths';
import { importCandidates, readPlan, uploadCanvasAsset } from './canvas-client';
import { planSnapshotPng } from './plan-snapshot';
import styles from './canvas.module.css';

/**
 * G-14 (09_CANVAS section 5): the import panel. Uploads and project assets come with the canvas; the
 * other tabs need `canvas_interior_tools`. Each tab lists only what the caller may place (the server
 * applies the rights table); picking an item places it at the middle of the view as one undoable step.
 * Catalogue products carry no price. Pictures from collections keep their credit.
 */
export const TAB_WORDS: Record<CanvasImportTab, string> = {
  collections: 'Collections',
  studio: 'Studio',
  uploads: 'Uploads',
  catalogue: 'Catalogue',
  plans: 'Plans',
  project_assets: 'Project assets',
  boards: 'Boards',
};

export function importTabs(interior: boolean, inProject: boolean): CanvasImportTab[] {
  const base: CanvasImportTab[] = ['uploads', ...(inProject ? (['project_assets'] as const) : [])];
  return interior ? ['collections', 'studio', ...base, 'catalogue', 'plans', 'boards'] : base;
}

/** The import body for a candidate (plans are drawn and uploaded first, so they take a file). */
export function importBody(
  c: CanvasImportCandidate,
  at: { x: number; y: number },
  planFile?: string,
): CanvasImport | null {
  switch (c.source) {
    case 'upload':
      return { source: 'file', file_id: c.id, ...at };
    case 'project_asset':
      return { source: 'project_asset', asset_id: c.id, ...at };
    case 'collection_item':
      return { source: 'collection_item', item_id: c.id, ...at };
    case 'redesign_version':
      return { source: 'redesign_version', version_id: c.id, ...at };
    case 'board_item':
      return { source: 'board_item', item_id: c.id, ...at };
    case 'catalogue_product':
      return { source: 'catalogue_product', product_id: c.id, ...at };
    case 'catalogue_finish':
      return { source: 'catalogue_finish', finish_id: c.id, ...at };
    case 'plan':
      return planFile ? { source: 'plan_snapshot', plan_id: c.id, file_id: planFile, ...at } : null;
  }
}

/** Thumbnails only for the member's own pictures (the file route serves its owner); others list by name. */
const ownThumb = (c: CanvasImportCandidate) =>
  !!c.file_id && (c.source === 'upload' || c.source === 'redesign_version');

export function ImportPanel({
  docId,
  interior,
  inProject,
  where,
  place,
  onClose,
}: {
  docId: string;
  interior: boolean;
  inProject: boolean;
  where: () => { x: number; y: number };
  place: (body: CanvasImport) => Promise<boolean>;
  onClose: () => void;
}) {
  const tabs = importTabs(interior, inProject);
  const [tab, setTab] = useState<CanvasImportTab>(tabs[0]!);
  const [items, setItems] = useState<CanvasImportCandidate[] | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    let live = true;
    void importCandidates(docId, tab).then((r) => {
      if (!live) return;
      setItems(r.ok ? r.data.data : []);
      if (!r.ok) setNote('This list could not load. Try again.');
    });
    return () => {
      live = false;
      setItems(null);
      setNote('');
    };
  }, [docId, tab]);

  const pick = async (c: CanvasImportCandidate) => {
    let planFile: string | undefined;
    if (c.source === 'plan') {
      setNote('Drawing the plan');
      const plan = await readPlan(c.id);
      const png = plan.ok ? await planSnapshotPng(plan.data.scene) : null;
      planFile = png ? ((await uploadCanvasAsset(png)) ?? undefined) : undefined;
      if (!planFile) return setNote('The plan could not be added. Try again.');
    }
    const body = importBody(c, where(), planFile);
    if (!body) return;
    const ok = await place(body);
    setNote(
      ok
        ? `${c.title || TAB_WORDS[tab]} added.`
        : 'That could not be added. It may no longer be available.',
    );
    if (ok) webEvent('canvas_import_used', { tab });
  };

  return (
    <aside className={styles.outline} aria-label="Add to canvas" data-testid="import-panel">
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>Add</h2>
        <button type="button" className={styles.textButton} onClick={onClose}>
          Close
        </button>
      </div>
      <div role="tablist" aria-label="Sources" className={styles.tabs}>
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            className={styles.tab}
            onClick={() => setTab(t)}
          >
            {TAB_WORDS[t]}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={TAB_WORDS[tab]}>
        {items === null ? <p className={styles.muted}>Loading</p> : null}
        {items?.length === 0 ? (
          <p className={styles.muted}>Nothing to add from {TAB_WORDS[tab]} yet.</p>
        ) : null}
        <ul className={styles.importGrid}>
          {(items ?? []).map((c) => (
            <li key={`${c.source}:${c.id}`}>
              <button
                type="button"
                className={styles.importItem}
                onClick={() => void pick(c)}
                data-source={c.source}
              >
                {c.hex ? (
                  <span className={styles.chip} style={{ background: c.hex }} aria-hidden="true" />
                ) : null}
                {ownThumb(c) ? (
                  // eslint-disable-next-line @next/next/no-img-element -- the member's own private picture, signed per request
                  <img src={fileSrc(c.file_id!, 'thumb')} alt="" className={styles.importThumb} />
                ) : null}
                <span>{c.title || TAB_WORDS[tab]}</span>
                {c.credit ? (
                  <span className={styles.muted}>
                    {c.source === 'catalogue_finish' ? c.credit : `Credit: ${c.credit}`}
                  </span>
                ) : null}
                {c.made_with_ai ? <span className={styles.muted}>Made with Tatva AI</span> : null}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <p className={styles.muted} role="status">
        {note}
      </p>
    </aside>
  );
}
