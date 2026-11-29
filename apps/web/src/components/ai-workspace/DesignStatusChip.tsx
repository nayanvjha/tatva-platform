'use client';

/*
 * AI3-02: the honest status of a design ("Visual idea", "Early design", "Design with sizes" and so
 * on), a small neutral chip with one plain line beside it. Read from
 * `GET /workspace/projects/:id/design-status`. Nothing renders while it loads, when it fails, or
 * when the server has no such route: the chip is an extra, never a placeholder.
 */

import {
  DESIGN_OUTPUT_STATUS_HINTS,
  DESIGN_OUTPUT_STATUS_LABELS,
  outputLevel,
  type DesignOutputStatus,
  type WorkspaceDesignStatuses,
} from '@tatva/contracts';
import { OutputLevelBadge } from '@tatva/ui-web';
import { useEffect, useState } from 'react';
import type { MemberResult } from '@/lib/member-api';
import styles from './workspace.module.css';

export function DesignStatusChip({ status }: { status: DesignOutputStatus | null | undefined }) {
  if (!status) return null;
  // W1.01: the output level from the same status, through the one shared rule.
  const level = outputLevel({ designStatus: status });
  return (
    <>
      <p className={styles.statusRow} data-design-status={status}>
        <span className={styles.statusChip}>{DESIGN_OUTPUT_STATUS_LABELS[status]}</span>
        <span className={styles.meta}>{DESIGN_OUTPUT_STATUS_HINTS[status]}</span>
      </p>
      <OutputLevelBadge level={level.output_level} reason={level.output_level_reason} />
    </>
  );
}

/** Concept output ids and room ids to their status. */
export function statusMap(d: WorkspaceDesignStatuses): Map<string, DesignOutputStatus> {
  const m = new Map<string, DesignOutputStatus>();
  // Read defensively: a stubbed or odd answer gives no chip rather than a crash.
  for (const x of Array.isArray(d?.concepts) ? d.concepts : []) m.set(x.output_id, x.design_status);
  for (const x of Array.isArray(d?.rooms) ? d.rooms : [])
    m.set(x.design_project_id, x.design_status);
  return m;
}

/** The statuses of one project, loaded again when `key` changes; empty on a failure. */
export function useDesignStatuses(
  load: ((signal: AbortSignal) => Promise<MemberResult<WorkspaceDesignStatuses>>) | null,
  key: string,
): ReadonlyMap<string, DesignOutputStatus> {
  const [map, setMap] = useState<ReadonlyMap<string, DesignOutputStatus>>(() => new Map());
  useEffect(() => {
    if (!load) return;
    const ctl = new AbortController();
    void load(ctl.signal)
      .then((r) => {
        if (!ctl.signal.aborted) setMap(r.ok ? statusMap(r.data) : new Map());
      })
      .catch(() => {
        if (!ctl.signal.aborted) setMap(new Map());
      });
    return () => ctl.abort();
  }, [load, key]);
  return map;
}
