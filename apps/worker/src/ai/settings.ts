import {
  AiConcurrencySetting,
  AiLimitsSetting,
  AiProvidersSetting,
  AiRetentionSetting,
  AiRoutesSetting,
  AiRunHistorySetting,
  AiTaggingSetting,
  AiTimeoutsSetting,
  type AiCapability,
} from '@tatva/contracts';
import type { Sql } from 'postgres';
import type { ZodType } from 'zod';

/** Reads one `settings` row and parses it; `undefined` when the key is absent (e.g. `ai.limits`, OD-08). */
export async function readSetting<T>(
  sql: Sql,
  key: string,
  schema: ZodType<T>,
): Promise<T | undefined> {
  const rows = await sql<{ value: unknown }[]>`SELECT value FROM settings WHERE key = ${key}`;
  if (rows.length === 0) return undefined;
  const raw = rows[0]!.value;
  return schema.parse(typeof raw === 'string' ? JSON.parse(raw) : raw);
}

export const aiSettings = {
  routes: (sql: Sql) => readSetting(sql, 'ai.routes', AiRoutesSetting).then((v) => v ?? {}),
  providers: (sql: Sql) =>
    readSetting(sql, 'ai.providers', AiProvidersSetting).then((v) => v ?? {}),
  timeouts: (sql: Sql) =>
    readSetting(sql, 'ai.timeouts_ms', AiTimeoutsSetting).then((v) => v ?? {}),
  limits: (sql: Sql) => readSetting(sql, 'ai.limits', AiLimitsSetting),
  retention: (sql: Sql) =>
    readSetting(sql, 'ai.retention_days', AiRetentionSetting).then(
      (v) => v ?? { input_days: 7, unkept_output_days: 30 },
    ),
  runHistory: (sql: Sql) =>
    readSetting(sql, 'ai.run_history_days', AiRunHistorySetting).then((v) => v ?? 365),
  concurrency: (sql: Sql) =>
    readSetting(sql, 'ai.concurrency', AiConcurrencySetting).then((v) => v ?? {}),
  tagging: (sql: Sql) =>
    readSetting(sql, 'ai.tagging', AiTaggingSetting).then(
      (v) => v ?? { enabled: false, confidence_floor: 0.7 },
    ),
};

/** Default total timeouts per capability (prompt 09 section 7, PROPOSED). */
export const DEFAULT_TIMEOUT_MS: Record<AiCapability, number> = {
  room_analysis: 60_000,
  room_redesign: 300_000,
  design_brief: 90_000,
  moodboard: 90_000,
  pro_brief: 90_000,
  boq_draft: 90_000,
  client_update: 90_000,
  // TB-9 (D-TB-70): turns run inline in the API, never as a worker job; listed for the record only.
  design_assistant: 90_000,
  // DS-042 (D-DS-202): plan_render is the one Studio capability on J-30 (the room_redesign value);
  // the three text capabilities run inline in the API and are listed for the record only.
  plan_brief: 90_000,
  plan_edit: 90_000,
  plan_explain: 90_000,
  plan_render: 300_000,
};

/** One provider call never waits longer than this (prompt 09 section 7). */
export const PER_CALL_TIMEOUT_MS = 120_000;

/** PostgreSQL array literal for uuids and enum labels (the Drizzle-wrapped client sends text). */
export function pgArray(values: readonly string[]): string {
  return `{${values.map((v) => `"${v.replace(/["\\]/g, (c) => `\\${c}`)}"`).join(',')}}`;
}

/** Parses a jsonb value that may arrive as text (Drizzle-wrapped client) or as an object. */
export function jsonValue<T>(v: unknown): T {
  return (typeof v === 'string' ? JSON.parse(v) : v) as T;
}
