import { sql } from 'drizzle-orm';
import type { ZodType } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { SETTING } from './keys';

/**
 * Staff writes to `settings` (P14 7.5): the CLI `settings:set` and `PUT /admin/settings/maintenance`.
 * Only keys with a schema in `SETTING` can be written, so every value is checked before it is
 * stored (12 §4: "value passes the key's schema"). Keys without a schema are refused (D-P14-57).
 */
export const SETTABLE: ReadonlyMap<string, ZodType> = new Map(
  Object.values(SETTING)
    // `ai.*` keys change through `POST /admin/ai/settings` (MB-8, `ai.settings_update`) only.
    .filter((s) => !s.key.startsWith('ai.'))
    .map((s) => [s.key, s.schema as ZodType]),
);

/**
 * 12 §3: C1 for a setting, C2 for the ones that change what members can do at once (P14-PLAN §8:
 * maintenance and limits; 12 §4: `verification.requirements` and `deletion.grace_days`).
 */
export function settingReasonLevel(key: string): 'C1' | 'C2' {
  return key === 'maintenance' ||
    key.startsWith('limits.') ||
    key === 'verification.requirements' ||
    key === 'deletion.grace_days'
    ? 'C2'
    : 'C1';
}

/** Keys whose value names people or places access comes from; shown and audited as "[redacted]". */
export const SENSITIVE_SETTING_KEYS: ReadonlySet<string> = new Set([
  'admin.ip_allowlist',
  'ops.alert_inbox',
  'analytics.internal_user_ids',
  'legal.grievance_contact',
]);

export function shownValue(key: string, value: unknown): unknown {
  return SENSITIVE_SETTING_KEYS.has(key) ? '[redacted]' : value;
}

export type SettingWriteResult =
  | { ok: true; before: unknown; after: unknown }
  | { ok: false; code: 'NOT_FOUND' | 'VALIDATION_FAILED'; message: string };

/**
 * Validates, stores and audits one key in the caller's transaction (`settings.update`, before and
 * after; `updated_by_staff_id`). The API caches settings for up to 60 s (REQ-PLAT-004).
 */
export async function writeSetting(
  tx: Tx,
  input: { key: string; value: unknown; staffId: string; reason: string },
): Promise<SettingWriteResult> {
  const schema = SETTABLE.get(input.key);
  if (!schema) {
    const hint = input.key.startsWith('ai.') ? ' Use POST /admin/ai/settings.' : '';
    return {
      ok: false,
      code: 'NOT_FOUND',
      message: `${input.key} is not a setting staff can change here.${hint}`,
    };
  }
  const parsed = schema.safeParse(input.value);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.length > 0 ? i.path.join('.') : 'value'}: ${i.message}`)
      .join('; ');
    return {
      ok: false,
      code: 'VALIDATION_FAILED',
      message: `Invalid value for ${input.key}: ${issues}`,
    };
  }
  const [row] = (await tx.execute(sql`
    SELECT value FROM settings WHERE key = ${input.key} FOR UPDATE`)) as unknown as {
    value: unknown;
  }[];
  if (!row) return { ok: false, code: 'NOT_FOUND', message: `${input.key} is not seeded.` };
  await tx.execute(sql`
    UPDATE settings SET value = ${JSON.stringify(parsed.data)}::jsonb,
           updated_by_staff_id = ${input.staffId}
     WHERE key = ${input.key}`);
  await new AuditService().write(tx, {
    actor: { actorType: 'staff', actorId: input.staffId, reason: input.reason },
    action: 'settings.update',
    entityType: 'setting',
    before: { key: input.key, value: shownValue(input.key, row.value) },
    after: { key: input.key, value: shownValue(input.key, parsed.data) },
  });
  return { ok: true, before: row.value, after: parsed.data };
}
