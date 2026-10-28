import type { StaffRole } from '@tatva/core';
import { sql } from 'drizzle-orm';
import type { Tx } from '../common/database/transaction';

/**
 * The shared shape of the P14 audited CLI (DS §20, P14-PLAN §8, T31): `--by` names an active staff
 * member (email or id) with a role the command allows, `--reason` follows the 12 §3 levels the
 * API uses (`readActionReason`), every result is `{ ok, code, message }` and a failure exits 1.
 */
export type CliCode =
  | 'VALIDATION_FAILED'
  | 'REASON_REQUIRED'
  | 'STAFF_ROLE_REQUIRED'
  | 'NOT_FOUND'
  | 'INVALID_STATE'
  | 'ACTION_NOT_APPLICABLE'
  | 'UNKNOWN_COMMAND';

export type CliResult =
  | { ok: true; code: 'OK'; message: string; lines?: string[] }
  | { ok: false; code: CliCode; message: string };

export type CliReasonLevel = 'R' | 'C1' | 'C2';

export interface CliStaff {
  id: string;
  role: StaffRole;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

export function fail(code: CliCode, message: string): CliResult {
  return { ok: false, code, message };
}

export function done(message: string, lines?: string[]): CliResult {
  return lines ? { ok: true, code: 'OK', message, lines } : { ok: true, code: 'OK', message };
}

/** The same limits as the `X-Action-Reason` header: 1 to 500 characters, C2 at least 10. */
export function checkReason(
  raw: string | undefined,
  level: CliReasonLevel,
): { reason: string } | { error: CliResult } {
  const text = (raw ?? '').normalize('NFC').trim();
  if (text.length === 0) return { error: fail('REASON_REQUIRED', 'A --reason is required.') };
  if (text.length > 500) {
    return { error: fail('VALIDATION_FAILED', 'The --reason is longer than 500 characters.') };
  }
  if (level === 'C2' && text.length < 10) {
    return {
      error: fail('REASON_REQUIRED', 'This command needs a --reason of at least 10 characters.'),
    };
  }
  return { reason: text };
}

/** `--by` as an email or a staff id; null unless active and in `roles`. */
export async function staffBy(
  tx: Tx,
  by: string | undefined,
  roles: readonly StaffRole[],
): Promise<CliStaff | null> {
  const value = (by ?? '').trim().toLowerCase();
  if (value.length === 0 || value.length > 254) return null;
  const [row] = (await tx.execute(
    isUuid(value)
      ? sql`SELECT id, role, status FROM staff WHERE id = ${value}`
      : sql`SELECT id, role, status FROM staff WHERE email = ${value}`,
  )) as unknown as { id: string; role: StaffRole; status: string }[];
  if (!row || row.status !== 'active' || !roles.includes(row.role)) return null;
  return { id: row.id, role: row.role };
}

export function staffRefused(roles: readonly StaffRole[]): CliResult {
  const names = roles.map((r) => r.replace('_', ' ')).join(' or ');
  return fail('STAFF_ROLE_REQUIRED', `The --by staff member must be an active ${names}.`);
}

/** `--key value` pairs; a flag with no value (such as `--json`) reads as "true". */
export function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (!flag?.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[flag.slice(2)] = 'true';
    else {
      out[flag.slice(2)] = next;
      i += 1;
    }
  }
  return out;
}

export function writeResult(result: CliResult): void {
  if (result.ok) {
    for (const line of result.lines ?? []) process.stdout.write(`${line}\n`);
    process.stdout.write(`${result.message}\n`);
  } else {
    process.stdout.write(`${result.code}: ${result.message}\n`);
    process.exitCode = 1;
  }
}
