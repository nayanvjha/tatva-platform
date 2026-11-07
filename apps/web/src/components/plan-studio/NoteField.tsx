'use client';

import type { PlanAnnotation } from '@tatva/contracts';
import { NOTE_TEXT_MAX } from '@tatva/design';
import { useEffect, useId, useRef, useState } from 'react';
import styles from './studio.module.css';

/** A note being written or edited on the canvas (DS-029). */
export interface NoteDraft {
  /** The note being edited; null for a new one. */
  id: string | null;
  at: { x: number; y: number };
  text: string;
  size: PlanAnnotation['size'];
  rotation: 0 | 90;
  /** What a new note would be attached to, and its name. */
  target: { id: string; name: string } | null;
  attach: boolean;
}

export const SIZE_LABEL: Record<PlanAnnotation['size'], string> = {
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
};

/**
 * The inline note field: Enter saves, Escape cancels. Plain text only, up to the contract's
 * 200 characters; the field stops there and says so.
 */
export function NoteField({
  draft,
  onSave,
  onCancel,
}: {
  draft: NoteDraft;
  onSave: (d: NoteDraft) => void;
  onCancel: () => void;
}) {
  const [d, setD] = useState(draft);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => {
    input.current?.focus();
  }, []);
  const full = d.text.length >= NOTE_TEXT_MAX;
  return (
    <form
      className={styles.noteField}
      aria-label={draft.id ? 'Edit note' : 'New note'}
      onSubmit={(e) => {
        e.preventDefault();
        if (d.text.trim()) onSave(d);
      }}
    >
      <label className={styles.field} htmlFor={`${id}-text`}>
        <span>{draft.id ? 'Edit note' : 'Note'}</span>
      </label>
      <input
        id={`${id}-text`}
        ref={input}
        className={styles.input}
        value={d.text}
        maxLength={NOTE_TEXT_MAX}
        aria-describedby={`${id}-count`}
        placeholder="For example: keep this wall"
        onChange={(e) => setD({ ...d, text: e.target.value.slice(0, NOTE_TEXT_MAX) })}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
      />
      <span id={`${id}-count`} className={full ? styles.error : styles.caption}>
        {full
          ? `That is the most a note holds (${NOTE_TEXT_MAX} characters).`
          : `${d.text.length}/${NOTE_TEXT_MAX}. Enter saves, Esc cancels.`}
      </span>
      <div className={styles.row}>
        <label className={styles.row}>
          <span className={styles.muted}>Size</span>
          <select
            className={styles.select}
            value={d.size}
            onChange={(e) => setD({ ...d, size: e.target.value as NoteDraft['size'] })}
          >
            {(['small', 'medium', 'large'] as const).map((s) => (
              <option key={s} value={s}>
                {SIZE_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.row}>
          <span className={styles.muted}>Turn</span>
          <select
            className={styles.select}
            value={d.rotation}
            onChange={(e) => setD({ ...d, rotation: Number(e.target.value) === 90 ? 90 : 0 })}
          >
            <option value={0}>Level</option>
            <option value={90}>Upright (90°)</option>
          </select>
        </label>
      </div>
      {d.target ? (
        <label className={styles.row}>
          <input
            type="checkbox"
            checked={d.attach}
            onChange={(e) => setD({ ...d, attach: e.target.checked })}
          />
          <span>{`Attach to ${d.target.name} (moves with it)`}</span>
        </label>
      ) : null}
      <div className={styles.row}>
        <button type="submit" className={styles.btnPrimary} disabled={!d.text.trim()}>
          Save note
        </button>
        <button type="button" className={styles.btn} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
