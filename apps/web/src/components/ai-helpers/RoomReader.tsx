'use client';

import { ROOM_PHOTOS_MAX, type AiRun } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Banner } from '@/components/ui/Status';
import {
  aiError,
  checkRoomPhoto,
  createPhotoSet,
  readRoomAlone,
  readRun,
  removeFile,
  startSetReading,
  uploadRoomPhoto,
} from './ai-client';
import {
  AI_INTAKE_MIME,
  type AiErrorView,
  aiErrorView,
  browserCheck,
  featureState,
  isRefusal,
  isTerminal,
  photoChooseHelp,
  photoResultFrom,
} from './ai-model';
import { AiFrame, type AiContext } from './AiFrame';
import { HELPER, PHOTO, RESULT, type PhotoResult } from './copy';
import { ErrorView, StatePanel, UsageLine } from './parts';
import { AI_ROOM_PATH, aiReadingPath } from './paths';
import styles from './ai.module.css';

/** A photo still being scanned is checked once more after 5 s (D-TB-22). */
export const STILL_CHECKING_RETRY_MS = 5_000;
/** "Still reading" after this long (the phone's 20 s). */
export const LONG_READING_MS = 20_000;
const POLL_MS = 2_000;

export interface Photo {
  key: string;
  name: string;
  preview: string | null;
  phase: 'uploading' | 'checked' | 'saved_only' | 'failed';
  result: PhotoResult | null;
  fileId: string | null;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Re-reads a run every 2 s until it ends; "Still reading" after 20 s. */
export async function pollRun(
  first: AiRun,
  opts: { alive: () => boolean; onLong: () => void; now?: () => number },
): Promise<AiRun | 'failed' | 'stopped'> {
  const now = opts.now ?? Date.now;
  const begun = now();
  let run = first;
  while (!isTerminal(run.status)) {
    await wait(POLL_MS);
    if (!opts.alive()) return 'stopped';
    if (now() - begun >= LONG_READING_MS) opts.onLong();
    const next = await readRun(run.id);
    if (!next.ok) return 'failed';
    run = next.data;
  }
  return run;
}

export function RoomReaderPage() {
  return (
    <AiFrame title={HELPER.room.title} here={AI_ROOM_PATH}>
      {(ctx) => <RoomReader ctx={ctx} />}
    </AiFrame>
  );
}

/**
 * Web AI-02 room photos: up to five photos of one room, each uploaded with purpose `ai_input` and
 * checked by the server (people, documents and non-rooms are refused and deleted; dark, blurred or
 * too close only warn). "Read the room" saves the photos as a room (`room_upload`) and reads every
 * view, or reads the one photo when rooms are off. While reading is not set up (no AI provider key)
 * the photos are saved and the page says so; nothing is made up.
 */
export function RoomReader({ ctx }: { ctx: AiContext }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [reading, setReading] = useState<'idle' | 'reading' | 'long' | 'saved'>('idle');
  const [error, setError] = useState<AiErrorView | null>(null);
  const [notSetUpRun, setNotSetUpRun] = useState(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const readingFlag = featureState(ctx.features, 'photo_analysis');
  const roomsOn = featureState(ctx.features, 'room_upload') === 'on';
  const status = ctx.status;
  const usage = status?.capabilities.room_analysis;
  const paused = !!status && (status.paused || !status.enabled);

  if (ctx.role === 'professional' || ctx.suspended || readingFlag === 'off')
    return <StatePanel state={ctx.suspended ? 'account_restricted' : 'not_set_up'} />;
  if (readingFlag === 'not_set_up' && !roomsOn) return <StatePanel state="not_set_up" />;

  const patch = (key: string, p: Partial<Photo>) =>
    alive.current && setPhotos((list) => list.map((x) => (x.key === key ? { ...x, ...p } : x)));

  async function addOne(file: File) {
    const key = crypto.randomUUID();
    const preview = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
    const local = browserCheck(file);
    const base: Photo = {
      key,
      name: file.name,
      preview,
      phase: 'uploading',
      result: null,
      fileId: null,
    };
    if (local) {
      setPhotos((l) => [...l, { ...base, phase: 'checked', result: local, preview: null }]);
      return;
    }
    setPhotos((l) => [...l, base]);
    const up = await uploadRoomPhoto(file);
    if (!up.ok) {
      const r = photoResultFrom(null, up);
      return patch(key, {
        phase: r === 'too_large' || r === 'wrong_file' ? 'checked' : 'failed',
        result: r === 'too_large' || r === 'wrong_file' ? r : null,
        fileId: up.fileId,
      });
    }
    patch(key, { fileId: up.fileId });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const c = await checkRoomPhoto(up.fileId);
      const r = photoResultFrom(c.ok ? c.data : null, c.ok ? null : c);
      if (r === 'still_checking' && attempt === 0) {
        await wait(STILL_CHECKING_RETRY_MS);
        continue;
      }
      if (r === 'not_set_up') return patch(key, { phase: 'saved_only', result: null });
      if (r === 'still_checking' || r === 'failed') return patch(key, { phase: 'failed' });
      // A refused photo is deleted by the server in the same request.
      return patch(key, {
        phase: 'checked',
        result: r,
        fileId: isRefusal(r) ? null : up.fileId,
        preview: isRefusal(r) ? null : preview,
      });
    }
  }

  function onChosen(list: FileList | null) {
    if (!list) return;
    setError(null);
    const room = ROOM_PHOTOS_MAX - usable().length;
    for (const f of Array.from(list).slice(0, Math.max(0, room))) void addOne(f);
    if (input.current) input.current.value = '';
  }

  const usable = () =>
    photos.filter(
      (p) =>
        p.fileId &&
        ((p.phase === 'checked' && p.result && !isRefusal(p.result)) || p.phase === 'saved_only'),
    );

  async function remove(p: Photo) {
    setPhotos((l) => l.filter((x) => x.key !== p.key));
    if (p.fileId) await removeFile(p.fileId);
  }

  const busy = photos.some((p) => p.phase === 'uploading');
  const ready = usable();
  const warned = ready.some((p) => p.result && p.result !== 'good');
  const savedOnly = ready.length > 0 && ready.every((p) => p.phase === 'saved_only');

  async function save() {
    setError(null);
    const r = await createPhotoSet(ready.map((p) => p.fileId!));
    if (!r.ok) return setError(aiErrorView(r, aiError(r)));
    setReading('saved');
  }

  async function read() {
    setError(null);
    setReading('reading');
    const ids = ready.map((p) => p.fileId!);
    let started;
    if (roomsOn) {
      const set = await createPhotoSet(ids);
      started = set.ok
        ? await startSetReading(set.data.id, warned)
        : await readRoomAlone(ids[0]!, warned);
    } else {
      started = await readRoomAlone(ids[0]!, warned);
    }
    if (!started.ok) {
      setReading('idle');
      if (started.code === 'AI_DISABLED' && started.details.reason === 'not_set_up') {
        setNotSetUpRun(true);
        return;
      }
      return setError(aiErrorView(started, aiError(started)));
    }
    const run = await pollRun(started.data, {
      alive: () => alive.current,
      onLong: () => setReading('long'),
    });
    if (run === 'stopped') return;
    if (run === 'failed') {
      setReading('idle');
      return setError(PHOTO.readingFailedMessage);
    }
    router.push(aiReadingPath(run.id));
  }

  if (reading === 'saved' || notSetUpRun)
    return <Banner tone="success" title={PHOTO.savedTitle} message={PHOTO.savedMessage} />;

  const left = ROOM_PHOTOS_MAX - ready.length;
  return (
    <>
      {paused ? <StatePanel state="service_paused" /> : null}
      {usage?.remaining === 0 ? <StatePanel state="limit_reached" /> : null}
      {readingFlag === 'not_set_up' ? <StatePanel state="not_set_up" /> : null}
      <UsageLine status={usage} />
      <section className={styles.section} aria-labelledby="photo-title">
        <h2 id="photo-title" className="t-title-2">
          {PHOTO.title}
        </h2>
        <p className={styles.lede}>{PHOTO.lede}</p>
        <ul className={styles.tips}>
          {PHOTO.tips.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <input
          ref={input}
          type="file"
          accept={AI_INTAKE_MIME.join(',')}
          multiple
          className="visually-hidden"
          aria-label={PHOTO.choose}
          onChange={(e) => onChosen(e.target.files)}
        />
        <div className={styles.actions}>
          <Button
            variant={ready.length ? 'secondary' : 'primary'}
            disabled={left <= 0 || paused || reading !== 'idle'}
            onClick={() => ctx.withConsent(() => input.current?.click())}
          >
            {PHOTO.choose}
          </Button>
          <span className={styles.meta}>
            {photoChooseHelp(ready.length, ROOM_PHOTOS_MAX)} {PHOTO.caption}
          </span>
        </div>
      </section>

      {photos.length ? (
        <ul className={styles.photos} aria-label={PHOTO.title}>
          {photos.map((p, i) => (
            <PhotoRow key={p.key} photo={p} index={i} onRemove={() => void remove(p)} />
          ))}
        </ul>
      ) : null}

      <ErrorView error={error} />
      {reading === 'reading' || reading === 'long' ? (
        <p role="status">{reading === 'long' ? PHOTO.longReading : PHOTO.reading}</p>
      ) : null}

      {ready.length ? (
        <div className={styles.actions}>
          {savedOnly || readingFlag === 'not_set_up' ? (
            <Button onClick={() => void save()} disabled={busy}>
              {PHOTO.savePhotos}
            </Button>
          ) : (
            <Button
              onClick={() => ctx.withConsent(() => void read())}
              disabled={busy || paused || usage?.remaining === 0}
              loading={reading !== 'idle'}
              loadingLabel={PHOTO.reading}
            >
              {warned ? PHOTO.useAnyway : PHOTO.read}
            </Button>
          )}
        </div>
      ) : null}
    </>
  );
}

function PhotoRow({
  photo,
  index,
  onRemove,
}: {
  photo: Photo;
  index: number;
  onRemove: () => void;
}) {
  const result = photo.result ? RESULT[photo.result] : null;
  return (
    <li className={styles.photo}>
      {photo.preview ? (
        // A local preview of the chosen file (a blob: address); nothing is fetched.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={photo.preview}
          alt={index === 0 ? PHOTO.mainView : PHOTO.view(index + 1)}
          className={styles.thumb}
        />
      ) : null}
      <div className={styles.photoText}>
        <span className={styles.rowTitle}>
          {index === 0 ? PHOTO.mainView : PHOTO.view(index + 1)}
        </span>
        {photo.phase === 'uploading' ? <span role="status">{PHOTO.uploading}</span> : null}
        {photo.phase === 'failed' ? (
          <span>
            {PHOTO.uploadFailed} {PHOTO.uploadFailedBody}
          </span>
        ) : null}
        {photo.phase === 'saved_only' ? <span>{PHOTO.savedTitle}</span> : null}
        {result ? (
          <span data-tone={result.tone}>
            <strong>{result.title}</strong> {result.message}
          </span>
        ) : null}
      </div>
      {photo.phase !== 'uploading' ? (
        <Button variant="tertiary" size="sm" onClick={onRemove}>
          {PHOTO.remove}
        </Button>
      ) : null}
    </li>
  );
}
