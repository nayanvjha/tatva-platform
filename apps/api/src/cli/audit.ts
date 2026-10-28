import { createDb, type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { AuditService } from '../common/audit/audit.service';
import {
  checkReason,
  done,
  fail,
  isUuid,
  parseArgs,
  staffBy,
  staffRefused,
  writeResult,
  type CliResult,
} from './cli-common';

/**
 * Read the audit log by CLI (ADM-18 is not built, MVP-D-119; 12 §7.4 gives all rows to Super
 * admin only, so Ops and Support have no CLI read, D-P14-56):
 *   audit:query --by <staff> --reason "<text>" [--actor <id>] [--action <name or prefix.*>]
 *     [--entity <type>[:<id>]] [--from <ISO time>] [--to <ISO time>] [--limit 1..500] [--json]
 * Newest first. The query itself is audited (`audit.query`, filters only, never the rows).
 */
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;

interface AuditRow {
  id: string;
  created_at: Date;
  actor_type: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  reason: string | null;
  before: unknown;
  after: unknown;
}

export interface AuditQueryInput {
  by?: string;
  reason?: string;
  actor?: string;
  action?: string;
  entity?: string;
  from?: string;
  to?: string;
  limit?: string;
  json?: string;
}

export async function auditQuery(handle: DbHandle, input: AuditQueryInput): Promise<CliResult> {
  const checked = checkReason(input.reason, 'R');
  if ('error' in checked) return checked.error;
  if (input.actor && !isUuid(input.actor))
    return fail('VALIDATION_FAILED', '--actor must be an id.');
  const action = input.action?.trim();
  if (action && !/^[a-z0-9_.]+(\.\*)?$/.test(action)) {
    return fail('VALIDATION_FAILED', '--action is a dotted name, or a prefix ending in .*');
  }
  const [entityType, entityId] = (input.entity ?? '').split(':');
  if (entityType && !/^[a-z_]+$/.test(entityType)) {
    return fail('VALIDATION_FAILED', '--entity is a type such as user, or type:id.');
  }
  if (entityId !== undefined && !isUuid(entityId)) {
    return fail('VALIDATION_FAILED', 'The id in --entity type:id must be an id.');
  }
  const from = input.from ? new Date(input.from) : null;
  const to = input.to ? new Date(input.to) : null;
  if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) {
    return fail(
      'VALIDATION_FAILED',
      '--from and --to are ISO times, such as 2026-10-28T09:00:00Z.',
    );
  }
  const limit = input.limit === undefined ? DEFAULT_LIMIT : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    return fail('VALIDATION_FAILED', `--limit is 1 to ${MAX_LIMIT}.`);
  }
  const asJson = input.json === 'true';
  const actionExact = action && !action.endsWith('.*') ? action : null;
  const actionPrefix = action?.endsWith('.*') ? `${action.slice(0, -1)}%` : null;

  return handle.db.transaction(async (tx) => {
    const staff = await staffBy(tx, input.by, ['super_admin']);
    if (!staff) return staffRefused(['super_admin']);
    const rows = (await tx.execute(sql`
      SELECT id::text, created_at, actor_type, actor_id, action, entity_type, entity_id, reason,
             before, after
        FROM audit_log
       WHERE (${input.actor ?? null}::uuid IS NULL OR actor_id = ${input.actor ?? null}::uuid)
         AND (${actionExact}::text IS NULL OR action = ${actionExact}::text)
         AND (${actionPrefix}::text IS NULL OR action LIKE ${actionPrefix}::text)
         AND (${entityType || null}::text IS NULL OR entity_type = ${entityType || null}::text)
         AND (${entityId ?? null}::uuid IS NULL OR entity_id = ${entityId ?? null}::uuid)
         AND (${from?.toISOString() ?? null}::timestamptz IS NULL OR created_at >= ${from?.toISOString() ?? null}::timestamptz)
         AND (${to?.toISOString() ?? null}::timestamptz IS NULL OR created_at < ${to?.toISOString() ?? null}::timestamptz)
       ORDER BY created_at DESC, id DESC
       LIMIT ${limit}`)) as unknown as AuditRow[];
    await new AuditService().write(tx, {
      actor: { actorType: 'staff', actorId: staff.id, reason: checked.reason },
      action: 'audit.query',
      entityType: 'audit_log',
      after: {
        actor: input.actor ?? null,
        action: action ?? null,
        entity_type: entityType || null,
        entity_id: entityId ?? null,
        from: from?.toISOString() ?? null,
        to: to?.toISOString() ?? null,
        limit,
        returned: rows.length,
      },
    });
    const lines = rows.map((r) => {
      const at = new Date(r.created_at).toISOString();
      if (asJson) return JSON.stringify({ ...r, created_at: at });
      const actor = r.actor_id ? `${r.actor_type}:${r.actor_id}` : r.actor_type;
      const entity = r.entity_id ? `${r.entity_type}:${r.entity_id}` : r.entity_type;
      return `${at}  ${actor}  ${r.action}  ${entity}${r.reason ? `  reason: ${r.reason}` : ''}`;
    });
    const summary = `${rows.length} row${rows.length === 1 ? '' : 's'}, newest first.`;
    // In JSON mode every line, the summary too, parses on its own.
    return done(asJson ? JSON.stringify({ returned: rows.length }) : summary, lines);
  });
}

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2));
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const handle = createDb({ url, max: 1, applicationName: 'tatva-cli' });
  try {
    writeResult(await auditQuery(handle, a));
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
