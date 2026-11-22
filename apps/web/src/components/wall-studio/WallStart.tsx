'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { checkRoomPhoto, createPhotoSet, uploadRoomPhoto } from '@/components/ai-helpers/ai-client';
import type { AiContext } from '@/components/ai-helpers/AiFrame';
import { featureState, isRefusal, photoResultFrom } from '@/components/ai-helpers/ai-model';
import { RESULT as PHOTO_RESULT } from '@/components/ai-helpers/copy';
import { StatePanel } from '@/components/ai-helpers/parts';
import { Button } from '@/components/ui/Button';
import { Banner } from '@/components/ui/Status';
import { SAMPLES, START } from './copy';
import { WALL_START_PATH, wallDesignPath, wallSampleSrc } from './paths';
import { WallFrame } from './WallFrame';
import { WALL_MIME, imageSize, isSmallPhoto, wallError, wallFileProblem } from './wall-model';
import styles from './wall.module.css';

/** A photo still being scanned is checked once more after this long (as the room photos page). */
export const STILL_CHECKING_RETRY_MS = 5_000;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function WallStartPage() {
  return (
    <WallFrame title={START.title} here={WALL_START_PATH}>
      {(ctx) => <WallStart ctx={ctx} />}
    </WallFrame>
  );
}

interface Chosen {
  file: File;
  preview: string;
  small: boolean;
}

type Phase = 'idle' | 'uploading' | 'checking' | 'saving';

/**
 * Choose a wall: take a photo, upload one, or try a Tatva-owned sample wall. Every photo goes
 * through the same pipeline as the room photos page: the file upload (`ai_input`), the photo
 * check, then a saved room (`POST /rooms/photo-sets`), whose id the next step uses.
 */
export function WallStart({ ctx }: { ctx: AiContext }) {
  const router = useRouter();
  const camera = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ title: string; message: string } | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  if (featureState(ctx.features, 'room_upload') === 'off')
    return <StatePanel state="not_set_up" action={<span>{START.roomsOff}</span>} />;

  function choose(file: File, preview?: string) {
    setError(null);
    setRefusal(null);
    const problem = wallFileProblem(file);
    if (problem) return setError(problem === 'type' ? START.wrongType : START.tooLarge);
    const url =
      preview ?? (typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '');
    setChosen({ file, preview: url, small: false });
    // The size note is a courtesy: when the browser cannot read the size, nothing is said.
    void imageSize(url).then((size) => {
      if (!alive.current || !size || !isSmallPhoto(size.width, size.height)) return;
      setChosen((c) => (c && c.preview === url ? { ...c, small: true } : c));
    });
  }

  function onPicked(input: HTMLInputElement | null) {
    const file = input?.files?.[0];
    if (input) input.value = '';
    if (file) choose(file);
  }

  async function pickSample(file: string) {
    setError(null);
    setRefusal(null);
    const src = wallSampleSrc(file);
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error('sample');
      const blob = await res.blob();
      const type = blob.type && blob.type !== 'application/octet-stream' ? blob.type : 'image/jpeg';
      choose(new File([await blob.arrayBuffer()], file, { type }), src);
    } catch {
      setError(START.sampleFailed);
    }
  }

  function reset() {
    setChosen(null);
    setError(null);
    setRefusal(null);
    setPhase('idle');
  }

  async function sendPhoto() {
    if (!chosen) return;
    setError(null);
    setRefusal(null);
    setPhase('uploading');
    const up = await uploadRoomPhoto(chosen.file);
    if (!alive.current) return;
    if (!up.ok) {
      setPhase('idle');
      return setError(up.code === 'UPLOAD_FAILED' ? START.uploadFailed : wallError(up));
    }
    setPhase('checking');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const c = await checkRoomPhoto(up.fileId);
      if (!alive.current) return;
      const r = photoResultFrom(c.ok ? c.data : null, c.ok ? null : c);
      if (r === 'still_checking' && attempt === 0) {
        await wait(STILL_CHECKING_RETRY_MS);
        continue;
      }
      if (r === 'still_checking' || r === 'failed') {
        setPhase('idle');
        return setError(START.checkFailed);
      }
      if (r !== 'not_set_up' && isRefusal(r)) {
        // A refused photo is deleted by the server in the same request.
        setPhase('idle');
        setChosen(null);
        return setRefusal(PHOTO_RESULT[r]);
      }
      break;
    }
    setPhase('saving');
    const set = await createPhotoSet([up.fileId]);
    if (!alive.current) return;
    if (!set.ok) {
      setPhase('idle');
      return setError(wallError(set));
    }
    router.push(wallDesignPath(set.data.id));
  }

  const busy = phase !== 'idle';
  const busyLabel =
    phase === 'uploading' ? START.uploading : phase === 'checking' ? START.checking : START.saving;

  return (
    <>
      {refusal ? <Banner tone="danger" title={refusal.title} message={refusal.message} /> : null}
      {error ? <Banner tone="danger" urgent title={error} /> : null}

      {chosen ? (
        <section className={styles.section} aria-labelledby="wall-preview">
          <h2 id="wall-preview" className="t-title-3">
            {START.previewTitle}
          </h2>
          {chosen.preview ? (
            // A local preview of the chosen file (a blob: address or a sample on this site).
            // eslint-disable-next-line @next/next/no-img-element
            <img src={chosen.preview} alt={START.previewAlt} className={styles.preview} />
          ) : null}
          {chosen.small ? <p className={styles.note}>{START.small}</p> : null}
          {busy ? <p role="status">{busyLabel}</p> : null}
          <div className={styles.stack}>
            <Button
              full
              loading={busy}
              loadingLabel={busyLabel}
              onClick={() => ctx.withConsent(() => void sendPhoto())}
            >
              {START.use}
            </Button>
            <Button full variant="secondary" disabled={busy} onClick={reset}>
              {START.another}
            </Button>
          </div>
        </section>
      ) : (
        <>
          <section className={styles.section} aria-labelledby="wall-choose">
            <h2 id="wall-choose" className="visually-hidden">
              {START.title}
            </h2>
            <p className={styles.lede}>{START.tips}</p>
            <input
              ref={camera}
              type="file"
              accept={WALL_MIME.join(',')}
              capture="environment"
              className="visually-hidden"
              aria-label={START.takePhoto}
              data-input="camera"
              onChange={(e) => onPicked(e.target)}
            />
            <input
              ref={upload}
              type="file"
              accept={WALL_MIME.join(',')}
              className="visually-hidden"
              aria-label={START.upload}
              data-input="upload"
              onChange={(e) => onPicked(e.target)}
            />
            <div className={styles.stack}>
              <Button full onClick={() => camera.current?.click()}>
                {START.takePhoto}
              </Button>
              <Button full variant="secondary" onClick={() => upload.current?.click()}>
                {START.upload}
              </Button>
            </div>
          </section>
          <section className={styles.section} aria-labelledby="wall-samples">
            <h2 id="wall-samples" className="t-title-3">
              {START.samplesTitle}
            </h2>
            <p className={styles.meta}>{START.samplesLead}</p>
            <ul className={styles.samples}>
              {SAMPLES.map((s) => (
                <li key={s.file}>
                  <button
                    type="button"
                    className={styles.sample}
                    data-sample={s.file}
                    onClick={() => void pickSample(s.file)}
                  >
                    {/* A Tatva-owned sample photo served from this site. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={wallSampleSrc(s.file)} alt="" className={styles.sampleImage} />
                    <span className={styles.sampleLabel}>{s.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </>
  );
}
