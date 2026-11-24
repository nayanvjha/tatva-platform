'use client';

/*
 * ARD 05: "Your room" in the context panel. The room reading (v3) as a short summary and chips, each
 * with its confidence word ("Clearly visible", "Partly visible", "Guessed"), never a number or a
 * percentage. A chip that can be corrected opens a small form (a select) that PATCHes the
 * correction; a corrected chip says "Edited by you". States follow prompt 05 section G.
 */

import {
  READING_CAMERA_HEIGHT_LABELS,
  READING_CONFIDENCE_KEYS,
  READING_FLOOR_MATERIALS,
  READING_FURNITURE_CHOICES,
  READING_ROOM_LABELS,
  READING_SPACE_LABELS,
  READING_WALL_FINISHES,
  RoomType,
  SpaceImpression,
  readingChips,
  readingWord,
  workspaceReadingState,
  type PatchWorkspaceReading,
  type ReadingChip,
  type WorkspaceReading,
} from '@tatva/contracts';
import { useId, useState } from 'react';
import { t, type WsKey } from './workspace-copy';
import styles from './workspace.module.css';

const capital = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

export interface ReadingPanelProps {
  reading: WorkspaceReading | null;
  /** The project has a photo to read. */
  hasPhoto: boolean;
  /** Room reading is not set up (feature state, or a 503 from the start route). */
  notSetUp: boolean;
  offline: boolean;
  /** A start or edit request is in flight. */
  busy: boolean;
  onRetry: () => void;
  onCancel: () => void;
  onEdit: (patch: PatchWorkspaceReading) => Promise<boolean>;
  onChooseAnother: () => void;
}

type Option = { value: string; label: string };

function optionsFor(chip: ReadingChip): { field: string; options: Option[]; value: string } | null {
  const e = chip.edit;
  if (!e) return null;
  switch (e.kind) {
    case 'room_type':
      return {
        field: t('ws.reading.field.room_type'),
        value: e.value ?? '',
        options: RoomType.options.map((v) => ({
          value: v,
          label: capital(READING_ROOM_LABELS[v]),
        })),
      };
    case 'space':
      return {
        field: t('ws.reading.field.space'),
        value: e.value,
        options: SpaceImpression.options.map((v) => ({ value: v, label: READING_SPACE_LABELS[v] })),
      };
    case 'wall':
      return {
        field: t('ws.reading.field.wall_finish'),
        value: e.value ?? '',
        options: READING_WALL_FINISHES.map((v) => ({ value: v, label: capital(readingWord(v)) })),
      };
    case 'floor':
      return {
        field: t('ws.reading.field.floor'),
        value: e.value ?? '',
        options: READING_FLOOR_MATERIALS.map((v) => ({ value: v, label: capital(readingWord(v)) })),
      };
    case 'camera':
      return {
        field: t('ws.reading.field.camera'),
        value: e.value,
        options: (['low', 'eye_level', 'high'] as const).map((v) => ({
          value: v,
          label: capital(READING_CAMERA_HEIGHT_LABELS[v]),
        })),
      };
    default:
      return null;
  }
}

function patchFor(chip: ReadingChip, value: string): PatchWorkspaceReading | null {
  const e = chip.edit;
  if (!e) return null;
  switch (e.kind) {
    case 'room_type':
      return { room_type: value ? (value as RoomType) : null };
    case 'space':
      return { space_impression: value as SpaceImpression };
    case 'wall':
      return {
        walls: [
          {
            side: e.side,
            finish: value ? (value as (typeof READING_WALL_FINISHES)[number]) : null,
          },
        ],
      };
    case 'floor':
      return {
        floor: { material: value ? (value as (typeof READING_FLOOR_MATERIALS)[number]) : null },
      };
    case 'camera':
      return { camera: { height: value as 'low' | 'eye_level' | 'high' } };
    case 'furniture':
      return { furniture: { add: [], remove: [e.category] } };
  }
}

/** The words a chip says after its label: "Edited by you", or the confidence word. */
export const chipWord = (chip: ReadingChip) =>
  chip.edited ? t('ws.reading.edited') : t(READING_CONFIDENCE_KEYS[chip.level] as WsKey);

function ChipEditor({
  chip,
  disabled,
  onDone,
  onEdit,
}: {
  chip: ReadingChip;
  disabled: boolean;
  onDone: () => void;
  onEdit: (patch: PatchWorkspaceReading) => Promise<boolean>;
}) {
  const id = useId();
  const opts = optionsFor(chip);
  const [value, setValue] = useState(opts?.value ?? '');
  const [failed, setFailed] = useState(false);
  const save = async (v: string) => {
    const patch = patchFor(chip, v);
    if (!patch) return;
    const ok = await onEdit(patch);
    setFailed(!ok);
    if (ok) onDone();
  };
  return (
    <form
      className={styles.dialogFields}
      data-testid="reading-editor"
      onSubmit={(e) => {
        e.preventDefault();
        void save(value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onDone();
      }}
    >
      <p className={styles.label}>{chip.label}</p>
      {opts ? (
        <>
          <label htmlFor={id} className={styles.help}>
            {opts.field}
          </label>
          <select
            id={id}
            value={value}
            disabled={disabled}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
          >
            {chip.edit?.kind === 'room_type' ||
            chip.edit?.kind === 'wall' ||
            chip.edit?.kind === 'floor' ? (
              <option value="">{t('ws.reading.not_sure')}</option>
            ) : null}
            {opts.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </>
      ) : null}
      <div className={styles.row}>
        {opts ? (
          <button type="submit" className={styles.iconButton} disabled={disabled}>
            {t('ws.reading.save')}
          </button>
        ) : (
          <button
            type="button"
            className={styles.iconButton}
            disabled={disabled}
            onClick={() => void save('')}
          >
            {t('ws.reading.remove_furniture')}
          </button>
        )}
        <button type="button" className={styles.iconButton} onClick={onDone}>
          {t('ws.reading.cancel_edit')}
        </button>
      </div>
      {failed ? (
        <p className={styles.error} role="alert">
          {t('ws.reading.edit_failed')}
        </p>
      ) : null}
    </form>
  );
}

function AddFurniture({
  have,
  disabled,
  onEdit,
}: {
  have: readonly string[];
  disabled: boolean;
  onEdit: (patch: PatchWorkspaceReading) => Promise<boolean>;
}) {
  const id = useId();
  const choices = READING_FURNITURE_CHOICES.filter((c) => !have.includes(c));
  const [value, setValue] = useState('');
  if (choices.length === 0) return null;
  return (
    <form
      className={styles.row}
      onSubmit={(e) => {
        e.preventDefault();
        if (value)
          void onEdit({ furniture: { add: [value], remove: [] } }).then(() => setValue(''));
      }}
    >
      <label htmlFor={id} className={styles.help}>
        {t('ws.reading.add_furniture')}
      </label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => setValue(e.target.value)}>
        <option value="">{t('ws.reading.pick')}</option>
        {choices.map((c) => (
          <option key={c} value={c}>
            {capital(readingWord(c))}
          </option>
        ))}
      </select>
      <button type="submit" className={styles.iconButton} disabled={disabled || !value}>
        {t('ws.reading.add')}
      </button>
    </form>
  );
}

export function ReadingPanel({
  reading,
  hasPhoto,
  notSetUp,
  offline,
  busy,
  onRetry,
  onCancel,
  onEdit,
  onChooseAnother,
}: ReadingPanelProps) {
  const headingId = useId();
  const [editing, setEditing] = useState<string | null>(null);
  const state = workspaceReadingState(reading);
  const chips = reading?.v3 ? readingChips(reading.v3, reading.edits) : [];
  const readOnly = offline || busy;
  const retry =
    reading?.can_retry && !offline ? (
      <button type="button" className={styles.iconButton} disabled={busy} onClick={onRetry}>
        {t('ws.reading.retry')}
      </button>
    ) : null;

  let body: React.ReactNode;
  if (!hasPhoto) {
    body = <p className={styles.help}>{t('ws.gen.need_photo')}</p>;
  } else if (notSetUp && (!reading || state === 'failed')) {
    body = <p className={styles.help}>{t('ws.reading.not_set_up')}</p>;
  } else if (state === 'not_started' || state === 'reading') {
    body = (
      <>
        <p className={styles.help} aria-live="polite">
          {t('ws.reading.reading')}
        </p>
        <ul className={styles.chips} aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className={styles.chipPlaceholder} />
          ))}
        </ul>
        {state === 'reading' && !offline ? (
          <div>
            <button type="button" className={styles.iconButton} onClick={onCancel}>
              {t('ws.reading.cancel')}
            </button>
          </div>
        ) : null}
      </>
    );
  } else if (state === 'refused') {
    const key = `ws.err.ai_photo_refused_${reading!.refusal}` as WsKey;
    body = (
      <>
        <p className={styles.help}>{t(key)}</p>
        <div>
          <button type="button" className={styles.iconButton} onClick={onChooseAnother}>
            {t('ws.reading.choose_another')}
          </button>
        </div>
      </>
    );
  } else if (state === 'failed') {
    body = (
      <>
        <p className={styles.help}>{t('ws.reading.failed')}</p>
        {reading!.use_returned ? (
          <p className={styles.help}>{t('ws.reading.failed_returned')}</p>
        ) : null}
        {retry}
      </>
    );
  } else if (!reading!.v3) {
    // A reading from an older version (no v3): only "Read again" when the rule allows it.
    body = (
      <>
        <p className={styles.help}>{t('ws.reading.older')}</p>
        {retry}
      </>
    );
  } else {
    const furniture = reading!.v3.furniture.map((f) => f.category);
    body = (
      <>
        {reading!.summary.length > 0 ? (
          <div data-testid="reading-summary">
            {reading!.summary.map((line) => (
              <p key={line} className={styles.help}>
                {line}
              </p>
            ))}
          </div>
        ) : null}
        {state === 'partly_read' ? <p className={styles.warn}>{t('ws.reading.partly')}</p> : null}
        <ul className={styles.chips} data-testid="reading-chips">
          {chips.map((chip) => {
            const word = chipWord(chip);
            const label = t('ws.reading.chip_label', {
              label: chip.label,
              word: word.toLowerCase(),
            });
            const cls = `${styles.chip} ${styles.readingChip} ${chip.level === 'low' && !chip.edited ? styles.readingChipLow : ''}`;
            return (
              <li key={chip.id}>
                {chip.edit && !readOnly ? (
                  <button
                    type="button"
                    className={cls}
                    aria-label={label}
                    aria-expanded={editing === chip.id}
                    onClick={() => setEditing(editing === chip.id ? null : chip.id)}
                  >
                    <span>{chip.label}</span>
                    <span className={styles.meta}>{word}</span>
                  </button>
                ) : (
                  <span className={cls} aria-label={label} role="note">
                    <span>{chip.label}</span>
                    <span className={styles.meta}>{word}</span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {editing && !readOnly
          ? (() => {
              const chip = chips.find((c) => c.id === editing);
              return chip ? (
                <ChipEditor
                  key={chip.id}
                  chip={chip}
                  disabled={busy}
                  onDone={() => setEditing(null)}
                  onEdit={onEdit}
                />
              ) : null;
            })()
          : null}
        {!readOnly ? <AddFurniture have={furniture} disabled={busy} onEdit={onEdit} /> : null}
        {offline ? <p className={styles.help}>{t('ws.reading.offline')}</p> : null}
        {retry}
      </>
    );
  }

  return (
    <section className={styles.section} aria-labelledby={headingId} data-testid="reading-panel">
      <h2 id={headingId} className={styles.eyebrow}>
        {t('ws.reading.title')}
      </h2>
      {body}
    </section>
  );
}
