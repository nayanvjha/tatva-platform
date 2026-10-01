import { createHash, randomBytes } from 'node:crypto';
import { createDb, schema, type Database } from '@tatva/db';
import { and, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AuditService } from '../common/audit/audit.service';

/**
 * `pnpm --filter @tatva/api staff:bootstrap --email <address> --name <name>`
 *
 * 07 §8.7 / S002: creates the first super admin as `invited`, once per environment, with
 * an audit row (actor system). Only the SHA-256 of the invite token is stored. The token is
 * printed once to the operator's terminal (never logged); the email channel is cut in the
 * native plan (MVP-D-119), so the operator hands the link over privately. Password (Argon2id)
 * and TOTP enrolment happen on first sign-in (ADM-23, built in P3); until both are done the
 * database keeps the account `invited` (staff_active_password_ck, staff_active_totp_ck).
 * A second run, or a run with another email once a super admin exists, inserts nothing.
 */
const Args = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    name: z.string().trim().min(2).max(80),
  })
  .strict();

export type BootstrapResult =
  | { created: true; staffId: string; inviteToken: string; expiresAt: Date }
  | { created: false; reason: 'super_admin_exists' | 'email_taken' };

const INVITE_TTL_MS = 24 * 60 * 60 * 1000;

export async function bootstrapSuperAdmin(
  db: Database,
  input: { email: string; name: string },
  now: () => Date = () => new Date(),
): Promise<BootstrapResult> {
  const { email, name } = Args.parse(input);
  const audit = new AuditService();

  return db.transaction(async (tx) => {
    // Serialise concurrent bootstraps: the "no super admin yet" check and the insert are one step.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('staff.bootstrap_super_admin'))`);
    const existing = await tx
      .select({ id: schema.staff.id })
      .from(schema.staff)
      .where(and(eq(schema.staff.role, 'super_admin'), ne(schema.staff.status, 'disabled')))
      .limit(1);
    if (existing.length > 0) return { created: false, reason: 'super_admin_exists' } as const;

    const inviteToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now().getTime() + INVITE_TTL_MS);
    const inserted = await tx
      .insert(schema.staff)
      .values({
        email,
        name,
        role: 'super_admin',
        status: 'invited',
        inviteTokenHash: createHash('sha256').update(inviteToken).digest('hex'),
        inviteExpiresAt: expiresAt,
      })
      .onConflictDoNothing({ target: schema.staff.email })
      .returning({ id: schema.staff.id });
    const staffId = inserted[0]?.id;
    if (!staffId) return { created: false, reason: 'email_taken' } as const;

    await audit.write(tx, {
      actor: { actorType: 'system' },
      action: 'staff.bootstrap_super_admin',
      entityType: 'staff',
      entityId: staffId,
      after: { role: 'super_admin', status: 'invited' },
    });
    return { created: true, staffId, inviteToken, expiresAt } as const;
  });
}

function parseArgv(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag?.startsWith('--') && value !== undefined) {
      out[flag.slice(2)] = value;
      i += 1;
    }
  }
  return out;
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const args = parseArgv(process.argv.slice(2));
  const handle = createDb({ url, max: 1, applicationName: 'tatva-cli' });
  try {
    const result = await bootstrapSuperAdmin(handle.db, {
      email: args.email ?? '',
      name: args.name ?? '',
    });
    if (!result.created) {
      process.stdout.write(
        result.reason === 'super_admin_exists'
          ? 'A super admin already exists. Nothing was created.\n'
          : 'A staff account with this email already exists. Nothing was created.\n',
      );
      return;
    }
    process.stdout.write(
      [
        'Super admin invited (status: invited).',
        `Invite expires: ${result.expiresAt.toISOString()}`,
        'One-time invite token (shown once, not stored; hand it over privately):',
        result.inviteToken,
        'The invite is accepted on the admin console (ADM-23, P3): set a password, then enrol TOTP.',
        '',
      ].join('\n'),
    );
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
