import type { Sql, TransactionSql } from 'postgres';

/**
 * Staging-only steps of the api pre-deploy `cli.js seed` (first-open, D-FO-04, D-FO-05). Both read
 * the environment and do nothing outside `APP_ENV=staging`; production and development never run
 * them, whatever the variables say.
 *
 * `STAGING_FEATURES`: a comma list of `features.*` settings to switch on, e.g.
 * `features.canvas,features.boards,features.canvas_prefs`. Each row's value gains
 * `"enabled": true` (the rest of the value is kept). An unknown or malformed key is refused too, so a
 * typo fails the deploy instead of being ignored. Removing a key from the list does not switch it
 * off; that is a staff settings change.
 *
 * AI (D-TB-17, amends D-FO-05): the list may also name `features.ai` and `ai.capabilities.<cap>` for
 * the capabilities below, which sets that key of the `ai.capabilities` value to true. Either is
 * allowed only while every `ai.routes` entry runs on the `fake` adapter (primary and any fallback)
 * and `ai.providers` enables nothing but `fake`; otherwise the deploy fails, so a real model can never
 * be switched on this way. The app labels these answers "Test answer".
 */
export const STAGING_AI_CAPABILITIES: readonly string[] = [
  'room_analysis',
  'design_brief',
  'room_redesign',
  'moodboard',
  'design_assistant',
  // TB-11 (D-TB-97): staging only, on the fake adapter.
  'pro_brief',
  'boq_draft',
  'client_update',
];

const FAKE = 'fake';

export class StagingFeaturesRefused extends Error {
  override name = 'StagingFeaturesRefused';
}

const isAiKey = (key: string) => key === 'features.ai' || key.startsWith('ai.capabilities.');

/** Parses and checks the list; throws on a key that is not `features.*` or a listed capability. */
export function parseStagingFeatures(raw: string | undefined): string[] {
  const keys = [
    ...new Set(
      (raw ?? '')
        .split(',')
        .map((k) => k.trim())
        .filter((k) => k.length > 0),
    ),
  ];
  for (const key of keys) {
    if (key.startsWith('ai.capabilities.')) {
      const cap = key.slice('ai.capabilities.'.length);
      if (!STAGING_AI_CAPABILITIES.includes(cap)) {
        throw new StagingFeaturesRefused(`STAGING_FEATURES does not know the AI capability ${cap}`);
      }
      continue;
    }
    if (!/^features\.[a-z0-9_]+$/.test(key)) {
      throw new StagingFeaturesRefused(
        `STAGING_FEATURES accepts features.* and ai.capabilities.* keys only, not ${key}`,
      );
    }
  }
  return keys;
}

/** Throws unless every AI route and every enabled provider is the fake adapter (D-TB-17). */
function assertFakeOnly(routes: unknown, providers: unknown): void {
  const real: string[] = [];
  for (const [cap, route] of Object.entries((routes ?? {}) as Record<string, unknown>)) {
    const r = (route ?? {}) as { primary?: unknown; fallback?: unknown };
    if (r.primary !== FAKE) real.push(`ai.routes.${cap}.primary`);
    if (r.fallback !== undefined && r.fallback !== FAKE) real.push(`ai.routes.${cap}.fallback`);
  }
  for (const [name, p] of Object.entries((providers ?? {}) as Record<string, unknown>)) {
    if (name !== FAKE && (p as { enabled?: unknown } | null)?.enabled === true) {
      real.push(`ai.providers.${name}`);
    }
  }
  if (real.length > 0) {
    throw new StagingFeaturesRefused(
      `STAGING_FEATURES may switch on AI only while every route is fake; not fake: ${real.join(', ')}`,
    );
  }
}

/**
 * Switches the listed settings on. Throws unless `appEnv` is `staging` (tests pass
 * `allowTestDatabase` with `APP_ENV=test`), and when a key has no settings row. Writes one system
 * audit row per key it changed.
 */
export async function applyStagingFeatures(
  sql: Sql,
  raw: string | undefined,
  opts: { appEnv?: string; allowTestDatabase?: boolean } = {},
): Promise<string[]> {
  const appEnv = opts.appEnv ?? process.env.APP_ENV;
  if (!(appEnv === 'staging' || (opts.allowTestDatabase === true && appEnv === 'test'))) {
    throw new StagingFeaturesRefused(
      `STAGING_FEATURES runs only on staging (APP_ENV is ${JSON.stringify(appEnv ?? null)})`,
    );
  }
  const keys = parseStagingFeatures(raw);
  if (keys.length === 0) return [];
  const flags = keys.filter((k) => k.startsWith('features.'));
  const caps = keys.filter((k) => k.startsWith('ai.capabilities.'));
  const changed: string[] = [];
  await sql.begin(async (tx) => {
    if (keys.some(isAiKey)) {
      const ai = await tx<{ key: string; value: unknown }[]>`
        SELECT key, value FROM settings WHERE key IN ('ai.routes', 'ai.providers')`;
      const byKey = new Map(ai.map((r) => [r.key, r.value]));
      assertFakeOnly(byKey.get('ai.routes'), byKey.get('ai.providers'));
    }
    const rows = await tx<{ key: string; enabled: boolean }[]>`
      SELECT key, coalesce((value->>'enabled')::boolean, false) AS enabled
        FROM settings WHERE key = ANY(${flags}::text[]) FOR UPDATE`;
    const found = new Map(rows.map((r) => [r.key, r.enabled]));
    const [capRow] = caps.length
      ? await tx<{ value: Record<string, unknown> }[]>`
          SELECT value FROM settings WHERE key = 'ai.capabilities' FOR UPDATE`
      : [];
    const missing = [
      ...flags.filter((k) => !found.has(k)),
      ...(caps.length && !capRow ? ['ai.capabilities'] : []),
    ];
    if (missing.length > 0) {
      throw new StagingFeaturesRefused(
        `STAGING_FEATURES names unknown settings: ${missing.join(', ')}`,
      );
    }
    for (const key of flags) {
      if (found.get(key) === true) continue;
      await tx`
        UPDATE settings SET value = value || '{"enabled":true}'::jsonb, updated_by_staff_id = NULL
         WHERE key = ${key}`;
      await audit(tx, { key, enabled: true });
      changed.push(key);
    }
    for (const key of caps) {
      const cap = key.slice('ai.capabilities.'.length);
      if (capRow?.value[cap] === true) continue;
      await tx`
        UPDATE settings SET value = jsonb_set(value, ${[cap]}::text[], 'true'::jsonb),
               updated_by_staff_id = NULL
         WHERE key = 'ai.capabilities'`;
      await audit(tx, { key, enabled: true });
      changed.push(key);
    }
  });
  return changed;
}

function audit(tx: TransactionSql, after: { key: string; enabled: boolean }) {
  return tx`
    INSERT INTO audit_log (actor_type, action, entity_type, after, reason)
    VALUES ('system', 'settings.staging_feature_on', 'setting',
            ${JSON.stringify(after)}::jsonb, 'STAGING_FEATURES at deploy')`;
}

export type SampleContentMode = 'off' | 'on' | 'remove';

/** `SAMPLE_CONTENT`: unset or `off` does nothing, `on` seeds, `remove` removes; anything else throws. */
export function sampleContentMode(raw: string | undefined): SampleContentMode {
  const v = (raw ?? '').trim();
  if (v === '' || v === 'off') return 'off';
  if (v === 'on' || v === 'remove') return v;
  throw new Error(`SAMPLE_CONTENT must be on, remove or off, not ${JSON.stringify(v)}`);
}
