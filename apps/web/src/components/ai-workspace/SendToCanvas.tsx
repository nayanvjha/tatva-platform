'use client';

import type { CanvasDocument, RedesignVersion } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { createDocument, importInto, listDocuments } from '@/components/canvas/canvas-client';
import { CanvasProjectSelect, useCanvasProjects } from '@/components/canvas/CanvasProjectSelect';
import { webEvent } from '@/lib/web-events';
import styles from './workspace.module.css';

/**
 * G-14 (09_CANVAS section 6): "Send to Canvas" from a Studio version. The member picks a new canvas or
 * one they can edit; the version is placed there (it keeps its "Made with Tatva AI" label and a link back
 * through "Edit in Studio") and the canvas opens.
 */
export function SendToCanvas({ version }: { version: RedesignVersion }) {
  const router = useRouter();
  const [docs, setDocs] = useState<CanvasDocument[] | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  // W0.03: a new canvas is filed under a project the member picks.
  const { projects, chosen, setChosen } = useCanvasProjects(null);

  const open = async () => {
    const r = await listDocuments();
    setDocs(r.ok ? r.data.data.filter((d) => d.role === 'owner' || d.role === 'editor') : []);
  };

  const send = async (target: CanvasDocument | 'new') => {
    setBusy(true);
    let docId = target === 'new' ? null : target.id;
    if (target === 'new') {
      if (!chosen) {
        setBusy(false);
        return setNote('Pick a project for the new canvas first.');
      }
      const made = await createDocument(`Studio version ${version.number}`, chosen);
      docId = made.ok ? made.data.id : null;
    }
    const placed = docId
      ? await importInto(docId, { source: 'redesign_version', version_id: version.id, x: 0, y: 0 })
      : null;
    setBusy(false);
    if (!docId || !placed?.ok) return setNote('This version could not be sent. Try again.');
    webEvent('studio_sent_to_canvas', { target: target === 'new' ? 'new' : 'existing' });
    router.push(`/canvas/${encodeURIComponent(docId)}`);
  };

  if (!docs)
    return (
      <button
        type="button"
        className={styles.iconButton}
        onClick={() => void open()}
        data-tool="send_to_canvas"
      >
        Send to Canvas
      </button>
    );
  return (
    <div role="group" aria-label="Send to Canvas" className={styles.resultBar}>
      <CanvasProjectSelect projects={projects} chosen={chosen} onChange={setChosen} />
      <button
        type="button"
        className={styles.iconButton}
        disabled={busy || !chosen}
        onClick={() => void send('new')}
      >
        New canvas
      </button>
      {docs.slice(0, 8).map((d) => (
        <button
          key={d.id}
          type="button"
          className={styles.iconButton}
          disabled={busy}
          onClick={() => void send(d)}
        >
          {d.title}
        </button>
      ))}
      <button type="button" className={styles.iconButton} onClick={() => setDocs(null)}>
        Cancel
      </button>
      <span role="status" className={styles.help}>
        {note}
      </span>
    </div>
  );
}
