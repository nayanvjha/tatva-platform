'use client';

import type { CanvasDocument } from '@tatva/contracts';
import { EmptyState } from '@tatva/ui-web/states/EmptyState';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { signInFor } from '@/lib/member-shell';
import { createDocument, listDocuments } from './canvas-client';
import { CanvasProjectSelect, useCanvasProjects } from './CanvasProjectSelect';
import styles from './canvas.module.css';

/**
 * G-13: `/canvas`, the member's canvases with New canvas. W0.03: a new canvas is filed under the
 * project picked here (`?project=` preselects the one the member came from).
 */
export function CanvasList() {
  const router = useRouter();
  // Read once on the client; it only picks the default project after the list loads.
  const [current] = useState<string | null>(() =>
    typeof window === 'undefined'
      ? null
      : new URLSearchParams(window.location.search).get('project'),
  );
  const { projects, chosen, setChosen } = useCanvasProjects(current);
  const [docs, setDocs] = useState<CanvasDocument[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void listDocuments().then((r) => {
      if (r.ok) return setDocs(r.data.data);
      if (r.status === 401) return window.location.assign(signInFor('/canvas'));
      setFailed(true);
    });
  }, []);
  const create = async () => {
    if (!chosen) return;
    const r = await createDocument('Untitled canvas', chosen);
    if (r.ok) router.push(`/canvas/${r.data.id}`);
  };
  return (
    <main className={styles.state}>
      <h1 className="t-title-1">Canvas</h1>
      <div>
        <CanvasProjectSelect projects={projects} chosen={chosen} onChange={setChosen} />
        <button
          type="button"
          className={styles.primary}
          disabled={!chosen}
          onClick={() => void create()}
        >
          New canvas
        </button>
      </div>
      {failed ? <p role="alert">Something went wrong on our side.</p> : null}
      {docs === null && !failed ? (
        <p role="status" className={styles.muted}>
          Loading
        </p>
      ) : null}
      {docs?.length === 0 ? (
        <EmptyState icon="dashboard" title="No canvases yet" headingLevel={2}>
          Make a canvas to gather pictures, notes and ideas for a room.
        </EmptyState>
      ) : null}
      {docs?.length ? (
        <ul className={styles.list} data-testid="canvas-list">
          {docs.map((d) => (
            <li key={d.id}>
              <Link href={`/canvas/${d.id}`} className={styles.card}>
                <strong>{d.title}</strong>
                <span className={styles.muted}>
                  {d.kind === 'board_a4' ? 'From a board' : 'Canvas'} · {d.element_count}{' '}
                  {d.element_count === 1 ? 'item' : 'items'}
                  {d.role === 'owner'
                    ? ''
                    : ` · ${d.role === 'editor' ? 'Can edit' : d.role === 'commenter' ? 'Can comment' : 'Can view'}`}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </main>
  );
}
