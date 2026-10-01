import { createHash, randomBytes } from 'node:crypto';
import { createDb, schema, type Database } from '@tatva/db';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AuditService } from '../common/audit/audit.service';

/**
 * Staff administration by CLI (spec P3, MVP-D-110: staff and settings screens are not built).
 *   staff:cli invite --email a@b.in --name "Name" --role ops|support|super_admin
 *   staff:cli reset-2fa --email a@b.in --reason "Lost phone, ticket 12"
 *   staff:cli disable --email a@b.in --reason "Left the company"
 * Every command writes an audit row (actor system, with the operator's reason). Invite tokens are
 * printed once and stored only as SHA-256.
 */
const Email = z.string().trim().toLowerCase().email().max(254);
const Reason = z.string().trim().min(10).max(500);
const INVITE_TTL = sql`now() + interval '24 hours'`;

export type StaffCliResult =
  { ok: true; message: string; inviteToken?: string } | { ok: false; message: string };

export async function inviteStaff(
  db: Database,
  input: { email: string; name: string; role: string },
): Promise<StaffCliResult> {
  const email = Email.parse(input.email);
  const name = z.string().trim().min(2).max(80).parse(input.name);
  const role = z.enum(['ops', 'support', 'super_admin']).parse(input.role);
  const token = randomBytes(32).toString('base64url');
  return db.transaction(async (tx) => {
    const rows = await tx
      .insert(schema.staff)
      .values({
        email,
        name,
        role,
        status: 'invited',
        inviteTokenHash: sha(token),
        inviteExpiresAt: INVITE_TTL,
      })
      .onConflictDoNothing({ target: schema.staff.email })
      .returning({ id: schema.staff.id });
    const id = rows[0]?.id;
    if (!id)
      return { ok: false, message: 'A staff account with this email already exists.' } as const;
    await new AuditService().write(tx, {
      actor: { actorType: 'system', reason: 'cli invite' },
      action: 'staff.invite',
      entityType: 'staff',
      entityId: id,
      after: { role, status: 'invited' },
    });
    return { ok: true, message: `Invited ${email} as ${role}.`, inviteToken: token } as const;
  });
}

/** Clears TOTP, signs the person out everywhere and issues a fresh invite to set things up again. */
export async function resetTwoFactor(
  db: Database,
  input: { email: string; reason: string },
): Promise<StaffCliResult> {
  const email = Email.parse(input.email);
  const reason = Reason.parse(input.reason);
  const token = randomBytes(32).toString('base64url');
  return db.transaction(async (tx) => {
    const [staff] = await tx
      .select()
      .from(schema.staff)
      .where(eq(schema.staff.email, email))
      .for('update');
    if (!staff || staff.status === 'disabled')
      return { ok: false, message: 'No active staff account with this email.' } as const;
    // An active account must keep TOTP (staff_active_totp_ck): it returns to invited until re-enrolled.
    await tx
      .update(schema.staff)
      .set({
        status: 'invited',
        totpSecretEncrypted: null,
        totpKeyVersion: null,
        totpEnrolledAt: null,
        totpLastStep: null,
        inviteTokenHash: sha(token),
        inviteExpiresAt: INVITE_TTL,
      })
      .where(eq(schema.staff.id, staff.id));
    await tx
      .update(schema.staffSessions)
      .set({ revokedAt: sql`now()` })
      .where(eq(schema.staffSessions.staffId, staff.id));
    await new AuditService().write(tx, {
      actor: { actorType: 'system', reason },
      action: 'staff.2fa_reset',
      entityType: 'staff',
      entityId: staff.id,
      after: { status: 'invited', enrolled: false },
    });
    return {
      ok: true,
      message: `Two-factor reset for ${email}; all sessions ended.`,
      inviteToken: token,
    } as const;
  });
}

export async function disableStaff(
  db: Database,
  input: { email: string; reason: string },
): Promise<StaffCliResult> {
  const email = Email.parse(input.email);
  const reason = Reason.parse(input.reason);
  return db.transaction(async (tx) => {
    const [staff] = await tx
      .select()
      .from(schema.staff)
      .where(eq(schema.staff.email, email))
      .for('update');
    if (!staff || staff.status === 'disabled')
      return { ok: false, message: 'No enabled staff account with this email.' } as const;
    if (staff.role === 'super_admin') {
      const [{ n }] = (await tx.execute(
        sql`SELECT count(*)::int AS n FROM staff WHERE role = 'super_admin' AND status = 'active' AND id <> ${staff.id}`,
      )) as unknown as [{ n: number }];
      if (n === 0)
        return {
          ok: false,
          message: 'This is the last active super admin; invite another first.',
        } as const;
    }
    await tx
      .update(schema.staff)
      .set({ status: 'disabled', disabledAt: sql`now()` })
      .where(eq(schema.staff.id, staff.id));
    await tx
      .update(schema.staffSessions)
      .set({ revokedAt: sql`now()` })
      .where(eq(schema.staffSessions.staffId, staff.id));
    await new AuditService().write(tx, {
      actor: { actorType: 'system', reason },
      action: 'staff.disable',
      entityType: 'staff',
      entityId: staff.id,
      before: { status: staff.status },
      after: { status: 'disabled' },
    });
    return { ok: true, message: `Disabled ${email}; all sessions ended.` } as const;
  });
}

function sha(token: string): string {
  return createHash('sha256').update(token).digest('hex');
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
    const result =
      command === 'invite'
        ? await inviteStaff(handle.db, {
            email: a.email ?? '',
            name: a.name ?? '',
            role: a.role ?? '',
          })
        : command === 'reset-2fa'
          ? await resetTwoFactor(handle.db, { email: a.email ?? '', reason: a.reason ?? '' })
          : command === 'disable'
            ? await disableStaff(handle.db, { email: a.email ?? '', reason: a.reason ?? '' })
            : ({
                ok: false,
                message: 'usage: staff:cli invite|reset-2fa|disable --email ... (see source)',
              } as const);
    process.stdout.write(`${result.message}\n`);
    if (result.ok && result.inviteToken) {
      process.stdout.write(
        `One-time setup token (24 hours, shown once): ${result.inviteToken}\nOpen: <admin host>/setup#token=<token>\n`,
      );
    }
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
