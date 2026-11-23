'use client';

/*
 * Screen 3.1 "Photo" and the canvas empty state in 02-SCREEN-SPECS.md: a drop zone (drag and drop
 * plus a real file input; Enter or Space opens the chooser), the camera hint, the four Tatva-owned
 * sample rooms, the size and type checks, a real upload percentage (XMLHttpRequest progress) with
 * Cancel, the photo check with one retry, the warnings with "Use it anyway" or "Choose another
 * photo", the refusal lines, and then a saved room (`POST /rooms/photo-sets`). The steps live in
 * `ai-helpers/photo-intake.ts`, shared with Wall Studio.
 */

import { ImageUp } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { savePhotoSet, uploadAndCheck } from '@/components/ai-helpers/photo-intake';
import { SAMPLES } from '@/components/wall-studio/copy';
import { wallSampleSrc } from '@/components/wall-studio/paths';
import { WALL_MIME, wallFileProblem } from '@/components/wall-studio/wall-model';
import { workspaceSamplePath } from './paths';
import { t, type WsKey } from './workspace-copy';
import { errorLine } from './workspace-model';
import styles from './workspace.module.css';

export type IntakeState =
  | { k: 'idle' }
  | { k: 'uploading'; percent: number | null }
  | { k: 'checking' }
  | { k: 'warn'; fileId: string; warnings: string[] }
  | { k: 'saving' }
  | { k: 'done' }
  | { k: 'refused'; text: string }
  | { k: 'error'; text: string };

const WARN_KEYS: Record<string, WsKey> = {
  too_dark: 'ws.photo.warn_too_dark',
  blurred: 'ws.photo.warn_blurred',
  too_close: 'ws.photo.warn_too_close',
  low_resolution: 'ws.photo.warn_low_resolution',
};

/** The intake steps as state, for the drop zone and for a sample photo going in at Generate. */
export function useIntake(onReady: (setId: string, fileId: string) => Promise<void> | void) {
  const [state, setState] = useState<IntakeState>({ k: 'idle' });
  const ctrl = useRef<AbortController | null>(null);
  const ready = useRef(onReady);
  useEffect(() => {
    ready.current = onReady;
  });

  useEffect(() => () => ctrl.current?.abort(), []);

  const save = useCallback(async (fileId: string, signal: AbortSignal) => {
    setState({ k: 'saving' });
    const set = await savePhotoSet(fileId, { signal });
    if (signal.aborted) return;
    if (!set.ok)
      return setState(
        set.kind === 'set_failed' ? { k: 'error', text: errorLine(set) } : { k: 'idle' },
      );
    setState({ k: 'done' });
    await ready.current(set.setId, fileId);
  }, []);

  const start = useCallback(
    async (file: File) => {
      const problem = wallFileProblem(file);
      if (problem)
        return setState({
          k: 'refused',
          text:
            problem === 'type'
              ? t('ws.err.ai_photo_refused_wrong_file')
              : t('ws.err.ai_photo_refused_too_large'),
        });
      ctrl.current?.abort();
      const c = new AbortController();
      ctrl.current = c;
      setState({ k: 'uploading', percent: null });
      const r = await uploadAndCheck(file, {
        signal: c.signal,
        onPhase: (p) => p === 'checking' && setState({ k: 'checking' }),
        onProgress: (percent) => setState({ k: 'uploading', percent }),
      });
      if (c.signal.aborted) return;
      if (!r.ok) {
        if (r.kind === 'cancelled') return setState({ k: 'idle' });
        if (r.kind === 'refused')
          return setState({
            k: 'refused',
            text: t(`ws.err.ai_photo_refused_${r.result}` as WsKey),
          });
        if (r.kind === 'upload_failed')
          return setState({
            k: 'error',
            text: r.code === 'UPLOAD_FAILED' ? t('ws.err.network') : errorLine(r),
          });
        return setState({ k: 'error', text: t('ws.err.ai_disabled_unavailable') });
      }
      if (r.warnings.length > 0)
        return setState({ k: 'warn', fileId: r.fileId, warnings: r.warnings });
      await save(r.fileId, c.signal);
    },
    [save],
  );

  const accept = useCallback(() => {
    if (state.k !== 'warn' || !ctrl.current) return;
    void save(state.fileId, ctrl.current.signal);
  }, [state, save]);

  const cancel = useCallback(() => {
    ctrl.current?.abort();
    setState({ k: 'idle' });
  }, []);

  return { state, start, accept, cancel };
}

/** The progress, check, warning and refusal lines for any intake state. */
export function IntakeStatus({
  intake,
  onReplace,
}: {
  intake: ReturnType<typeof useIntake>;
  onReplace: () => void;
}) {
  const s = intake.state;
  if (s.k === 'uploading')
    return (
      <div className={styles.empty} role="status" aria-live="polite">
        <p>
          {s.percent === null
            ? t('ws.photo.uploading_plain')
            : t('ws.photo.uploading', { percent: s.percent })}
        </p>
        {s.percent !== null ? (
          <progress
            className={styles.progress}
            max={100}
            value={s.percent}
            aria-label={t('ws.state.uploading', { percent: s.percent })}
          />
        ) : null}
        <button type="button" className={styles.iconButton} onClick={intake.cancel}>
          {t('ws.photo.cancel')}
        </button>
      </div>
    );
  if (s.k === 'checking' || s.k === 'saving')
    return (
      <div className={styles.empty} role="status" aria-live="polite">
        <p>{s.k === 'checking' ? t('ws.photo.checking') : t('ws.photo.ready')}</p>
      </div>
    );
  if (s.k === 'done')
    return (
      <div className={styles.empty} role="status" aria-live="polite">
        <p>{t('ws.photo.ready')}</p>
      </div>
    );
  if (s.k === 'warn')
    return (
      <div className={styles.empty} role="status" aria-live="polite">
        {s.warnings.map((w) => (
          <p key={w} className={styles.warn}>
            {t(WARN_KEYS[w] ?? 'ws.photo.warn_blurred')}
          </p>
        ))}
        <div className={styles.row}>
          <button type="button" className={styles.iconButton} onClick={intake.accept}>
            {t('ws.photo.warn_keep')}
          </button>
          <button type="button" className={styles.iconButton} onClick={onReplace}>
            {t('ws.photo.warn_replace')}
          </button>
        </div>
      </div>
    );
  return null;
}

/** The canvas empty state for a member: three steps, the drop zone and the samples. */
export function PhotoIntake({
  intake,
  onSample,
  disabled,
  inputRef,
}: {
  intake: ReturnType<typeof useIntake>;
  /** A sample room goes in as the member's own photo. */
  onSample: (file: string) => void;
  disabled: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const id = useId();
  const [over, setOver] = useState(false);
  const busy = ['uploading', 'checking', 'saving', 'done', 'warn'].includes(intake.state.k);
  const pick = () => !disabled && inputRef.current?.click();
  const s = intake.state;
  if (busy) return <IntakeStatus intake={intake} onReplace={pick} />;
  return (
    <div className={styles.empty}>
      <h2 className="t-title-2">{t('ws.canvas.empty_title')}</h2>
      <p className={styles.lede}>{t('ws.canvas.empty_body')}</p>
      <ol className={styles.steps}>
        <li>{t('ws.canvas.step_1')}</li>
        <li>{t('ws.canvas.step_2')}</li>
        <li>{t('ws.canvas.step_3')}</li>
      </ol>
      {s.k === 'refused' || s.k === 'error' ? (
        <p className={styles.error} role="alert">
          {s.text}
        </p>
      ) : null}
      <button
        type="button"
        className={styles.drop}
        data-over={over || undefined}
        aria-describedby={`${id}-hint`}
        disabled={disabled}
        onClick={pick}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file && !disabled) void intake.start(file);
        }}
      >
        <ImageUp size={28} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
        <span>{t('ws.photo.drop')}</span>
        <span className={buttonLike}>{t('ws.photo.browse')}</span>
      </button>
      <p id={`${id}-hint`} className={styles.help}>
        {t('ws.photo.hint')} {t('ws.photo.types')}
      </p>
      <SampleRooms onPick={onSample} disabled={disabled} />
    </div>
  );
}

const buttonLike = styles.iconButton;

/** The hidden file input every "Choose a photo" control opens (one per page). */
export function PhotoInput({
  inputRef,
  onFile,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  onFile: (file: File) => void;
}) {
  return (
    <input
      ref={inputRef}
      type="file"
      accept={WALL_MIME.join(',')}
      className="visually-hidden"
      tabIndex={-1}
      aria-label={t('ws.photo.browse')}
      data-input="workspace-photo"
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) onFile(file);
      }}
    />
  );
}

/** The four Tatva-owned sample rooms (Wall Studio's files and labels). */
export function SampleRooms({
  onPick,
  disabled,
  asLinks = false,
  heading = true,
  compact = false,
}: {
  onPick?: (file: string) => void;
  disabled?: boolean;
  /** Guests and the home page link to the preview instead of uploading. */
  asLinks?: boolean;
  heading?: boolean;
  /** Two columns, for the settings column. */
  compact?: boolean;
}) {
  const id = useId();
  const body: ReactNode = (
    <ul
      className={`${styles.samples} ${compact ? styles.samplesCompact : ''}`}
      aria-labelledby={heading ? id : undefined}
    >
      {SAMPLES.map((s) => (
        <li key={s.file}>
          {asLinks ? (
            <Link className={styles.sample} href={workspaceSamplePath(s.file)} data-sample={s.file}>
              {/* A Tatva-owned sample photo served from this site. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className={styles.sampleImage} src={wallSampleSrc(s.file)} alt="" />
              <span>{s.label}</span>
            </Link>
          ) : (
            <button
              type="button"
              className={styles.sample}
              data-sample={s.file}
              disabled={disabled}
              onClick={() => onPick?.(s.file)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className={styles.sampleImage} src={wallSampleSrc(s.file)} alt="" />
              <span>{s.label}</span>
            </button>
          )}
        </li>
      ))}
    </ul>
  );
  return (
    <div className={styles.dialogFields}>
      {heading ? (
        <p id={id} className={styles.label}>
          {t('ws.photo.samples')}
        </p>
      ) : null}
      {body}
    </div>
  );
}
