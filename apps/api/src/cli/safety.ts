import { createDb, readyImageSql, refreshPortfolioCompleteness, type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { AuditService } from '../common/audit/audit.service';
import { runnerOf, type Tx } from '../common/database/transaction';

/**
 * Undo a hold made by reports, by CLI only, for staging clean-up after a test walk (D-P10-30,
 * C-16). In the product only Ops and Super Admin restore content, from the P14 console
 * (MVP-D-079); this never becomes an HTTP route.
 *   safety:cli restore --target <message|portfolio_project|portfolio_image> --id <uuid>
 *     --by <staff email> --reason "<at least 10 characters>"
 * Only a hold that reports caused can be undone here (an automated hold with a report). The
 * reports stay open for P14. Writes a staff `restore` action and an audit row with the reason.
 * Nothing personal is printed.
 */
const Email = z.string().trim().toLowerCase().email().max(254);
const Reason = z.string().trim().min(10).max(500);
const TargetType = z.enum(['message', 'portfolio_project', 'portfolio_image']);
const Id = z.uuid();

export type SafetyCliResult =
  | { ok: true; message: string }
  | { ok: false; code: 'NOT_FOUND' | 'INVALID_STATE' | 'STAFF_ROLE_REQUIRED'; message: string };

async function staffByEmail(tx: Tx, email: string) {
  const [row] = (await tx.execute(sql`
    SELECT id, role, status FROM staff WHERE email = ${email}`)) as unknown as {
    id: string;
    role: string;
    status: string;
  }[];
  if (!row || row.status !== 'active' || row.role === 'support') return null;
  return row;
}

export async function restoreHold(
  handle: DbHandle,
  input: { target: string; id: string; by: string; reason: string },
): Promise<SafetyCliResult> {
  const target = TargetType.parse(input.target);
  const id = Id.parse(input.id);
  const by = Email.parse(input.by);
  const reason = Reason.parse(input.reason);
  return handle.db.transaction(async (tx) => {
    const staff = await staffByEmail(tx, by);
    if (!staff) {
      return {
        ok: false,
        code: 'STAFF_ROLE_REQUIRED',
        message: 'The --by staff member must be an active ops or super admin.',
      } as const;
    }
    const [hold] = (await tx.execute(sql`
      SELECT subject_user_id FROM moderation_actions
       WHERE target_type = ${target}::moderation_target AND target_id = ${id}
         AND source = 'automated' AND action = 'hold' AND report_id IS NOT NULL
       ORDER BY created_at DESC LIMIT 1`)) as unknown as { subject_user_id: string | null }[];
    if (!hold) {
      return {
        ok: false,
        code: 'NOT_FOUND',
        message: 'No hold made by reports was found for this target.',
      } as const;
    }

    let restored: string;
    if (target === 'message') {
      const rows = (await tx.execute(sql`
        UPDATE messages SET moderation_hidden_at = NULL
         WHERE id = ${id} AND moderation_hidden_at IS NOT NULL RETURNING id`)) as unknown as unknown[];
      if (rows.length === 0) return notHeld();
      restored = 'The message is visible again.';
    } else if (target === 'portfolio_project') {
      const rows = (await tx.execute(sql`
        UPDATE portfolio_projects pp SET status = 'published'
         WHERE pp.id = ${id} AND pp.status = 'held_for_review' AND pp.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM portfolio_images pi JOIN files f ON f.id = pi.file_id
                        WHERE pi.project_id = pp.id AND ${sql.raw(readyImageSql('pi', 'f'))})
        RETURNING id`)) as unknown as unknown[];
      if (rows.length === 0) return notHeld();
      restored = 'The project is published again.';
    } else {
      const [img] = (await tx.execute(sql`
        SELECT pi.file_id, pp.id AS project_id, pp.professional_id
          FROM portfolio_images pi JOIN portfolio_projects pp ON pp.id = pi.project_id
         WHERE pi.id = ${id} FOR UPDATE OF pp`)) as unknown as {
        file_id: string;
        project_id: string;
        professional_id: string;
      }[];
      if (!img) return notHeld();
      const rows = (await tx.execute(sql`
        UPDATE files SET moderation_status = 'approved'
         WHERE id = ${img.file_id} AND moderation_status = 'flagged' RETURNING id`)) as unknown as unknown[];
      if (rows.length === 0) return notHeld();
      // A project the photo's hold had held goes back to published when it has a ready photo
      // again and nothing else holds it (no other report hold on the project or its photos).
      await tx.execute(sql`
        UPDATE portfolio_projects pp SET status = 'published'
         WHERE pp.id = ${img.project_id} AND pp.status = 'held_for_review'
           AND EXISTS (SELECT 1 FROM portfolio_images pi JOIN files f ON f.id = pi.file_id
                        WHERE pi.project_id = pp.id AND ${sql.raw(readyImageSql('pi', 'f'))})
           AND NOT EXISTS (SELECT 1 FROM portfolio_images pi2 JOIN files f2 ON f2.id = pi2.file_id
                            WHERE pi2.project_id = pp.id AND f2.moderation_status = 'flagged')
           AND NOT EXISTS (SELECT 1 FROM moderation_actions ma
                            WHERE ma.target_type = 'portfolio_project' AND ma.target_id = pp.id
                              AND ma.action = 'hold' AND ma.report_id IS NOT NULL
                              AND NOT EXISTS (SELECT 1 FROM moderation_actions mr
                                               WHERE mr.target_type = 'portfolio_project'
                                                 AND mr.target_id = pp.id AND mr.action = 'restore'
                                                 AND mr.created_at > ma.created_at))`);
      await refreshPortfolioCompleteness(runnerOf(tx), img.professional_id);
      restored = 'The photo is visible again.';
    }

    await tx.execute(sql`
      INSERT INTO moderation_actions (source, staff_id, subject_user_id, target_type, target_id,
                                      action, reason_code, note)
      VALUES ('staff', ${staff.id}, ${hold.subject_user_id}, ${target}::moderation_target, ${id},
              'restore', 'no_violation', ${reason})`);
    await new AuditService().write(tx, {
      actor: { actorType: 'staff', actorId: staff.id, reason },
      action: 'moderation.restore',
      entityType: target,
      entityId: id,
    });
    return { ok: true, message: `${restored} The reports stay open for staff review.` } as const;
  });
}

function notHeld(): SafetyCliResult {
  return { ok: false, code: 'INVALID_STATE', message: 'This target is not held right now.' };
}

function args(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2)
    if (argv[i]?.startsWith('--') && argv[i + 1] !== undefined)
      out[argv[i]!.slice(2)] = argv[i + 1]!;
  return out;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const a = args(rest);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const handle = createDb({ url, max: 1, applicationName: 'tatva-cli' });
  try {
    const result: SafetyCliResult =
      command === 'restore'
        ? await restoreHold(handle, {
            target: a.target ?? '',
            id: a.id ?? '',
            by: a.by ?? '',
            reason: a.reason ?? '',
          })
        : {
            ok: false,
            code: 'INVALID_STATE',
            message:
              'usage: safety:cli restore --target ... --id ... --by ... --reason ... (see source)',
          };
    process.stdout.write(`${result.message}\n`);
    if (!result.ok) process.exitCode = 1;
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
