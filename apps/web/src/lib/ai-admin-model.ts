import {
  AiCapability,
  type AdminAiMetrics,
  type AdminAiRouteChange,
  type AdminAiSettings,
  type AdminAiSettingsView,
  type AiPauseTarget,
  type AiRoute,
} from '@tatva/contracts';
import { CAPABILITY_LABEL, costText } from './ai-model';

/** AHS-P02.9: `geom_eval` (geometry previews) is a pause target, not a Tatva AI capability. */
const pauseLabel = (c: AiPauseTarget): string =>
  c === 'geom_eval' ? '3D previews' : CAPABILITY_LABEL[c];

/**
 * ARD 13 staff AI controls (prompt 13 E "Staff console"): the words and pure helpers behind the run
 * detail, metrics, settings and prompts pages. No key value ever reaches these pages: the settings
 * view carries only "set up" booleans per adapter.
 */

export const AI_ADMIN_COPY = {
  forbidden: "You don't have access to Tatva AI controls",
  forbiddenLine:
    'Tatva AI controls are open to Ops and Super admin. Ask a super admin if you need access.',
  readOnly: 'You can read these settings. Only a super admin can change them.',
  detailTitle: 'Tatva AI run',
  detailFailed: "We couldn't load this run.",
  detailMissing: 'This Tatva AI run was not found',
  detailMissingLine: 'Check the link, or open the run from Tatva AI runs list.',
  requestId: 'Request id',
  events: 'Steps',
  eventsCaption: 'Steps of this run, in order',
  eventsEmpty: 'No steps recorded for this run.',
  outputs: 'Outputs',
  outputsCaption: 'Outputs of this run',
  outputsEmpty: 'This run stored no outputs.',
  links: 'Linked records',
  params: 'Run params',
  paramsHidden:
    'The params are hidden. They can hold member text, so opening them needs an access reason, recorded with your name.',
  paramsShow: 'Show params',
  paramsHide: 'Hide params',
  paramsFailed: "We couldn't open the params. Try again.",
  backToRuns: 'Back to Tatva AI runs',
  openRun: 'Open the full run page',
  metricsTitle: 'Tatva AI metrics',
  metricsFailed: "We couldn't load Tatva AI metrics.",
  metricsEmpty: 'No Tatva AI runs in this window.',
  settingsTitle: 'Tatva AI settings',
  settingsFailed: "We couldn't load Tatva AI settings.",
  saved: 'Tatva AI settings saved',
  saveFailed: "We couldn't save this change. Nothing was changed. Try again.",
  saveForbidden: 'Only a super admin can change Tatva AI settings.',
  noChange: 'Nothing has changed yet.',
  promptsTitle: 'Tatva AI prompts',
  promptsFailed: "We couldn't load Tatva AI prompts.",
  promptsEmpty: 'No prompt versions for this feature.',
  promptsLine:
    'Prompt text is written in reviewed seed files, never here. You can choose which stored version is active.',
  makeActive: 'Make active',
  active: 'Active',
  setUp: 'Set up',
  notSetUp: 'Not set up',
} as const;

export const NONE = 'None';

/** "12.5%" from a 0 to 1 share; null shows a dash. */
export function percentText(share: number | null): string {
  if (share === null || Number.isNaN(share)) return '–';
  return `${(share * 100).toFixed(1)}%`;
}

/** A latency in ms as "850 ms" or "4.2 s"; null shows a dash. */
export function msText(ms: number | null): string {
  if (ms === null) return '–';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

/** Rupees from paise, or a dash when there is no figure. */
export function paiseText(paise: number | null): string {
  return paise === null ? '–' : costText(Math.round(paise));
}

/** The envelope line: "₹3.24 of ₹15,000.00 this month" or "No monthly cap set". */
export function envelopeText(m: AdminAiMetrics['envelope']): string {
  const used = costText(m.month_spend_paise);
  if (m.envelope_paise_month === null) return `${used} this month (no monthly cap set)`;
  return `${used} of ${costText(m.envelope_paise_month)} this month`;
}

/** One row of the diff preview a save shows before it asks for the reason. */
export interface DiffRow {
  key: string;
  before: string;
  after: string;
}

const show = (v: unknown): string => {
  if (v === undefined || v === null) return NONE;
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.length ? v.join(', ') : NONE;
  return JSON.stringify(v);
};

export function routeText(r: Partial<AiRoute> | Partial<AdminAiRouteChange> | undefined): string {
  if (!r || !r.primary) return NONE;
  const fb = r.fallback
    ? `, fallback ${r.fallback}${r.fallback_model_id ? ` ${r.fallback_model_id}` : ''}`
    : '';
  return `${r.primary} ${r.model_id ?? ''} (${r.region ?? ''})${fb}`.replace(/\s+/g, ' ').trim();
}

/** The before and after of every key a patch touches, in staff words. Unchanged keys are left out. */
export function settingsDiff(view: AdminAiSettingsView, patch: AdminAiSettings): DiffRow[] {
  const rows: DiffRow[] = [];
  const push = (key: string, before: string, after: string) => {
    if (before !== after) rows.push({ key, before, after });
  };
  if (patch.kill_switch !== undefined)
    push('Kill switch', show(view.kill_switch), show(patch.kill_switch));
  if (patch.paused_capabilities !== undefined)
    push(
      'Paused features',
      show(view.paused_capabilities.map(pauseLabel)),
      show(patch.paused_capabilities.map(pauseLabel)),
    );
  if (patch.envelope_paise_month !== undefined)
    push(
      'Monthly cap',
      view.envelope_paise_month === null ? NONE : costText(view.envelope_paise_month),
      patch.envelope_paise_month === null ? NONE : costText(patch.envelope_paise_month),
    );
  for (const [cap, on] of Object.entries(patch.capabilities ?? {}))
    push(
      `Feature: ${CAPABILITY_LABEL[cap as AiCapability]}`,
      show(view.capabilities[cap as AiCapability] ?? false),
      show(on),
    );
  for (const [name, p] of Object.entries(patch.providers ?? {}))
    push(`Provider: ${name}`, show(view.providers[name]?.enabled ?? false), show(p.enabled));
  for (const [cap, r] of Object.entries(patch.routes ?? {})) {
    const before = view.routes[cap as AiCapability];
    const merged = {
      ...before,
      ...r,
      fallback: r?.fallback === null ? undefined : (r?.fallback ?? before?.fallback),
    };
    push(`Route: ${CAPABILITY_LABEL[cap as AiCapability]}`, routeText(before), routeText(merged));
  }
  if (patch.prompt_activation) {
    const c = patch.prompt_activation.capability;
    push(
      `Active prompt: ${CAPABILITY_LABEL[c]}`,
      view.active_prompts[c] ?? NONE,
      patch.prompt_activation.version,
    );
  }
  return rows;
}

/** The capabilities in a fixed order, for the switches and route rows. */
export const CAPABILITIES = AiCapability.options;

/** Default metrics window: the last 30 days ending today (UTC). */
export function defaultWindow(today = new Date()): { from: string; to: string } {
  const to = today.toISOString().slice(0, 10);
  const from = new Date(today.getTime() - 29 * 86_400_000).toISOString().slice(0, 10);
  return { from, to };
}

/** A short pretty form of an event detail for the steps table (never member text: the API strips it). */
export function detailText(detail: Record<string, unknown>): string {
  const keys = Object.keys(detail);
  if (keys.length === 0) return NONE;
  return keys.map((k) => `${k}: ${show(detail[k])}`).join('; ');
}
