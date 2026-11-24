'use client';

/*
 * ARD 08 (prompt 08 E.19 and E.20, screen 3.7 "References"): "Inspiration (optional)", up to
 * `limits.max_references` member pictures under Fine-tune. Each picture is a row on the server
 * (`WorkspaceProject.references`); this section never writes `settings.references`.
 * - Empty slot: "Add an inspiration photo", a real file input (JPEG, PNG or WebP) behind a button.
 * - Uploading: the real percentage from the upload helper, with Cancel.
 * - `pending` / `analysing`: "Reading this picture". `ready`: 3 to 6 palette dots named in words
 *   and up to 3 words from the reading. `refused`: the picture dimmed with the plain reason, only
 *   Remove. `failed`: "We could not read this picture." with Try again and Remove.
 * - Each picture has a role select (6 roles, each with its one-line meaning) and Remove.
 * - Add is disabled when full, while reading is not set up, and offline (each with its line).
 * - A one-time note before the first upload; its dismissal is kept per viewer in this browser.
 */

import {
  REFERENCE_ROLE_ORDER,
  colourName,
  type AddWorkspaceReference,
  type PatchWorkspaceReference,
  type ReferenceRole,
  type WorkspaceProject,
  type WorkspaceReference,
} from '@tatva/contracts';
import { ImagePlus } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { fileSrc } from '@/components/wall-studio/paths';
import { WALL_MIME } from '@/components/wall-studio/wall-model';
import type { MemberResult } from '@/lib/member-api';
import {
  discardFile,
  uploadReferencePicture,
  type ReferenceUpload,
  type UploadReference,
} from './reference-upload';
import { t, type WsKey } from './workspace-copy';
import { errorLine, slugWords } from './workspace-model';
import styles from './workspace.module.css';

/** The per-viewer key for "the note was seen" (this browser only; a convenience). */
export const REFS_NOTE_KEY = 'tatva.ws.refs.note_seen';

/** What the page hands the section (the project hook's reference writes). */
export interface ReferenceControl {
  items: WorkspaceReference[];
  /** `on`, or `not_set_up` (the section shows but nothing new can be added). */
  state: 'on' | 'not_set_up';
  max: number;
  add: (body: AddWorkspaceReference) => Promise<MemberResult<WorkspaceProject>>;
  patch: (refId: string, body: PatchWorkspaceReference) => Promise<MemberResult<WorkspaceProject>>;
  remove: (refId: string) => Promise<MemberResult<unknown>>;
  /** Test seam: the upload steps (defaults to the real file pipeline). */
  upload?: UploadReference;
}

type Uploading = { key: string; percent: number | null; ctrl: AbortController };

const DEFAULT_ROLE: ReferenceRole = 'style';

const REFUSAL_KEYS: Record<string, WsKey> = {
  person: 'ws.refs.refused_person',
  document: 'ws.refs.refused_document',
  not_an_interior: 'ws.refs.refused_not_interior',
};

function readNoteSeen(): boolean {
  try {
    return window.localStorage.getItem(REFS_NOTE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeNoteSeen() {
  try {
    window.localStorage.setItem(REFS_NOTE_KEY, '1');
  } catch {
    // Storage blocked: the note may show again next time, which is harmless.
  }
}

/** The rule a 422 answer names (`issues[]` from the workspace routes, `fields[]` elsewhere). */
function failedRule(details: Record<string, unknown>): string | null {
  for (const key of ['issues', 'fields']) {
    const list = details[key];
    if (Array.isArray(list))
      for (const item of list) {
        const rule = (item as { rule?: unknown } | null)?.rule;
        if (typeof rule === 'string') return rule;
      }
  }
  return null;
}

/** Plain words for an add answer that was not a success. */
export function addErrorLine(
  r: { code: string; details: Record<string, unknown> },
  max: number,
): string {
  if (r.code === 'VALIDATION_FAILED') {
    const rule = failedRule(r.details);
    if (rule === 'reference_limit') return t('ws.refs.full', { max });
    if (rule === 'duplicate') return t('ws.refs.err_duplicate');
    if (rule === 'too_small') return t('ws.refs.err_too_small');
  }
  if (r.code === 'AI_DISABLED') return t('ws.refs.not_set_up');
  return errorLine(r);
}

function uploadErrorLine(r: Extract<ReferenceUpload, { ok: false }>): string | null {
  switch (r.kind) {
    case 'cancelled':
      return null;
    case 'wrong_file':
      return t('ws.err.ai_photo_refused_wrong_file');
    case 'too_large':
      return t('ws.err.ai_photo_refused_too_large');
    case 'not_allowed':
      return t('ws.refs.not_set_up');
    case 'failed':
      return r.code === 'UPLOAD_FAILED' || r.code === 'NETWORK'
        ? t('ws.err.network')
        : t('ws.refs.err_upload');
    default:
      return t('ws.refs.err_upload');
  }
}

/** Up to 3 words from the reading: its style words first, then its materials. */
export function referenceWords(ref: WorkspaceReference): string[] {
  const a = ref.analysis;
  if (!a) return [];
  return [...a.style_words, ...a.materials].slice(0, 3).map(slugWords);
}

export function ReferenceSlots({
  control,
  disabled,
  online,
}: {
  control: ReferenceControl;
  /** The panel's controls are read-only (offline). */
  disabled: boolean;
  online: boolean;
}) {
  const ids = useId();
  const input = useRef<HTMLInputElement | null>(null);
  const [uploads, setUploads] = useState<Uploading[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [noteSeen, setNoteSeen] = useState(true);
  const [busy, setBusy] = useState<string[]>([]);
  const alive = useRef(true);
  const live = useRef<Set<AbortController>>(new Set());

  // Read after mount so the first render matches the server's (no storage on the server).
  useEffect(() => {
    setNoteSeen(readNoteSeen());
  }, []);
  useEffect(() => {
    alive.current = true;
    const controllers = live.current;
    return () => {
      alive.current = false;
      for (const c of controllers) c.abort();
      controllers.clear();
    };
  }, []);

  const { items, max, state } = control;
  const used = items.length + uploads.length;
  const full = used >= max;
  const notSetUp = state === 'not_set_up';
  const addOff = full || notSetUp || !online || disabled;
  const why = notSetUp
    ? t('ws.refs.not_set_up')
    : !online
      ? t('ws.refs.offline')
      : full
        ? t('ws.refs.full', { max })
        : null;

  const dismissNote = useCallback(() => {
    writeNoteSeen();
    setNoteSeen(true);
  }, []);

  const start = useCallback(
    async (file: File) => {
      dismissNote();
      setError(null);
      const key = `${Date.now()}-${Math.random()}`;
      const ctrl = new AbortController();
      live.current.add(ctrl);
      setUploads((u) => [...u, { key, percent: null, ctrl }]);
      const setPercent = (percent: number) =>
        alive.current &&
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, percent } : x)));
      const drop = () => {
        live.current.delete(ctrl);
        if (alive.current) setUploads((u) => u.filter((x) => x.key !== key));
      };
      const up = await (control.upload ?? uploadReferencePicture)(file, {
        signal: ctrl.signal,
        onProgress: setPercent,
      });
      if (!alive.current) return;
      if (!up.ok) {
        drop();
        const line = uploadErrorLine(up);
        if (line) setError(line);
        return;
      }
      if (ctrl.signal.aborted) {
        discardFile(up.fileId);
        return drop();
      }
      const r = await control.add({ file_id: up.fileId, role: DEFAULT_ROLE });
      drop();
      if (!alive.current || r.ok) return;
      // The picture was not attached: it is not left behind.
      discardFile(up.fileId);
      setError(addErrorLine(r, max));
    },
    [control, dismissNote, max],
  );

  const cancel = (u: Uploading) => {
    u.ctrl.abort();
    live.current.delete(u.ctrl);
    setUploads((list) => list.filter((x) => x.key !== u.key));
  };

  const act = async (refId: string, run: () => Promise<MemberResult<unknown>>) => {
    setBusy((b) => [...b, refId]);
    setError(null);
    const r = await run();
    if (!alive.current) return;
    setBusy((b) => b.filter((x) => x !== refId));
    if (!r.ok && r.status !== 404) setError(errorLine(r));
  };

  return (
    <div className={styles.refs} data-refs={state}>
      <p className={styles.help}>{t('ws.refs.help', { max })}</p>
      {!noteSeen && !notSetUp ? (
        <div className={styles.refNote} data-note="refs">
          <p>{t('ws.refs.note')}</p>
          <div>
            <button type="button" className={styles.linkButton} onClick={dismissNote}>
              {t('ws.refs.note_ok')}
            </button>
          </div>
        </div>
      ) : null}
      {items.length + uploads.length > 0 ? (
        <ul className={styles.refList}>
          {items.map((ref, i) => (
            <li key={ref.id}>
              <ReferenceRow
                refItem={ref}
                n={i + 1}
                busy={busy.includes(ref.id)}
                disabled={disabled || !online}
                onRole={(role) => void act(ref.id, () => control.patch(ref.id, { role }))}
                onRetry={() => void act(ref.id, () => control.patch(ref.id, { retry: true }))}
                onRemove={() => void act(ref.id, () => control.remove(ref.id))}
              />
            </li>
          ))}
          {uploads.map((u) => (
            <li key={u.key}>
              <div className={styles.refSlot} role="status" aria-live="polite" data-ref="uploading">
                <div className={styles.refThumbWait} aria-hidden="true" />
                <div className={styles.refBody}>
                  <p className={styles.meta}>
                    {u.percent === null
                      ? t('ws.photo.uploading_plain')
                      : t('ws.refs.uploading', { percent: u.percent })}
                  </p>
                  {u.percent !== null ? (
                    <progress
                      className={styles.progress}
                      max={100}
                      value={u.percent}
                      aria-label={t('ws.refs.uploading', { percent: u.percent })}
                    />
                  ) : null}
                  <div>
                    <button type="button" className={styles.linkButton} onClick={() => cancel(u)}>
                      {t('ws.refs.cancel')}
                    </button>
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <div>
        <button
          type="button"
          className={styles.iconButton}
          aria-disabled={addOff || undefined}
          aria-describedby={why ? `${ids}-why` : undefined}
          data-action="add-reference"
          onClick={() => {
            if (!addOff) input.current?.click();
          }}
        >
          <ImagePlus size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
          <span>{t('ws.refs.add')}</span>
        </button>
      </div>
      {why ? (
        <p id={`${ids}-why`} className={styles.help} data-refs-why="">
          {why}
        </p>
      ) : null}
      <p className={styles.error} role="alert">
        {error ?? ''}
      </p>
      <input
        ref={input}
        type="file"
        accept={WALL_MIME.join(',')}
        className="visually-hidden"
        tabIndex={-1}
        aria-label={t('ws.refs.add')}
        data-input="workspace-reference"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file && !addOff) void start(file);
        }}
      />
    </div>
  );
}

function ReferenceRow({
  refItem: ref,
  n,
  busy,
  disabled,
  onRole,
  onRetry,
  onRemove,
}: {
  refItem: WorkspaceReference;
  n: number;
  busy: boolean;
  disabled: boolean;
  onRole: (role: ReferenceRole) => void;
  onRetry: () => void;
  onRemove: () => void;
}) {
  const id = useId();
  const alt = t('ws.refs.alt', { n });
  const refused = ref.status === 'refused';
  const reading = ref.status === 'pending' || ref.status === 'analysing';
  const palette = ref.status === 'ready' ? (ref.analysis?.palette ?? []).slice(0, 6) : [];
  const words = ref.status === 'ready' ? referenceWords(ref) : [];
  const reason = ref.analysis?.refusal ?? null;
  const off = disabled || busy;
  return (
    <div
      className={styles.refSlot}
      role="group"
      aria-label={alt}
      data-ref={ref.status}
      aria-busy={busy || undefined}
    >
      {/* A private picture through the API (signed redirect); never next/image. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        className={styles.refThumb}
        data-dimmed={refused || undefined}
        src={fileSrc(ref.file_id, 'thumb')}
        alt={alt}
      />
      <div className={styles.refBody}>
        <p className={refused || ref.status === 'failed' ? styles.warn : styles.meta} role="status">
          {reading
            ? t('ws.refs.reading')
            : refused
              ? t(REFUSAL_KEYS[reason ?? ''] ?? 'ws.refs.refused_not_interior')
              : ref.status === 'failed'
                ? t('ws.refs.failed')
                : t('ws.refs.ready')}
        </p>
        {palette.length > 0 ? (
          <span
            role="img"
            aria-label={`${t('ws.refs.colours')}: ${palette.map(colourName).join(', ')}`}
            className={styles.swatchRow}
            data-palette=""
          >
            {palette.map((hex, k) => (
              <span
                key={`${hex}-${k}`}
                className={styles.swatchDot}
                style={{ backgroundColor: hex }}
                title={colourName(hex)}
              />
            ))}
          </span>
        ) : null}
        {words.length > 0 ? (
          <p className={styles.meta} data-words="">
            {words.join(', ')}
          </p>
        ) : null}
        {!refused ? (
          <div className={styles.fineRow}>
            <label htmlFor={`${id}-role`} className={styles.help}>
              {t('ws.refs.role')}
            </label>
            <select
              id={`${id}-role`}
              className={styles.input}
              value={ref.role}
              disabled={off}
              onChange={(e) => onRole(e.target.value as ReferenceRole)}
            >
              {REFERENCE_ROLE_ORDER.map((role) => (
                <option key={role} value={role}>
                  {`${t(`ws.refs.role_${role}` as WsKey)}: ${t(`ws.refs.role_${role}_hint` as WsKey)}`}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className={styles.row}>
          {ref.status === 'failed' ? (
            <button
              type="button"
              className={styles.iconButton}
              disabled={off}
              data-action="retry-reference"
              onClick={onRetry}
            >
              {t('ws.refs.retry')}
            </button>
          ) : null}
          <button
            type="button"
            className={styles.linkButton}
            disabled={off}
            aria-label={`${t('ws.refs.remove')}, ${alt}`}
            data-action="remove-reference"
            onClick={onRemove}
          >
            {t('ws.refs.remove')}
          </button>
        </div>
      </div>
    </div>
  );
}
