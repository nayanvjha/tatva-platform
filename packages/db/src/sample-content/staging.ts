import type { Sql } from 'postgres';

/**
 * Staging-only steps of the api pre-deploy `cli.js seed` (first-open, D-FO-04, D-FO-05). Both read
 * the environment and do nothing outside `APP_ENV=staging`; production and development never run
 * them, whatever the variables say.
 *
 * `STAGING_FEATURES`: a comma list of `features.*` settings to switch on, e.g.
 * `features.canvas,features.boards,features.canvas_prefs`. Each row's value gains
 * `"enabled": true` (the rest of the value is kept). `features.ai` is always refused: MB-8 has only
 * the stand-in adapter, so switching it on would show sample AI answers (audit plan Part 3). An
 * unknown or malformed key is refused too, so a typo fails the deploy instead of being ignored.
 * Removing a key from the list does not switch it off; that is a staff settings change.
 */
export const REFUSED_STAGING_FEATURES: readonly string[] = ['features.ai'];

export class StagingFeaturesRefused extends Error {
  override name = 'StagingFeaturesRefused';
}

/** Parses and checks the list; throws on `features.ai`, a non-`features.` key or a bad name. */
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
    if (REFUSED_STAGING_FEATURES.includes(key)) {
      throw new StagingFeaturesRefused(`STAGING_FEATURES may not switch on ${key}`);
    }
    if (!/^features\.[a-z0-9_]+$/.test(key)) {
      throw new StagingFeaturesRefused(`STAGING_FEATURES accepts features.* keys only, not ${key}`);
    }
  }
  return keys;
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
  const changed: string[] = [];
  await sql.begin(async (tx) => {
    const rows = await tx<{ key: string; enabled: boolean }[]>`
      SELECT key, coalesce((value->>'enabled')::boolean, false) AS enabled
        FROM settings WHERE key = ANY(${keys}::text[]) FOR UPDATE`;
    const found = new Map(rows.map((r) => [r.key, r.enabled]));
    const missing = keys.filter((k) => !found.has(k));
    if (missing.length > 0) {
      throw new StagingFeaturesRefused(
        `STAGING_FEATURES names unknown settings: ${missing.join(', ')}`,
      );
    }
    for (const key of keys) {
      if (found.get(key) === true) continue;
      await tx`
        UPDATE settings SET value = value || '{"enabled":true}'::jsonb, updated_by_staff_id = NULL
         WHERE key = ${key}`;
      await tx`
        INSERT INTO audit_log (actor_type, action, entity_type, after, reason)
        VALUES ('system', 'settings.staging_feature_on', 'setting',
                ${JSON.stringify({ key, enabled: true })}::jsonb, 'STAGING_FEATURES at deploy')`;
      changed.push(key);
    }
  });
  return changed;
}

export type SampleContentMode = 'off' | 'on' | 'remove';

/** `SAMPLE_CONTENT`: unset or `off` does nothing, `on` seeds, `remove` removes; anything else throws. */
export function sampleContentMode(raw: string | undefined): SampleContentMode {
  const v = (raw ?? '').trim();
  if (v === '' || v === 'off') return 'off';
  if (v === 'on' || v === 'remove') return v;
  throw new Error(`SAMPLE_CONTENT must be on, remove or off, not ${JSON.stringify(v)}`);
}
