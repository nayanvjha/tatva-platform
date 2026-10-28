import {
  AdminDashboard,
  AdminReportList,
  AdminVerificationList,
  MaintenanceSetting,
  type AdminModerationQueueItem,
  type AdminVerificationRow,
} from '@tatva/contracts';
import type { ZodType } from 'zod';

type QueueReport = Extract<AdminModerationQueueItem, { kind: 'report' }>;
type QueueHeld = Extract<AdminModerationQueueItem, { kind: 'held_image' }>;

/** What ADM-02 draws: the counts, up to five oldest items per queue, and the maintenance setting. */
export interface TodayData {
  dashboard: AdminDashboard;
  verifications: AdminVerificationRow[];
  reports: QueueReport[];
  held: QueueHeld[];
  /** Super admin only (08 row 42); null for the others. */
  maintenance: MaintenanceSetting | null;
}

/** A read that answers null when it fails, so one queue's rows never take the page down. */
export type TodayRead = <T>(path: string, schema: ZodType<T>) => Promise<T | null>;

const OLDEST = 5;

/**
 * Reads Today. The dashboard is required (without it the page shows "Load failed"); the rows
 * are read only for queues with items, from the queues' own list routes (the dashboard carries
 * counts only, 12 §3.2). Reports and held images come oldest first within severity (D-P14-06).
 */
export async function loadToday(
  read: TodayRead,
  role: 'ops' | 'support' | 'super_admin',
): Promise<TodayData | null> {
  const dashboard = await read('/dashboard', AdminDashboard);
  if (!dashboard) return null;
  const v = dashboard.verifications;
  const r = dashboard.reports;
  const [verifications, reports, held, maintenance] = await Promise.all([
    role !== 'support' && v && v.pending + v.re_review > 0
      ? read('/verifications?status=pending', AdminVerificationList)
      : null,
    r && r.open + r.in_review > 0
      ? read(`/reports?filter=reports&limit=${OLDEST}`, AdminReportList)
      : null,
    (dashboard.held_images?.count ?? 0) > 0
      ? read(`/reports?filter=held_images&limit=${OLDEST}`, AdminReportList)
      : null,
    role === 'super_admin' ? read('/settings/maintenance', MaintenanceSetting) : null,
  ]);
  return {
    dashboard,
    verifications: (verifications?.items ?? []).slice(0, OLDEST),
    reports: (reports?.data ?? []).filter((i): i is QueueReport => i.kind === 'report'),
    held: (held?.data ?? []).filter((i): i is QueueHeld => i.kind === 'held_image'),
    maintenance,
  };
}

export type { QueueHeld, QueueReport };
