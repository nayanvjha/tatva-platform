import { createDb, type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { ServerEventsService } from '../common/analytics/server-events.service';
import { AuditService } from '../common/audit/audit.service';
import type { Tx } from '../common/database/transaction';
import { NTF } from '../modules/notifications/catalogue';
import { NotificationService } from '../modules/notifications/notification.service';
import {
  checkReason,
  done,
  fail,
  isUuid,
  parseArgs,
  staffBy,
  staffRefused,
  writeResult,
  type CliReasonLevel,
  type CliResult,
} from './cli-common';

/**
 * Data requests and the staff restore, by CLI only (MVP-D-119: ADM-22 and the restore screen are
 * not built; P14-PLAN §8, 08 §4.7):
 *   data:list --by <staff> [--kind deletion|export] [--view in_grace|due|exceptions|stale_exports|failed]
 *   data:resolve --by <staff> --id <request id> --resolution <resolution> --reason "<text>" [--note "<text>"]
 *   account:restore --by <staff> --user <user id> --reason "<text>"
 * The list shows ids, kind, status and age, never who asked or why (D-P14-53). The resolve rules
 * follow 08 §4.7.2 (D-P14-54); the restore is the member's own Restore done for them inside the
 * grace period (D-P14-55).
 */
const DAY_MS = 86_400_000;
const LIST_LIMIT = 100;
/** An export waiting this long counts as stale (08 §4.7.2 `[PROPOSED]` 5 days). */
const STALE_EXPORT_DAYS = 5;

const Kind = z.enum(['deletion', 'export']);
const View = z.enum(['in_grace', 'due', 'exceptions', 'stale_exports', 'failed']);
const Resolution = z.enum([
  'resume',
  'legal_hold',
  'cancelled',
  'completed_manually',
  'regenerated',
]);
type Resolution = z.infer<typeof Resolution>;

/** 08 §4.7.2: C1 for resume and regenerated, C2 for the rest. */
const RESOLUTION_REASON: Record<Resolution, CliReasonLevel> = {
  resume: 'C1',
  regenerated: 'C1',
  legal_hold: 'C2',
  cancelled: 'C2',
  completed_manually: 'C2',
};

const RESOLUTION_AUDIT: Record<Resolution, string> = {
  resume: 'data_request.exception_resolve',
  legal_hold: 'data_request.exception_resolve',
  cancelled: 'data_request.cancel',
  completed_manually: 'data_request.complete_manual',
  regenerated: 'data_request.export_retry',
};

interface RequestRow {
  id: string;
  user_id: string;
  kind: 'deletion' | 'export';
  status: string;
  requested_at: Date;
  execute_after: Date | null;
  resolution: Resolution | null;
}

export async function dataList(
  handle: DbHandle,
  input: { by?: string; kind?: string; view?: string; reason?: string },
): Promise<CliResult> {
  const kind = input.kind ? Kind.safeParse(input.kind) : null;
  if (kind && !kind.success) return fail('VALIDATION_FAILED', '--kind is deletion or export.');
  const view = input.view ? View.safeParse(input.view) : null;
  if (view && !view.success) {
    return fail(
      'VALIDATION_FAILED',
      '--view is in_grace, due, exceptions, stale_exports or failed.',
    );
  }
  // A read of ids needs no reason (P14-PLAN §8); the audit row still needs one (audit_reason_ck).
  const reason = input.reason?.trim() || 'data:list';
  return handle.db.transaction(async (tx) => {
    const staff = await staffBy(tx, input.by, ['ops', 'super_admin']);
    if (!staff) return staffRefused(['ops', 'super_admin']);
    const rows = (await tx.execute(sql`
      SELECT id, kind, status, requested_at, execute_after, resolution
        FROM data_requests
       WHERE (${kind?.data ?? null}::data_request_kind IS NULL OR kind = ${kind?.data ?? null}::data_request_kind)
         AND ${viewSql(view?.data ?? null)}
       ORDER BY requested_at
       LIMIT ${LIST_LIMIT}`)) as unknown as Omit<RequestRow, 'user_id'>[];
    await new AuditService().write(tx, {
      actor: { actorType: 'staff', actorId: staff.id, reason },
      action: 'data_request.list',
      entityType: 'data_request',
      after: { kind: kind?.data ?? null, view: view?.data ?? 'open', count: rows.length },
    });
    const now = Date.now();
    const lines = rows.map((r) =>
      [
        r.id,
        r.kind,
        r.status,
        `${Math.floor((now - new Date(r.requested_at).getTime()) / DAY_MS)}d`,
        r.execute_after ? `executes ${new Date(r.execute_after).toISOString()}` : '',
        r.resolution ? `last resolution ${r.resolution}` : '',
      ]
        .filter(Boolean)
        .join('  '),
    );
    const more = rows.length === LIST_LIMIT ? ` (first ${LIST_LIMIT})` : '';
    return done(`${rows.length} data request${rows.length === 1 ? '' : 's'}${more}.`, lines);
  });
}

/** No view lists every request that is not finished. */
function viewSql(view: z.infer<typeof View> | null) {
  switch (view) {
    case 'in_grace':
      return sql`kind = 'deletion' AND status = 'pending' AND execute_after > now()`;
    case 'due':
      return sql`kind = 'deletion' AND (status = 'processing' OR (status = 'pending' AND execute_after <= now()))`;
    case 'exceptions':
      return sql`status = 'exception'`;
    case 'stale_exports':
      return sql`kind = 'export' AND status = 'requested'
                 AND requested_at < now() - make_interval(days => ${STALE_EXPORT_DAYS})`;
    case 'failed':
      return sql`kind = 'export' AND status = 'failed'`;
    default:
      return sql`status IN ('pending', 'requested', 'processing', 'exception')`;
  }
}

export async function dataResolve(
  handle: DbHandle,
  input: { by?: string; id?: string; resolution?: string; reason?: string; note?: string },
): Promise<CliResult> {
  const resolution = Resolution.safeParse(input.resolution);
  if (!resolution.success) {
    return fail(
      'VALIDATION_FAILED',
      '--resolution is resume, legal_hold, cancelled, completed_manually or regenerated.',
    );
  }
  if (!input.id || !isUuid(input.id))
    return fail('VALIDATION_FAILED', '--id must be a request id.');
  const checked = checkReason(input.reason, RESOLUTION_REASON[resolution.data]);
  if ('error' in checked) return checked.error;
  // The resolution note is required by data_requests_resolution_ck; the reason stands in for it.
  const note = (input.note ?? checked.reason).trim();
  if (note.length === 0 || note.length > 1000) {
    return fail('VALIDATION_FAILED', '--note must be 1 to 1,000 characters.');
  }
  const id = input.id;
  const res = resolution.data;

  return handle.db.transaction(async (tx) => {
    const staff = await staffBy(tx, input.by, ['ops', 'super_admin']);
    if (!staff) return staffRefused(['ops', 'super_admin']);
    const [row] = (await tx.execute(sql`
      SELECT id, user_id, kind, status, requested_at, execute_after, resolution
        FROM data_requests WHERE id = ${id} FOR UPDATE`)) as unknown as RequestRow[];
    if (!row) return fail('NOT_FOUND', 'No data request with this id.');

    if (row.kind === 'export' || res === 'regenerated') {
      // Exports are a SHOULD not built in the MVP (SC-25); `regenerated` has nothing to retry.
      return fail(
        'ACTION_NOT_APPLICABLE',
        'Export requests are not built, so this does not apply.',
      );
    }
    const isLegalHold = row.status === 'exception' && row.resolution === 'legal_hold';
    // 08 §4.7.2 role scope: Ops resumes a report-caused exception and keeps an existing hold.
    const superOnly =
      res === 'cancelled' ||
      res === 'completed_manually' ||
      (res === 'legal_hold' && row.status === 'pending') ||
      (res === 'resume' && isLegalHold);
    if (superOnly && staff.role !== 'super_admin') return staffRefused(['super_admin']);

    const refusal = await resolveRefusal(tx, row, res);
    if (refusal) return refusal;

    const before = auditState(row.status, row.resolution, row.execute_after);
    let after: Record<string, unknown>;
    if (res === 'resume') {
      await tx.execute(sql`
        UPDATE data_requests SET status = 'pending', exception_note = NULL, resolution = 'resume',
               resolution_note = ${note}, resolved_at = now(), resolved_by_staff_id = ${staff.id}
         WHERE id = ${id}`);
      after = auditState('pending', 'resume', row.execute_after);
    } else if (res === 'legal_hold') {
      await tx.execute(sql`
        UPDATE data_requests SET status = 'exception', exception_note = ${note},
               resolution = 'legal_hold', resolution_note = ${note}, resolved_at = now(),
               resolved_by_staff_id = ${staff.id}
         WHERE id = ${id}`);
      after = auditState('exception', 'legal_hold', row.execute_after);
    } else if (res === 'cancelled') {
      await tx.execute(sql`
        UPDATE data_requests SET status = 'cancelled', cancelled_at = now(), resolution = 'cancelled',
               resolution_note = ${note}, resolved_at = now(), resolved_by_staff_id = ${staff.id}
         WHERE id = ${id}`);
      await restoreUserStatus(tx, row.user_id);
      await new NotificationService(handle).emit(tx, {
        userId: row.user_id,
        copy: NTF.deletionCancelled(),
        entity: { type: 'data_request', id },
        dedupeKey: `ntf38:${id}`,
      });
      after = auditState('cancelled', 'cancelled', row.execute_after);
    } else {
      await tx.execute(sql`
        UPDATE data_requests SET status = 'completed', completed_at = now(),
               resolution = 'completed_manually', resolution_note = ${note}, resolved_at = now(),
               resolved_by_staff_id = ${staff.id}
         WHERE id = ${id}`);
      after = auditState('completed', 'completed_manually', row.execute_after);
    }

    await new AuditService().write(tx, {
      actor: { actorType: 'staff', actorId: staff.id, reason: checked.reason },
      action: RESOLUTION_AUDIT[res],
      entityType: 'data_request',
      entityId: id,
      before,
      after: { ...after, resolution_requested: res },
    });
    // 08 §4.7.2 analytics: only the final states are events.
    if (res === 'cancelled' || res === 'completed_manually') {
      await new ServerEventsService().write(tx, { staffId: staff.id }, 'data_request_resolved', {
        request_id: id,
        kind: 'deletion',
        resolution: res,
        resolved_by: 'staff',
        days_open: Math.floor((Date.now() - new Date(row.requested_at).getTime()) / DAY_MS),
      });
    }
    return done(RESOLVED_MESSAGE[res]);
  });
}

const RESOLVED_MESSAGE: Record<Exclude<Resolution, 'regenerated'>, string> = {
  resume: 'Resumed: the deletion job erases the account at its next run.',
  legal_hold: 'Held: the deletion stays stopped until it is resumed.',
  cancelled: 'Cancelled: the account is restored and the member was told in the app.',
  completed_manually: 'Recorded as completed by hand.',
};

async function resolveRefusal(tx: Tx, row: RequestRow, res: Resolution): Promise<CliResult | null> {
  const invalid = (message: string) => fail('INVALID_STATE', message);
  if (res === 'resume') {
    if (row.status !== 'exception') return invalid('Only an exception can be resumed.');
    const [open] = (await tx.execute(sql`
      SELECT 1 AS one FROM reports WHERE subject_user_id = ${row.user_id} AND status = 'in_review'
       LIMIT 1`)) as unknown as unknown[];
    if (open) {
      return invalid('A report naming this member is still in review (exception_cause_open).');
    }
    return null;
  }
  if (res === 'legal_hold' || res === 'cancelled') {
    if (row.status !== 'pending' && row.status !== 'exception') {
      return invalid(
        `This request is ${row.status}; only a pending request or an exception applies.`,
      );
    }
    if (res === 'legal_hold' && row.status === 'exception' && row.resolution === 'legal_hold') {
      return invalid('This request is already on legal hold.');
    }
    return null;
  }
  if (row.status !== 'exception') return invalid('Only an exception can be completed by hand.');
  const [user] = (await tx.execute(sql`
    SELECT status FROM users WHERE id = ${row.user_id}`)) as unknown as { status: string }[];
  if (user?.status !== 'deleted') {
    return invalid('The account is not erased yet; run the erasure steps first.');
  }
  return null;
}

/** 08 §4.7.2 before and after: the exception note is never copied into the audit row. */
function auditState(status: string, resolution: string | null, executeAfter: Date | null) {
  return {
    status,
    resolution,
    exception_note: status === 'exception' ? '[redacted]' : null,
    execute_after: executeAfter ? new Date(executeAfter).toISOString() : null,
  };
}

/** The member's own Restore (DeletionService.restore): still suspended if they were. */
async function restoreUserStatus(tx: Tx, userId: string): Promise<string> {
  const [user] = (await tx.execute(sql`
    UPDATE users SET status = CASE WHEN suspended_at IS NOT NULL THEN 'suspended'::user_status
                                   ELSE 'active'::user_status END
     WHERE id = ${userId} AND status = 'deletion_pending'
    RETURNING status`)) as unknown as { status: string }[];
  return user?.status ?? 'unchanged';
}

/**
 * Support restores an account inside the grace period (MVP-D-119). Refused once the grace period
 * has ended or J-10 has started (`processing` or `completed`), and for a request on hold.
 */
export async function accountRestore(
  handle: DbHandle,
  input: { by?: string; user?: string; reason?: string },
): Promise<CliResult> {
  if (!input.user || !isUuid(input.user))
    return fail('VALIDATION_FAILED', '--user must be a user id.');
  const checked = checkReason(input.reason, 'C1');
  if ('error' in checked) return checked.error;
  const userId = input.user;
  return handle.db.transaction(async (tx) => {
    const staff = await staffBy(tx, input.by, ['support', 'ops', 'super_admin']);
    if (!staff) return staffRefused(['support', 'ops', 'super_admin']);
    const [request] = (await tx.execute(sql`
      SELECT id, status, requested_at, execute_after, execute_after > now() AS in_grace
        FROM data_requests
       WHERE user_id = ${userId} AND kind = 'deletion'
       ORDER BY requested_at DESC LIMIT 1
       FOR UPDATE`)) as unknown as {
      id: string;
      status: string;
      requested_at: Date;
      execute_after: Date;
      in_grace: boolean;
    }[];
    if (!request) return fail('NOT_FOUND', 'This member has no deletion request.');
    if (request.status !== 'pending') {
      return fail(
        'INVALID_STATE',
        `The deletion is ${request.status}; it can no longer be restored.`,
      );
    }
    if (!request.in_grace) {
      return fail(
        'INVALID_STATE',
        'The grace period has ended; the account can no longer be restored.',
      );
    }
    await tx.execute(sql`
      UPDATE data_requests SET status = 'cancelled', cancelled_at = now() WHERE id = ${request.id}`);
    const restored = await restoreUserStatus(tx, userId);
    await new NotificationService(handle).emit(tx, {
      userId,
      copy: NTF.deletionCancelled(),
      entity: { type: 'data_request', id: request.id },
      dedupeKey: `ntf38:${request.id}`,
    });
    await new AuditService().write(tx, {
      actor: { actorType: 'staff', actorId: staff.id, reason: checked.reason },
      action: 'deletion.restored_by_staff',
      entityType: 'data_request',
      entityId: request.id,
      before: { status: 'pending', user_status: 'deletion_pending' },
      after: {
        status: 'cancelled',
        user_status: restored,
        days_into_grace: Math.floor(
          (Date.now() - new Date(request.requested_at).getTime()) / DAY_MS,
        ),
      },
    });
    return done(
      `Restored: the account is ${restored} again and the member was told in the app. ` +
        'They sign in again to use it.',
    );
  });
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const a = parseArgs(rest);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const handle = createDb({ url, max: 1, applicationName: 'tatva-cli' });
  try {
    const result =
      command === 'list'
        ? await dataList(handle, a)
        : command === 'resolve'
          ? await dataResolve(handle, a)
          : command === 'restore'
            ? await accountRestore(handle, a)
            : fail(
                'UNKNOWN_COMMAND',
                'usage: data:list | data:resolve | account:restore (see source)',
              );
    writeResult(result);
  } finally {
    await handle.close();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
