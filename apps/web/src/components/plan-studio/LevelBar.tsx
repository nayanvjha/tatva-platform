'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  levelDeletion,
  levelHeight,
  levelLabel,
  levelsByElevation,
  nextPlanId,
  type PlanCommand,
  suggestLevelName,
} from '@tatva/design';
import { useEffect, useRef, useState } from 'react';
import { Modal } from './Modal';
import styles from './studio.module.css';

/**
 * DS-015 sub-tasks 12 to 14: the floor switcher above the canvas, with Add floor, Delete floor and
 * the "Show floor below" toggle. The active floor is editor state, never saved in the plan.
 */
export function LevelBar({
  doc,
  active,
  onActive,
  run,
  showGhost,
  onShowGhost,
}: {
  doc: PlanScene;
  active: string;
  onActive: (levelId: string) => void;
  run: (c: PlanCommand | PlanCommand[]) => void;
  showGhost: boolean;
  onShowGhost: (on: boolean) => void;
}) {
  const levels = levelsByElevation(doc);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const activeLevel = levels.find((l) => l.id === active) ?? levels[0]!;
  return (
    <div className={styles.levelBar}>
      <span className={styles.seg} role="group" aria-label="Floors">
        {/* Top floor first, as floors read on a section. */}
        {[...levels].reverse().map((l) => (
          <button
            key={l.id}
            type="button"
            className={`${styles.btn} ${l.id === active ? styles.active : ''}`}
            aria-current={l.id === active ? 'true' : undefined}
            aria-pressed={l.id === active}
            onClick={() => onActive(l.id)}
            title="Page Up and Page Down switch floors"
          >
            {levelLabel(l)}
          </button>
        ))}
      </span>
      <button type="button" className={styles.btn} onClick={() => setAdding(true)}>
        Add floor
      </button>
      <button
        type="button"
        className={`${styles.btn} ${levels.length < 2 ? styles.unavailable : ''}`}
        aria-disabled={levels.length < 2 ? 'true' : undefined}
        onClick={() =>
          levels.length < 2 ? setNote('A plan needs at least one floor.') : setDeleting(true)
        }
      >
        Delete floor
      </button>
      {levels.length > 1 ? (
        <label className={styles.levelToggle}>
          <input
            type="checkbox"
            checked={showGhost}
            onChange={(e) => onShowGhost(e.target.checked)}
          />
          Show floor below
        </label>
      ) : null}
      {note ? (
        <span className={styles.caption} role="status">
          {note}
        </span>
      ) : null}
      <AddFloorDialog
        open={adding}
        doc={doc}
        from={activeLevel.id}
        onClose={() => setAdding(false)}
        onAdd={(c, id) => {
          run(c);
          setAdding(false);
          onActive(id);
        }}
      />
      <DeleteFloorDialog
        open={deleting}
        doc={doc}
        levelId={activeLevel.id}
        onClose={() => setDeleting(false)}
        onDelete={(c) => {
          run(c);
          setDeleting(false);
          const below = levels.filter((l) => l.id !== activeLevel.id)[0];
          if (below) onActive(below.id);
        }}
      />
    </div>
  );
}

function AddFloorDialog({
  open,
  doc,
  from,
  onClose,
  onAdd,
}: {
  open: boolean;
  doc: PlanScene;
  from: string;
  onClose: () => void;
  onAdd: (c: PlanCommand, id: string) => void;
}) {
  const [name, setName] = useState('');
  const [height, setHeight] = useState('');
  const [copy, setCopy] = useState<'none' | 'outline' | 'all'>('outline');
  const [copyFrom, setCopyFrom] = useState(from);
  const [error, setError] = useState<string | null>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      const top = levelsByElevation(doc).at(-1)!;
      setName(suggestLevelName(doc));
      setHeight(String(levelHeight(doc, top)));
      setCopy('outline');
      setCopyFrom(from);
      setError(null);
    }
    wasOpen.current = open;
  }, [open, doc, from]);
  const submit = () => {
    const h = Number(height);
    if (!name.trim()) return setError('Give the floor a name.');
    if (!Number.isFinite(h) || h < 2_000 || h > 6_000)
      return setError('A floor height must be 2,000 to 6,000 mm.');
    const id = nextPlanId(doc, 'l');
    onAdd(
      {
        type: 'add_level',
        id,
        name,
        height_mm: Math.round(h),
        copy,
        ...(copy === 'none' ? {} : { copy_from: copyFrom }),
      },
      id,
    );
  };
  return (
    <Modal open={open} onClose={onClose} title="Add a floor">
      <form
        className={styles.field}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className={styles.field}>
          <span>Name</span>
          <input
            className={styles.input}
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className={styles.field}>
          <span>Floor height in mm (floor to the floor above)</span>
          <input
            className={styles.input}
            value={height}
            inputMode="numeric"
            onChange={(e) => setHeight(e.target.value)}
          />
        </label>
        <p className={styles.caption}>
          It goes on top of the highest floor. Heights come from you; Tatva does not guess them.
        </p>
        <label className={styles.field}>
          <span>Start with</span>
          <select
            className={styles.select}
            value={copy}
            onChange={(e) => setCopy(e.target.value as 'none' | 'outline' | 'all')}
          >
            <option value="none">An empty floor</option>
            <option value="outline">The outer walls of another floor</option>
            <option value="all">Everything on another floor</option>
          </select>
        </label>
        {copy !== 'none' ? (
          <label className={styles.field}>
            <span>Copy from</span>
            <select
              className={styles.select}
              value={copyFrom}
              onChange={(e) => setCopyFrom(e.target.value)}
            >
              {levelsByElevation(doc).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {error ? <p className={styles.error}>{error}</p> : null}
        <div className={styles.row}>
          <button type="submit" className={styles.btnPrimary}>
            Add floor
          </button>
          <button type="button" className={styles.btn} onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteFloorDialog({
  open,
  doc,
  levelId,
  onClose,
  onDelete,
}: {
  open: boolean;
  doc: PlanScene;
  levelId: string;
  onClose: () => void;
  onDelete: (c: PlanCommand) => void;
}) {
  const level = doc.levels.find((l) => l.id === levelId);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) requestAnimationFrame(() => cancel.current?.focus());
  }, [open]);
  if (!level) return null;
  const d = levelDeletion(doc, levelId);
  const parts = [
    d.walls ? `${d.walls} wall${d.walls === 1 ? '' : 's'}` : null,
    d.rooms ? `${d.rooms} room${d.rooms === 1 ? '' : 's'}` : null,
    d.openings ? `${d.openings} door${d.openings === 1 ? '' : 's'} and windows` : null,
    d.columns ? `${d.columns} column${d.columns === 1 ? '' : 's'}` : null,
    d.stairs ? `${d.stairs} stair${d.stairs === 1 ? '' : 's'}` : null,
    d.voids ? `${d.voids} floor opening${d.voids === 1 ? '' : 's'}` : null,
  ].filter(Boolean);
  return (
    <Modal open={open} onClose={onClose} title={`Delete the ${level.name}?`}>
      <p className={styles.muted}>
        {parts.length
          ? `This also removes ${parts.join(', ')}. Undo brings them back.`
          : 'The floor is empty. Undo brings it back.'}
      </p>
      <div className={styles.row}>
        <button ref={cancel} type="button" className={styles.btnPrimary} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className={styles.btn}
          onClick={() => onDelete({ type: 'delete_level', id: levelId, cascade: d.stairs > 0 })}
        >
          Delete floor
        </button>
      </div>
    </Modal>
  );
}
