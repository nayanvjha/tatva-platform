'use client';

import {
  AdminAiRunList,
  AdminFileLink,
  type AdminAiRunsQuery,
  type AdminFileLink as FileLink,
} from '@tatva/contracts';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useOnline } from '@/components/ui/useOnline';
import { AccessReasonDialog } from '@/components/verification/AccessReason';
import { AdminApiError, adminRead, isSignedOut, OFFLINE_LINE } from '@/lib/admin-client';
import { hrefWith } from '@/lib/admin-list';
import { outputFileIds } from '@/lib/ai-model';
import styles from './ai.module.css';

/** What the output region shows. The output is held only in this component's state. */
export type OutputView =
  | { kind: 'hidden' }
  | { kind: 'shown'; output: Record<string, unknown> | null; images: FileLink[] };

export const OUTPUT_COPY = {
  hidden:
    'The output is hidden. Opening it needs an access reason, recorded with your name in the audit log.',
  show: 'Show output',
  hide: 'Hide output',
  empty: 'This run has no output.',
  gone: 'This run is no longer in the list. Reload the page and try again.',
  failed: "We couldn't open the output. Try again.",
  forbidden: 'Opening Tatva AI outputs needs the Ops role.',
  imageAlt: (n: number) => `Tatva AI output image ${n}`,
} as const;

/** The refused-read line. */
export function outputProblem(err: unknown): string {
  if (err instanceof AdminApiError) {
    if (err.code === 'NETWORK') return OFFLINE_LINE;
    if (err.status === 403) return OUTPUT_COPY.forbidden;
  }
  return OUTPUT_COPY.failed;
}

/**
 * The output region as drawn (pure, so the render tests can draw both states). Hidden: the
 * reason line and "Show output"; no image, no output data and no file link are in the page.
 */
export function AiOutputPanel({
  view,
  problem = null,
  disabled = false,
  onShow,
  onHide,
}: {
  view: OutputView;
  problem?: string | null;
  disabled?: boolean;
  onShow?: () => void;
  onHide?: () => void;
}) {
  return (
    <section aria-label="Tatva AI output" className={styles.output}>
      {view.kind === 'hidden' ? (
        <>
          <p className={styles.outputLine}>{OUTPUT_COPY.hidden}</p>
          <Button variant="secondary" size="sm" disabled={disabled} onClick={onShow}>
            {OUTPUT_COPY.show}
          </Button>
        </>
      ) : (
        <>
          {view.images.length > 0 ? (
            <div className={styles.outputImages}>
              {view.images.map((img, i) => (
                // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, not a static asset
                <img
                  key={img.url}
                  className={styles.outputImage}
                  src={img.url}
                  alt={OUTPUT_COPY.imageAlt(i + 1)}
                  width={img.width ?? undefined}
                  height={img.height ?? undefined}
                  referrerPolicy="no-referrer"
                />
              ))}
            </div>
          ) : null}
          {view.output ? (
            <pre className={styles.outputData}>{JSON.stringify(view.output, null, 2)}</pre>
          ) : (
            <p className={styles.outputLine}>{OUTPUT_COPY.empty}</p>
          )}
          <Button variant="tertiary" size="sm" onClick={onHide}>
            {OUTPUT_COPY.hide}
          </Button>
        </>
      )}
      {problem ? (
        <p className={styles.outputLine} role="alert">
          {problem}
        </p>
      ) : null}
    </section>
  );
}

/** Audited private read of one output image (08 section 4.4.3), with the same reason. */
async function signedImage(fileId: string, reason: string): Promise<FileLink | null> {
  try {
    return await adminRead(`/files/${fileId}`, AdminFileLink, { accessReason: reason });
  } catch {
    return null;
  }
}

/**
 * The output behind its access reason (prompt 09 sections 9 and 10 item 10): closed by default;
 * "Show output" asks why, then reads `GET /admin/ai/runs?include=output` with `X-Access-Reason`
 * (the API writes the audit row), picks this run from the same page and opens any output images
 * through the audited file read. "Hide output", leaving the page or a new run forgets it.
 */
export function AiOutputGate({
  runId,
  query,
}: {
  runId: string;
  /** The list page the run came from, so the audited read returns the same rows. */
  query: Pick<AdminAiRunsQuery, 'capability' | 'status' | 'cursor'>;
}) {
  const online = useOnline();
  const [view, setView] = useState<OutputView>({ kind: 'hidden' });
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [shownFor, setShownFor] = useState(runId);
  if (shownFor !== runId) {
    setShownFor(runId);
    setView({ kind: 'hidden' });
    setProblem(null);
  }

  async function open(reason: string) {
    setBusy(true);
    setProblem(null);
    try {
      const list = await adminRead(
        hrefWith('/ai/runs', { ...query, include: 'output' }),
        AdminAiRunList,
        { accessReason: reason },
      );
      const row = list.data.find((r) => r.id === runId);
      if (!row) {
        setProblem(OUTPUT_COPY.gone);
      } else {
        const output = row.output ?? null;
        const links = await Promise.all(outputFileIds(output).map((f) => signedImage(f, reason)));
        setView({ kind: 'shown', output, images: links.filter((l): l is FileLink => !!l) });
      }
      setAsking(false);
    } catch (err) {
      if (!isSignedOut(err)) setProblem(outputProblem(err));
      setAsking(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <AiOutputPanel
        view={view}
        problem={!online && view.kind === 'hidden' ? OFFLINE_LINE : problem}
        disabled={!online}
        onShow={() => setAsking(true)}
        onHide={() => setView({ kind: 'hidden' })}
      />
      <AccessReasonDialog
        open={asking}
        kind="ai_output"
        submitting={busy}
        onConfirm={(r) => void open(r)}
        onClose={() => setAsking(false)}
      />
    </>
  );
}
