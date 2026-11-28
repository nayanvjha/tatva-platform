'use client';

import {
  CATALOGUE_CATEGORY_LABEL,
  MATCH_LABEL_TEXT,
  type RedesignProducts,
  type RoomRedesign,
} from '@tatva/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useState } from 'react';
import type { AiContext } from '@/components/ai-helpers/AiFrame';
import { featureState } from '@/components/ai-helpers/ai-model';
import { AiTag } from '@/components/ai-helpers/parts';
import { workspacePath } from '@/components/ai-workspace/paths';
import { createProject } from '@/components/ai-workspace/workspace-client';
import { itemPath } from '@/components/products/paths';
import { ProductImage } from '@/components/products/ProductCard';
import { Button } from '@/components/ui/Button';
import { Banner } from '@/components/ui/Status';
import { CompareSlider } from './CompareSlider';
import { CONTINUE_WORKSPACE, RESULT, STAGES } from './copy';
import { WALL_START_PATH, fileSrc, wallDesignPath, wallResultPath } from './paths';
import { WallFrame } from './WallFrame';
import { readRedesign, readRedesignProducts, reviseRedesign, saveRedesign } from './wall-client';
import {
  WALL_POLL_MS,
  WALL_TEXT_MAX,
  appendWords,
  hasWords,
  reviseBody,
  variationFiles,
  wallError,
  wallOutcome,
  wallStage,
} from './wall-model';
import styles from './wall.module.css';

export function WallResultPage({ runId }: { runId: string }) {
  return (
    <WallFrame title={RESULT.title} here={wallResultPath(runId)}>
      {(ctx) => <WallResult ctx={ctx} runId={runId} />}
    </WallFrame>
  );
}

type Load =
  { k: 'loading' } | { k: 'ready'; redesign: RoomRedesign } | { k: 'failed'; gone: boolean };

/** One redesign, re-read every 3 s while it is queued or running, then left alone. */
export function useRedesign(runId: string) {
  const [load, setLoad] = useState<Load>({ k: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const r = await readRedesign(runId);
      if (!live) return;
      if (!r.ok) return setLoad({ k: 'failed', gone: r.status === 404 });
      setLoad({ k: 'ready', redesign: r.data });
      if (wallOutcome(r.data) === 'working') timer = setTimeout(() => void tick(), WALL_POLL_MS);
    };
    void tick();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [runId, attempt]);
  const reload = useCallback(() => setAttempt((a) => a + 1), []);
  const setRedesign = useCallback((r: RoomRedesign) => setLoad({ k: 'ready', redesign: r }), []);
  return { load, reload, setRedesign };
}

/**
 * Your designs: named stages while the run works (from its real progress), then the design over
 * the photo with a compare slider, the other designs as thumbnails, "Keep this one", Refine, and
 * the pieces in the look with their match labels. Only what the API returns is shown; no price.
 */
export function WallResult({ ctx, runId }: { ctx: AiContext; runId: string }) {
  const { load, reload, setRedesign } = useRedesign(runId);

  if (load.k === 'loading') return <p role="status">{RESULT.loading}</p>;
  if (load.k === 'failed')
    return (
      <Banner
        tone="danger"
        title={load.gone ? RESULT.gone : RESULT.loadFailed}
        action={
          load.gone ? (
            <Link href={WALL_START_PATH}>{RESULT.another}</Link>
          ) : (
            <div className={styles.actions}>
              <Button variant="secondary" size="sm" onClick={reload}>
                {RESULT.tryAgain}
              </Button>
            </div>
          )
        }
      />
    );

  const r = load.redesign;
  const outcome = wallOutcome(r);
  const again = r.set_id ? wallDesignPath(r.set_id) : WALL_START_PATH;
  if (outcome === 'working') return <Waiting redesign={r} />;
  if (outcome === 'blocked')
    return (
      <Banner
        tone="neutral"
        title={RESULT.blockedTitle}
        message={RESULT.blockedBody}
        action={<Link href={WALL_START_PATH}>{RESULT.another}</Link>}
      />
    );
  if (outcome === 'failed' || outcome === 'empty')
    return (
      <Banner
        tone="danger"
        title={outcome === 'failed' ? RESULT.failedTitle : RESULT.emptyTitle}
        message={
          outcome === 'empty'
            ? RESULT.emptyBody
            : r.run.error_code === 'STALE_RUN'
              ? RESULT.staleBody
              : r.run.error_code === 'PROVIDER_BAD_REQUEST'
                ? RESULT.badRequestBody
                : r.run.error_code === 'INPUT_REJECTED'
                  ? RESULT.inputRejectedBody
                  : r.run.error_code === 'CHECK_FAILED'
                    ? RESULT.checkFailedBody
                    : RESULT.failedBody
        }
        action={
          <div className={styles.actions}>
            <Link href={again}>{RESULT.tryAgain}</Link>
            <Link href={WALL_START_PATH}>{RESULT.another}</Link>
          </div>
        }
      />
    );
  return (
    <>
      {featureState(ctx.features, 'ai_workspace') === 'on' ? (
        <ContinueInWorkspace runId={r.run.id} />
      ) : null}
      <Done redesign={r} onSaved={setRedesign} />
    </>
  );
}

/**
 * ARD 04A: "Continue in Tatva AI Redesign" makes (or, the second time, reopens) a workspace project from
 * this run (`POST /workspace/projects { from_redesign_run_id }`) and opens it.
 */
export function ContinueInWorkspace({ runId }: { runId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function go() {
    setBusy(true);
    setFailed(false);
    const r = await createProject({ from_redesign_run_id: runId });
    if (r.ok) return router.push(workspacePath(r.data.id));
    setBusy(false);
    setFailed(true);
  }
  return (
    <div className={styles.actions} data-continue="workspace">
      <Button
        variant="secondary"
        size="sm"
        loading={busy}
        loadingLabel={CONTINUE_WORKSPACE.opening}
        onClick={() => void go()}
      >
        {CONTINUE_WORKSPACE.label}
      </Button>
      {failed ? <p role="alert">{CONTINUE_WORKSPACE.failed}</p> : null}
    </div>
  );
}

function Waiting({ redesign }: { redesign: RoomRedesign }) {
  const at = wallStage(redesign.run);
  const { concept, of } = redesign.run.progress;
  return (
    <section className={styles.card} role="status" aria-live="polite" data-state="working">
      <p className={styles.label}>{RESULT.working}</p>
      <ol className={styles.stages}>
        {STAGES.map((label, i) => (
          <li
            key={label}
            aria-current={i === at ? 'step' : undefined}
            data-done={i < at || undefined}
          >
            {label}
          </li>
        ))}
      </ol>
      {concept && of ? <p className={styles.meta}>{RESULT.designOf(concept, of)}</p> : null}
      <p className={styles.meta}>{RESULT.leave}</p>
    </section>
  );
}

function Done({
  redesign,
  onSaved,
}: {
  redesign: RoomRedesign;
  onSaved: (r: RoomRedesign) => void;
}) {
  const router = useRouter();
  const ids = useId();
  const files = variationFiles(redesign);
  const runId = redesign.run.id;
  const [shown, setShown] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const [keepError, setKeepError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [refining, setRefining] = useState(false);
  const [refineError, setRefineError] = useState<string | null>(null);
  const [products, setProducts] = useState<RedesignProducts | 'failed' | null>(null);

  useEffect(() => {
    let live = true;
    void readRedesignProducts(runId).then((p) => live && setProducts(p.ok ? p.data : 'failed'));
    return () => {
      live = false;
    };
  }, [runId]);

  const current = files[Math.min(shown, files.length - 1)]!;
  const kept = redesign.saved_file_id === current;

  async function keep() {
    setKeeping(true);
    setKeepError(null);
    const r = await saveRedesign(runId, current);
    setKeeping(false);
    if (!r.ok) return setKeepError(r.code === 'NETWORK' ? wallError(r) : RESULT.keepFailed);
    onSaved(r.data);
  }

  async function refine() {
    if (!text.trim()) return setRefineError(RESULT.refineNeedsWords);
    setRefining(true);
    setRefineError(null);
    const r = await reviseRedesign(runId, reviseBody(current, text));
    if (!r.ok) {
      setRefining(false);
      return setRefineError(wallError(r));
    }
    router.push(wallResultPath(r.data.run.id));
  }

  return (
    <>
      <div className={styles.actions}>
        <AiTag text={RESULT.tag} />
        <span className={styles.badge}>{RESULT.notPlan}</span>
      </div>

      <CompareSlider
        key={current}
        before={fileSrc(redesign.source_file_id)}
        after={fileSrc(current)}
        afterAlt={RESULT.variation(shown + 1)}
        onImageError={() => setImageFailed(true)}
      />
      {imageFailed ? <p className={styles.note}>{RESULT.imageFailed}</p> : null}

      {files.length > 1 ? (
        <div role="group" aria-label={RESULT.variations} className={styles.thumbs}>
          {files.map((f, i) => (
            <button
              key={f}
              type="button"
              className={styles.thumbButton}
              aria-pressed={i === shown}
              aria-label={RESULT.variation(i + 1)}
              onClick={() => setShown(i)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={fileSrc(f, 'thumb')} alt="" className={styles.thumb} />
            </button>
          ))}
        </div>
      ) : null}

      {kept ? (
        <p className={styles.kept} role="status">
          {RESULT.kept}
        </p>
      ) : (
        <Button
          full
          variant="secondary"
          loading={keeping}
          loadingLabel={RESULT.keeping}
          onClick={() => void keep()}
        >
          {RESULT.keep}
        </Button>
      )}
      {keepError ? <Banner tone="danger" urgent title={keepError} /> : null}

      <section className={styles.card} aria-labelledby={`${ids}-refine`}>
        <h2 id={`${ids}-refine`} className="t-title-3">
          {RESULT.refineTitle}
        </h2>
        <div className={styles.chips}>
          {RESULT.refineChips.map((c) => (
            <button
              key={c}
              type="button"
              className={styles.chip}
              aria-pressed={hasWords(text, c)}
              onClick={() => setText((t) => appendWords(t, c))}
            >
              {c}
            </button>
          ))}
        </div>
        <div className={styles.field}>
          <label htmlFor={`${ids}-refine-text`} className={styles.label}>
            {RESULT.refineLabel}
          </label>
          <textarea
            id={`${ids}-refine-text`}
            className={styles.textarea}
            value={text}
            rows={2}
            maxLength={WALL_TEXT_MAX}
            aria-describedby={`${ids}-refine-count`}
            onChange={(e) => setText(e.target.value.slice(0, WALL_TEXT_MAX))}
          />
          <p id={`${ids}-refine-count`} className={styles.meta} aria-live="polite">
            {`${text.length} of ${WALL_TEXT_MAX} characters`}
          </p>
        </div>
        {refineError ? <Banner tone="danger" urgent title={refineError} /> : null}
        <Button
          full
          loading={refining}
          loadingLabel={RESULT.refining}
          onClick={() => void refine()}
        >
          {RESULT.refine}
        </Button>
        <p className={styles.meta}>{RESULT.keepsPhoto}</p>
      </section>

      <Pieces products={products} />
    </>
  );
}

function Pieces({ products }: { products: RedesignProducts | 'failed' | null }) {
  const ids = useId();
  return (
    <section className={styles.section} aria-labelledby={`${ids}-pieces`}>
      <h2 id={`${ids}-pieces`} className="t-title-3">
        {RESULT.piecesTitle}
      </h2>
      {products === null ? <p role="status">{RESULT.loading}</p> : null}
      {products === 'failed' ? <p className={styles.meta}>{RESULT.piecesFailed}</p> : null}
      {products && products !== 'failed' ? (
        products.lines.length === 0 ? (
          <p className={styles.meta}>{RESULT.piecesEmpty}</p>
        ) : (
          <>
            <ul className={styles.pieces}>
              {products.lines.map((line, i) => (
                <li key={`${line.category}-${i}`} className={styles.piece} data-label={line.label}>
                  {line.product ? <ProductImage img={line.product.cover} size="card" /> : null}
                  <span className={styles.pieceText}>
                    <span className={styles.badge}>{MATCH_LABEL_TEXT[line.label]}</span>
                    {line.product ? (
                      <Link href={itemPath(line.product.id)} className={styles.pieceName}>
                        {line.product.name}
                      </Link>
                    ) : (
                      <span className={styles.pieceName}>{line.category_label}</span>
                    )}
                    {line.product ? (
                      <span className={styles.meta}>
                        {line.product.brand} · {CATALOGUE_CATEGORY_LABEL[line.product.category]}
                      </span>
                    ) : null}
                    <span className={styles.meta}>{line.note}</span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )
      ) : null}
      <p className={styles.meta}>{RESULT.noPrices}</p>
    </section>
  );
}
