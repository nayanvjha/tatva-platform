/**
 * BF-046 (D-BF-0460, REVIEW): which layout engine the web Plan Studio uses when the person has
 * not chosen one. Read on the server only; the page passes a boolean to the browser, so no other
 * environment value reaches it.
 *
 * - `PLAN_GENERATOR_V2=on`: generator v2.
 * - `PLAN_GENERATOR_V2=off`: generator v1 (a kill switch).
 * - unset: v2 when `APP_ENV` is `local`, `development` or `test` (the set `fixture.ts` allows);
 *   v1 for any other `APP_ENV` or none, so staging does not change until the founder asks (SD-15).
 * - any other value (for example `yes`) behaves as unset, with one server warning.
 */
export const V2_DEFAULT_ENVS: ReadonlySet<string> = new Set(['local', 'development', 'test']);

export interface EngineDefaultEnv {
  PLAN_GENERATOR_V2?: string | undefined;
  APP_ENV?: string | undefined;
}

let warned = false;
/** One server warning per process for an unknown value (section 14); the value is never logged. */
const warnOnce = (message: string) => {
  if (warned) return;
  warned = true;
  // eslint-disable-next-line no-console
  console.warn(message);
};

export function planGeneratorDefault(
  env: EngineDefaultEnv,
  warn: (message: string) => void = warnOnce,
): 'v1' | 'v2' {
  const raw = env.PLAN_GENERATOR_V2;
  if (raw === 'on') return 'v2';
  if (raw === 'off') return 'v1';
  if (raw !== undefined && raw !== '')
    warn('PLAN_GENERATOR_V2 is neither "on" nor "off"; treating it as unset.');
  return env.APP_ENV && V2_DEFAULT_ENVS.has(env.APP_ENV) ? 'v2' : 'v1';
}
