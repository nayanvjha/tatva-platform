/*
 * AI3-02: the honest status of a design ("Visual idea", "Early design", "Design with sizes" and so
 * on), a small neutral chip with one plain line under it. The status comes from
 * `GET /workspace/projects/:id/design-status` (a new route, so installed builds that parse the run
 * and the report strictly are untouched). Nothing renders while it loads, when it fails, or when
 * an older server has no such route: the chip is an extra, never a placeholder.
 */

import {
  DESIGN_OUTPUT_STATUS_HINTS,
  DESIGN_OUTPUT_STATUS_LABELS,
  type DesignOutputStatus,
  type WorkspaceDesignStatuses,
} from '@tatva/contracts';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import type { WsResult } from '@/lib/workspace';
import { WsText } from './ws-kit';

export function DesignStatusChip({
  status,
  hint = true,
  testID = 'ws-design-status',
}: {
  status: DesignOutputStatus | null | undefined;
  /** The one-line explanation under the chip (the report shows it; a tight row may not). */
  hint?: boolean;
  testID?: string;
}) {
  if (!status) return null;
  const label = DESIGN_OUTPUT_STATUS_LABELS[status];
  return (
    <View style={s.wrap} testID={testID}>
      <View
        style={s.chip}
        accessible
        accessibilityRole="text"
        accessibilityLabel={`Design status: ${label}`}
      >
        <WsText variant="caption">{label}</WsText>
      </View>
      {hint ? (
        <WsText variant="caption" tone="secondary">
          {DESIGN_OUTPUT_STATUS_HINTS[status]}
        </WsText>
      ) : null}
    </View>
  );
}

/**
 * The statuses of one project's concepts and rooms, loaded again when `key` changes (the screen
 * passes the made concept ids). An empty map on a failure, so no chip shows.
 */
export function useDesignStatuses(
  load: ((signal: AbortSignal) => Promise<WsResult<WorkspaceDesignStatuses>>) | null,
  key: string,
): ReadonlyMap<string, DesignOutputStatus> {
  const [map, setMap] = useState<ReadonlyMap<string, DesignOutputStatus>>(new Map());
  useEffect(() => {
    if (!load) return;
    const ctl = new AbortController();
    void load(ctl.signal).then((r) => {
      if (ctl.signal.aborted) return;
      setMap(r.ok ? statusMap(r.data) : new Map());
    });
    return () => ctl.abort();
  }, [load, key]);
  return map;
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

const s = StyleSheet.create({
  wrap: { gap: space[4], alignItems: 'flex-start' },
  chip: {
    paddingHorizontal: space[8],
    paddingVertical: space[2],
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
    backgroundColor: c.surfaceCard,
  },
});
