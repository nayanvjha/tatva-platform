'use client';

import type { PlanScene, PlanValidationReport } from '@tatva/contracts';
import { deviceReport } from '@tatva/design';
import { useEffect, useMemo, useState } from 'react';
import { Modal } from '../Modal';
import styles from '../studio.module.css';
import { reportOf } from './review-client';
import { ValidationReport } from './ValidationReport';

/**
 * DS-053 item 16 (BF-141 item 5): the check report in a full-width dialog. A plan in the account is
 * read from `GET /plans/:id/report` (the server's own reading of the stored version); a plan on
 * this device only is checked here with `version: null`. A network error says so with a retry.
 */
export function ReportDialog({
  open,
  onClose,
  accountPlanId,
  scene,
  reviewNotes,
}: {
  open: boolean;
  onClose: () => void;
  accountPlanId: string | null;
  scene: PlanScene;
  reviewNotes?: ReadonlyMap<string, string[]>;
}) {
  const [fetched, setFetched] = useState<PlanValidationReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  // A plan on this device only is checked here (no network); `version` is null.
  const device = useMemo(
    () =>
      open && !accountPlanId
        ? deviceReport(scene, new Date().toISOString().replace(/\.\d{3}Z$/, '.000Z'))
        : null,
    [open, accountPlanId, scene],
  );
  useEffect(() => {
    if (!open || !accountPlanId) return;
    let live = true;
    void reportOf(accountPlanId).then((r) => {
      if (!live) return;
      setFailed(!r.ok);
      setFetched(r.ok ? r.data : null);
    });
    return () => {
      live = false;
    };
  }, [open, accountPlanId, tick]);
  const report = accountPlanId ? fetched : device;
  return (
    <Modal open={open} onClose={onClose} title="Check report" wide sheet>
      {failed ? (
        <p role="alert" className={styles.notice}>
          This report could not be made: try again{' '}
          <button
            type="button"
            className={styles.linkBtn}
            onClick={() => {
              setFailed(false);
              setTick((t) => t + 1);
            }}
          >
            Try again
          </button>
        </p>
      ) : report ? (
        <ValidationReport report={report} scene={scene} {...(reviewNotes ? { reviewNotes } : {})} />
      ) : (
        <p role="status">Checking the plan</p>
      )}
    </Modal>
  );
}
