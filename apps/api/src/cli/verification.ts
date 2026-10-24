import { RevocationReasonCode } from '@tatva/contracts';
import { ntf13Revoked, ntf51Reinstated, verificationStandingDedupeKey } from '@tatva/core';
import { createDb, schema, type DbHandle } from '@tatva/db';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AuditService } from '../common/audit/audit.service';
import type { Tx } from '../common/database/transaction';
import { professionalStandingLine } from '../modules/conversations/standing-lines';
import { NotificationService } from '../modules/notifications/notification.service';
import { professionalTransition } from '../modules/verification/state';

/**
 * Revoke and reinstate verification by CLI only (MVP-D-119, D-P7-13; P7-PLAN §8):
 *   verification:cli revoke --professional <id or slug> --by <staff email>
 *     --reason-code <moderation_reason_code> --reason "<at least 10 characters>"
 *   verification:cli reinstate --professional <id or slug> --by <staff email> --reason "<text>"
 * The `--by` staff member must be an active ops or super admin; the audit row names them with the
 * reason. Revoke hides the profile (the verified-only rule, D-P7-18) and its published projects;
 * conversations continue (MVP-D-056). Reinstate must be done by someone other than the revoker
 * (`SELF_ACTION_NOT_ALLOWED`). Both write the history row and the in-app notice (NTF-13, NTF-51)
 * and print the blast radius. Nothing personal is printed.
 */
const Email = z.string().trim().toLowerCase().email().max(254);
const Reason = z.string().trim().min(10).max(500);
const Target = z.string().trim().min(1).max(120);

export type VerificationCliResult =
  | { ok: true; message: string }
  | {
      ok: false;
      code: 'NOT_FOUND' | 'INVALID_STATE' | 'STAFF_ROLE_REQUIRED' | 'SELF_ACTION_NOT_ALLOWED';
      message: string;
    };

type ProRow = typeof schema.professionals.$inferSelect;

export async function revokeVerification(
  handle: DbHandle,
  input: { professional: string; by: string; reasonCode: string; reason: string },
): Promise<VerificationCliResult> {
  const reasonCode = RevocationReasonCode.parse(input.reasonCode);
  const reason = Reason.parse(input.reason);
  const by = Email.parse(input.by);
  const target = Target.parse(input.professional);
  return handle.db.transaction(async (tx) => {
    const staff = await deciderByEmail(tx, by);
    if (!staff) return staffRefused();
    const pro = await lockProfessional(tx, target);
    if (!pro) return notFound();
    if (professionalTransition(pro.verificationStatus, 'revoke') !== 'suspended') {
      return {
        ok: false,
        code: 'INVALID_STATE',
        message: `Only a verified professional can be revoked (status: ${pro.verificationStatus}).`,
      } as const;
    }
    const now = new Date();
    await tx
      .update(schema.professionals)
      .set({
        verificationStatus: 'suspended',
        verificationSuspendedAt: now,
        verificationSuspensionReasonCode: reasonCode,
        verificationSuspendedByStaffId: staff.id,
      })
      .where(eq(schema.professionals.id, pro.id));
    // An open re-review cannot be decided while suspended: it is withdrawn (D-P7-73).
    const withdrawn = await tx
      .update(schema.verificationCases)
      .set({ status: 'withdrawn' })
      .where(
        and(
          eq(schema.verificationCases.professionalId, pro.id),
          inArray(schema.verificationCases.status, ['pending', 'needs_more']),
        ),
      )
      .returning({ id: schema.verificationCases.id });
    for (const c of withdrawn) {
      await tx
        .insert(schema.verificationEvents)
        .values({ professionalId: pro.id, caseId: c.id, kind: 'withdrawn', staffId: staff.id });
    }
    const [event] = await tx
      .insert(schema.verificationEvents)
      .values({ professionalId: pro.id, kind: 'suspended', staffId: staff.id, reasonCode })
      .returning({ id: schema.verificationEvents.id });
    await new AuditService().write(tx, {
      actor: { actorType: 'staff', actorId: staff.id, reason },
      action: 'verification.revoke',
      entityType: 'professional',
      entityId: pro.id,
      before: { verification_status: pro.verificationStatus },
      after: {
        verification_status: 'suspended',
        reason_code: reasonCode,
        rereviews_withdrawn: withdrawn.length,
      },
    });
    await new NotificationService(handle).emit(tx, {
      userId: pro.userId,
      copy: ntf13Revoked(reasonCode),
      entity: { type: 'professional', id: pro.id },
      dedupeKey: verificationStandingDedupeKey('NTF-13', pro.id, event!.id),
    });
    const conversations = await professionalStandingLine(tx, pro.id, 'professional_unavailable');
    const published = await publishedProjects(tx, pro.id);
    return {
      ok: true,
      message:
        `Revoked verification of professional ${pro.id}. The profile and ${published} published ` +
        `project${published === 1 ? '' : 's'} are hidden; ${conversations} open ` +
        `conversation${conversations === 1 ? '' : 's'} continue.`,
    } as const;
  });
}

export async function reinstateVerification(
  handle: DbHandle,
  input: { professional: string; by: string; reason: string },
): Promise<VerificationCliResult> {
  const reason = Reason.parse(input.reason);
  const by = Email.parse(input.by);
  const target = Target.parse(input.professional);
  return handle.db.transaction(async (tx) => {
    const staff = await deciderByEmail(tx, by);
    if (!staff) return staffRefused();
    const pro = await lockProfessional(tx, target);
    if (!pro) return notFound();
    if (professionalTransition(pro.verificationStatus, 'reinstate') !== 'verified') {
      return {
        ok: false,
        code: 'INVALID_STATE',
        message: `Only a revoked professional can be reinstated (status: ${pro.verificationStatus}).`,
      } as const;
    }
    if (pro.verificationSuspendedByStaffId === staff.id) {
      return {
        ok: false,
        code: 'SELF_ACTION_NOT_ALLOWED',
        message: 'The staff member who revoked cannot reinstate; ask a colleague.',
      } as const;
    }
    await tx
      .update(schema.professionals)
      .set({
        verificationStatus: 'verified',
        verificationSuspendedAt: null,
        verificationSuspensionReasonCode: null,
        verificationSuspendedByStaffId: null,
        // verified_at is kept (the first verification date, D-P7-13); it is never null here.
        verifiedAt: pro.verifiedAt ?? new Date(),
      })
      .where(eq(schema.professionals.id, pro.id));
    const [event] = await tx
      .insert(schema.verificationEvents)
      .values({ professionalId: pro.id, kind: 'reinstated', staffId: staff.id })
      .returning({ id: schema.verificationEvents.id });
    await new AuditService().write(tx, {
      actor: { actorType: 'staff', actorId: staff.id, reason },
      action: 'verification.reinstate',
      entityType: 'professional',
      entityId: pro.id,
      before: {
        verification_status: 'suspended',
        reason_code: pro.verificationSuspensionReasonCode,
      },
      after: { verification_status: 'verified' },
    });
    await new NotificationService(handle).emit(tx, {
      userId: pro.userId,
      copy: ntf51Reinstated(),
      entity: { type: 'professional', id: pro.id },
      dedupeKey: verificationStandingDedupeKey('NTF-51', pro.id, event!.id),
    });
    await professionalStandingLine(tx, pro.id, 'professional_available');
    const published = await publishedProjects(tx, pro.id);
    return {
      ok: true,
      message:
        `Reinstated verification of professional ${pro.id}. The profile and ${published} ` +
        `published project${published === 1 ? '' : 's'} are visible again.`,
    } as const;
  });
}

/** An active ops or super admin (support has no verification access, D-P7-39). */
async function deciderByEmail(tx: Tx, email: string) {
  const [row] = await tx
    .select({ id: schema.staff.id, role: schema.staff.role, status: schema.staff.status })
    .from(schema.staff)
    .where(eq(schema.staff.email, email));
  if (!row || row.status !== 'active' || row.role === 'support') return null;
  return row;
}

/** By id or by current slug, never a tombstone; locked for the change. */
async function lockProfessional(tx: Tx, target: string): Promise<ProRow | null> {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target);
  const [row] = await tx
    .select()
    .from(schema.professionals)
    .where(
      and(
        isUuid
          ? or(eq(schema.professionals.id, target), eq(schema.professionals.slug, target))
          : eq(schema.professionals.slug, target),
        isNull(schema.professionals.deletedAt),
      ),
    )
    .for('update');
  return row ?? null;
}

async function publishedProjects(tx: Tx, professionalId: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.portfolioProjects)
    .where(
      and(
        eq(schema.portfolioProjects.professionalId, professionalId),
        eq(schema.portfolioProjects.status, 'published'),
        isNull(schema.portfolioProjects.deletedAt),
      ),
    );
  return Number(row?.n ?? 0);
}

const notFound = () =>
  ({ ok: false, code: 'NOT_FOUND', message: 'No professional with this id or slug.' }) as const;
const staffRefused = () =>
  ({
    ok: false,
    code: 'STAFF_ROLE_REQUIRED',
    message: 'The --by email must be an active ops or super admin.',
  }) as const;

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
    const result: VerificationCliResult =
      command === 'revoke'
        ? await revokeVerification(handle, {
            professional: a.professional ?? '',
            by: a.by ?? '',
            reasonCode: a['reason-code'] ?? '',
            reason: a.reason ?? '',
          })
        : command === 'reinstate'
          ? await reinstateVerification(handle, {
              professional: a.professional ?? '',
              by: a.by ?? '',
              reason: a.reason ?? '',
            })
          : {
              ok: false,
              code: 'INVALID_STATE',
              message: 'usage: verification:cli revoke|reinstate --professional ... (see source)',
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
    process.exit(1);
  });
}
