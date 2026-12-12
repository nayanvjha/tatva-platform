import {
  FEATURE_FLAG_BY_ID,
  flagDefault,
  type FeatureFlagId,
  type FlagEnv,
} from '@tatva/contracts';

/**
 * EC-003: the web has no member sign-in yet (003a), so the public site reads its switches from
 * server environment variables. Each variable is a per-environment override of the central
 * registry: `on` or `off` decides, and unset takes the registry default for `APP_ENV` (ON in
 * local and staging, OFF in production, D-EC-01). Unknown environments count as production.
 */
export const WEB_FLAG_VARS = {
  plan_generation: 'PLAN_STUDIO',
  plan_generator_v2: 'PLAN_GENERATOR_V2',
  // SI-002: the read-only, uncalibrated Spatial Intelligence index view.
  spatial_index: 'SPATIAL_INDEX',
  // SI-004/005/006: the read-only findings, recommendations and Snapshot report panels.
  spatial_findings: 'SPATIAL_FINDINGS',
  spatial_recommendations: 'SPATIAL_RECOMMENDATIONS',
  spatial_report: 'SPATIAL_REPORT',
  // SI-007: the interactive sun-path, circulation heatmap and ventilation overlays.
  spatial_simulation: 'SPATIAL_SIMULATION',
  // SI-003: the confirm-geometry gate for an uploaded plan.
  spatial_capture: 'SPATIAL_CAPTURE',
  // G-21: plan input (DXF and PDF line reading, sketch mode, confidence bands, review list).
  plan_input: 'PLAN_INPUT',
  // G-22: Plan Studio tools.
  plan_tape_measure: 'PLAN_TAPE_MEASURE',
  plan_ceilings: 'PLAN_CEILINGS',
  // Scenario 2 W3.03: modular kitchen cabinets.
  plan_modules: 'PLAN_MODULES',
  // Scenario 2 W3.05: wall panels.
  plan_panels: 'PLAN_PANELS',
  plan_saved_cameras: 'PLAN_SAVED_CAMERAS',
  // G-23: professional exports.
  plan_export_ifc: 'PLAN_EXPORT_IFC',
  plan_export_boq_xlsx: 'PLAN_EXPORT_BOQ_XLSX',
  // AHS-P03.3: the read-only Checks section of a modelled furniture piece. AHS-P03.5: its piece
  // exports in the export dialog.
  part_model: 'PART_MODEL',
  // AHS-P05.1 (C9 option A): the web 3D editor workspace. AHS-P05.2: read through `editor3dOn`,
  // which follows the stored switch from `GET /app/features` unless this variable says on or off.
  editor_3d: 'EDITOR_3D',
} as const satisfies Partial<Record<FeatureFlagId, string>>;

export type WebFlag = keyof typeof WEB_FLAG_VARS;

export function webEnv(raw: string | undefined): FlagEnv {
  if (raw === 'local' || raw === 'development') return 'local';
  if (raw === 'test' || raw === 'staging') return raw;
  return 'production';
}

export function webFlagOn(id: WebFlag, env: Record<string, string | undefined>): boolean {
  const own = env[WEB_FLAG_VARS[id]];
  const on =
    own === 'on'
      ? true
      : own === 'off'
        ? false
        : flagDefault(FEATURE_FLAG_BY_ID.get(id)!, webEnv(env.APP_ENV));
  // Generator v2 and the 3D editor need Plan Studio itself (the registry's `requires`).
  if (id === 'plan_generator_v2' || id === 'editor_3d')
    return on && webFlagOn('plan_generation', env);
  return on;
}

/**
 * AHS-P05.2: whether the web 3D editor is on, so staff can switch it in the console without a web
 * redeploy. Precedence, first match wins:
 * 1. Plan Studio off on this server (`PLAN_STUDIO`, as `webFlagOn` reads it): off.
 * 2. `EDITOR_3D=on` or `EDITOR_3D=off` on this server: that (a per-server override, kept for the
 *    Playwright test servers and as a web-side kill switch).
 * 3. Otherwise the API's resolved state of `editor_3d` from `GET /app/features` (the stored
 *    `features.editor_3d` switch with its needs): on only when that state is `on`.
 * 4. The API could not be read (`apiState` null): off.
 */
export function editor3dOn(
  apiState: string | null | undefined,
  env: Record<string, string | undefined>,
): boolean {
  if (!webFlagOn('plan_generation', env)) return false;
  const own = env[WEB_FLAG_VARS.editor_3d];
  if (own === 'on') return true;
  if (own === 'off') return false;
  return apiState === 'on';
}

/**
 * G-03 task 9 (TD-36): the one web sign-in gate. Web member pages (sign-in, the Plan Studio
 * account pages, the AI helpers, Wall Studio, the supplier area, the member shell) exist only with
 * `WEB_MEMBER_SIGNIN=on` on this server; anything else, including unset, is off.
 */
export function memberSignInOn(env: Record<string, string | undefined>): boolean {
  return env.WEB_MEMBER_SIGNIN === 'on';
}

/** Spec 7.6: a link to a switched-off area. No feature names that are not public. */
export const NOT_AVAILABLE_COPY = {
  title: "This part of Tatva isn't available yet.",
  body: 'Everything else on Tatva works as usual.',
  action: 'Go home',
  code: 'NOT_AVAILABLE',
} as const;
