'use client';

import { AdminAiRunDetail } from '@tatva/contracts';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useOnline } from '@/components/ui/useOnline';
import { AccessReasonDialog } from '@/components/verification/AccessReason';
import { AdminApiError, adminRead, isSignedOut, OFFLINE_LINE } from '@/lib/admin-client';
import { AI_ADMIN_COPY } from '@/lib/ai-admin-model';
import styles from './ai.module.css';

/** The params region as drawn (pure, so render tests can draw both states). */
export function RunParamsPanel({
  params,
  paramKeys,
  problem = null,
  disabled = false,
  onShow,
  onHide,
}: {
  params: Record<string, unknown> | null;
  paramKeys: string[];
  problem?: string | null;
  disabled?: boolean;
  onShow?: () => void;
  onHide?: () => void;
}) {
  return (
    <section aria-label={AI_ADMIN_COPY.params} className={styles.output}>
      <h2 className="t-title-3">{AI_ADMIN_COPY.params}</h2>
      {params === null ? (
        <>
          <p className={styles.outputLine}>{AI_ADMIN_COPY.paramsHidden}</p>
          <p className={styles.outputLine}>
            Keys: {paramKeys.length ? paramKeys.join(', ') : 'none'}
          </p>
          <Button variant="secondary" size="sm" disabled={disabled} onClick={onShow}>
            {AI_ADMIN_COPY.paramsShow}
          </Button>
        </>
      ) : (
        <>
          <pre className={styles.outputData}>{JSON.stringify(params, null, 2)}</pre>
          <Button variant="tertiary" size="sm" onClick={onHide}>
            {AI_ADMIN_COPY.paramsHide}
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

/**
 * Run params behind an access reason (prompt 13 E "Observability" 3): reads
 * `GET /admin/ai/runs/:id?include=params` with `X-Access-Reason`; the API writes the audit row.
 */
export function RunParamsGate({ runId, paramKeys }: { runId: string; paramKeys: string[] }) {
  const online = useOnline();
  const [params, setParams] = useState<Record<string, unknown> | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function open(reason: string) {
    setBusy(true);
    setProblem(null);
    try {
      const d = await adminRead(`/ai/runs/${runId}?include=params`, AdminAiRunDetail, {
        accessReason: reason,
      });
      setParams(d.params ?? {});
    } catch (err) {
      if (!isSignedOut(err)) {
        setProblem(
          err instanceof AdminApiError && err.code === 'NETWORK'
            ? OFFLINE_LINE
            : AI_ADMIN_COPY.paramsFailed,
        );
      }
    } finally {
      setAsking(false);
      setBusy(false);
    }
  }

  return (
    <>
      <RunParamsPanel
        params={params}
        paramKeys={paramKeys}
        problem={!online && params === null ? OFFLINE_LINE : problem}
        disabled={!online}
        onShow={() => setAsking(true)}
        onHide={() => setParams(null)}
      />
      <AccessReasonDialog
        open={asking}
        kind="ai_params"
        submitting={busy}
        onConfirm={(r) => void open(r)}
        onClose={() => setAsking(false)}
      />
    </>
  );
}
