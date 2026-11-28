import { createDb, type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import {
  SETTABLE,
  settingReasonLevel,
  shownValue,
  writeSetting,
} from '../modules/settings/settings-write';
import {
  checkReason,
  done,
  fail,
  parseArgs,
  staffBy,
  staffRefused,
  writeResult,
  type CliResult,
} from './cli-common';

/**
 * Settings by CLI (ADM-20 is not built, MVP-D-110; P14-PLAN §8):
 *   settings:get --by <staff> [--key <key>]
 *   settings:set --by <staff> --key <key> --value '<JSON>' --reason "<text>"
 * Get is for Ops and Super admin and is not audited (a read of configuration, no personal data;
 * sensitive keys show "[redacted]"). Set is Super admin only (08 row 42), checks the value against
 * the key's schema and refuses unknown keys; C2 for maintenance, limits, the verification standard
 * and the deletion grace period, else C1. Running API processes pick the change up within 60 s.
 */
export async function settingsGet(
  handle: DbHandle,
  input: { by?: string; key?: string },
): Promise<CliResult> {
  const key = input.key?.trim();
  return handle.db.transaction(async (tx) => {
    const staff = await staffBy(tx, input.by, ['ops', 'super_admin']);
    if (!staff) return staffRefused(['ops', 'super_admin']);
    const rows = (await tx.execute(sql`
      SELECT key, value, updated_at FROM settings
       WHERE ${key ?? null}::text IS NULL OR key = ${key ?? null}::text
       ORDER BY key`)) as unknown as { key: string; value: unknown; updated_at: Date }[];
    if (key && rows.length === 0) return fail('NOT_FOUND', `${key} is not a setting.`);
    const lines = rows.map(
      (r) =>
        `${r.key}${SETTABLE.has(r.key) ? '' : ' (read only)'} = ` +
        JSON.stringify(shownValue(r.key, r.value)),
    );
    return done(`${rows.length} setting${rows.length === 1 ? '' : 's'}.`, lines);
  });
}

export async function settingsSet(
  handle: DbHandle,
  input: { by?: string; key?: string; value?: string; reason?: string },
): Promise<CliResult> {
  const key = input.key?.trim();
  if (!key) return fail('VALIDATION_FAILED', 'A --key is required.');
  if (!SETTABLE.has(key)) {
    const hint = key.startsWith('ai.')
      ? ' Tatva AI settings change through POST /admin/ai/settings.'
      : '';
    return fail('NOT_FOUND', `${key} is not a setting staff can change here.${hint}`);
  }
  const checked = checkReason(input.reason, settingReasonLevel(key));
  if ('error' in checked) return checked.error;
  let value: unknown;
  try {
    value = JSON.parse(input.value ?? '');
  } catch {
    return fail(
      'VALIDATION_FAILED',
      '--value must be JSON, for example 30 or \'{"enabled":false}\'.',
    );
  }
  return handle.db.transaction(async (tx) => {
    const staff = await staffBy(tx, input.by, ['super_admin']);
    if (!staff) return staffRefused(['super_admin']);
    const result = await writeSetting(tx, {
      key,
      value,
      staffId: staff.id,
      reason: checked.reason,
    });
    if (!result.ok) return fail(result.code, result.message);
    return done(`${key} saved. Running API processes use it within 60 seconds.`);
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
      command === 'get'
        ? await settingsGet(handle, a)
        : command === 'set'
          ? await settingsSet(handle, a)
          : fail('UNKNOWN_COMMAND', 'usage: settings:get | settings:set (see source)');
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
