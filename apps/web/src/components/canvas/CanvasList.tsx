'use client';

import type { CanvasDocument, MoodboardBoardStub } from '@tatva/contracts';
import { EmptyState } from '@tatva/ui-web/states/EmptyState';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { signInFor } from '@/lib/member-shell';
import { createDocument, listDocuments, listMoodboards, moodboardFromBoard } from './canvas-client';
import { CanvasProjectSelect, useCanvasProjects } from './CanvasProjectSelect';
import styles from './canvas.module.css';

/** MB-01 (`mvx_moodboard_entry`): member-visible words say "moodboard", never "canvas". */
const WORDS = {
  canvas: {
    title: 'Canvas',
    create: 'New canvas',
    untitled: 'Untitled canvas',
    kind: 'Canvas',
    emptyTitle: 'No canvases yet',
    emptyBody: 'Make a canvas to gather pictures, notes and ideas for a room.',
  },
  moodboard: {
    title: 'Moodboards',
    create: 'New blank moodboard',
    untitled: 'Untitled moodboard',
    kind: 'Moodboard',
    emptyTitle: 'No moodboards yet',
    emptyBody: 'Start with a blank page or a template, or open a board you saved.',
  },
} as const;

/**
 * G-13: `/canvas`, the member's canvases with New canvas. W0.03: a new canvas is filed under the
 * project picked here (`?project=` preselects the one the member came from). MB-01: with
 * `moodboard` the page is "Moodboards", and the member's old boards are listed beside them and
 * become moodboards when opened.
 */
export function CanvasList({
  templates = false,
  moodboard = false,
}: {
  templates?: boolean;
  moodboard?: boolean;
}) {
  const w = moodboard ? WORDS.moodboard : WORDS.canvas;
  const router = useRouter();
  // Read once on the client; it only picks the default project after the list loads.
  const [current] = useState<string | null>(() =>
    typeof window === 'undefined'
      ? null
      : new URLSearchParams(window.location.search).get('project'),
  );
  const { projects, chosen, setChosen } = useCanvasProjects(current);
  const [docs, setDocs] = useState<CanvasDocument[] | null>(null);
  const [boards, setBoards] = useState<MoodboardBoardStub[]>([]);
  const [opening, setOpening] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const load = moodboard
      ? listMoodboards().then((r) => {
          if (r.ok) setBoards(r.data.board_stubs ?? []);
          return r;
        })
      : listDocuments();
    void load.then((r) => {
      if (r.ok) return setDocs(r.data.data);
      if (r.status === 401) return window.location.assign(signInFor('/canvas'));
      setFailed(true);
    });
  }, [moodboard]);
  const create = async () => {
    if (!chosen) return;
    const r = await createDocument(w.untitled, chosen);
    if (r.ok) router.push(`/canvas/${r.data.id}`);
  };
  const openBoard = async (boardId: string) => {
    if (opening) return;
    setOpening(boardId);
    const r = await moodboardFromBoard(boardId);
    setOpening(null);
    if (r.ok) router.push(`/canvas/${r.data.document_id}`);
    else setFailed(true);
  };
  return (
    <main className={styles.state}>
      <h1 className="t-title-1">{w.title}</h1>
      <div>
        <CanvasProjectSelect projects={projects} chosen={chosen} onChange={setChosen} />
        <button
          type="button"
          className={styles.primary}
          disabled={!chosen}
          onClick={() => void create()}
        >
          {w.create}
        </button>
        {templates ? (
          <Link
            href={`/canvas/templates${chosen ? `?project=${chosen}` : ''}`}
            className={styles.back}
            data-testid="canvas-from-template"
          >
            Start from a template
          </Link>
        ) : null}
      </div>
      {failed ? <p role="alert">Something went wrong on our side.</p> : null}
      {docs === null && !failed ? (
        <p role="status" className={styles.muted}>
          Loading
        </p>
      ) : null}
      {docs?.length === 0 && boards.length === 0 ? (
        <EmptyState icon="dashboard" title={w.emptyTitle} headingLevel={2}>
          {w.emptyBody}
        </EmptyState>
      ) : null}
      {docs?.length ? (
        <ul className={styles.list} data-testid="canvas-list">
          {docs.map((d) => (
            <li key={d.id}>
              <Link href={`/canvas/${d.id}`} className={styles.card}>
                <strong>{d.title}</strong>
                <span className={styles.muted}>
                  {d.kind === 'board_a4' ? 'From a board' : w.kind} · {d.element_count}{' '}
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
      {moodboard && boards.length ? (
        <>
          <h2 className="t-title-3">Your boards</h2>
          <p className={styles.muted}>
            Open one to lay it out as a moodboard. The board stays as it is.
          </p>
          <ul className={styles.list} data-testid="moodboard-boards">
            {boards.map((b) => (
              <li key={b.board_id}>
                <button
                  type="button"
                  className={styles.card}
                  disabled={opening !== null}
                  aria-busy={opening === b.board_id}
                  onClick={() => void openBoard(b.board_id)}
                >
                  <strong>{b.title}</strong>
                  <span className={styles.muted}>
                    {opening === b.board_id
                      ? 'Preparing your moodboard'
                      : `Board · ${b.item_count} ${b.item_count === 1 ? 'item' : 'items'}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </main>
  );
}
