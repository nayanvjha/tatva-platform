import type { AdminAiRunRow, AiCapability, AiRunStatus, ReportTarget } from '@tatva/contracts';
import type { IconName } from '@tatva/icons/web';
import type { Tone } from '@/components/ui/Status';

/**
 * MB-8 staff AI surfaces (prompt 09 section 9, web console): the words the console uses for AI
 * capabilities, run states and report targets, and the provenance rows ADM-26 and the AI runs
 * list show. Provenance is always visible; the output never is without an access reason.
 */

/** The capabilities in staff words (the four live ones first, OD-02; TB-9 adds the assistant). */
export const CAPABILITY_LABEL: Readonly<Record<AiCapability, string>> = {
  room_analysis: 'Room analysis',
  room_redesign: 'Room redesign',
  design_brief: 'Design brief',
  moodboard: 'Moodboard',
  pro_brief: 'Professional brief',
  boq_draft: 'BOQ draft',
  client_update: 'Client update',
  design_assistant: 'Design assistant',
  // DS-042 (D-DS-200): the Design Studio capabilities, all switched off.
  plan_brief: 'Plan brief',
  plan_edit: 'Plan assistant',
  plan_explain: 'Plan explanations',
  plan_render: 'Plan render',
  // ARD 03A (0066): the AI Room Design Engine steps, all switched off until their prompts.
  reference_analysis: 'Reference analysis',
  design_spec: 'Design spec',
  room_edit: 'Room edit',
  room_segment: 'Room selection',
  design_turn: 'Redesign chat',
  room_check: 'Output check',
  spatial_explain: 'Spatial explanations',
  image_generate: 'New picture',
  image_outpaint: 'Extend picture',
  image_enhance: 'Improve picture',
  image_upscale: 'Enlarge picture',
  image_to_video: 'Video',
  // AI3-09: the furniture spec.
  furniture_spec: 'Furniture spec',
  // AHS-P02.7: furniture part model proposals.
  part_model: 'Furniture parts',
};

/** Run status pills: tone, icon and label, never colour alone. */
export const RUN_STATUS: Readonly<
  Record<AiRunStatus, { tone: Tone; icon: IconName; label: string }>
> = {
  queued: { tone: 'neutral', icon: 'status-pending', label: 'Queued' },
  running: { tone: 'info', icon: 'loading', label: 'Running' },
  partial: { tone: 'info', icon: 'status-not-started', label: 'Partly done' },
  done: { tone: 'success', icon: 'status-success', label: 'Done' },
  failed: { tone: 'danger', icon: 'status-danger', label: 'Failed' },
  cancelled: { tone: 'neutral', icon: 'status-danger', label: 'Cancelled' },
  blocked_policy: { tone: 'warning', icon: 'status-blocked', label: 'Blocked by policy' },
  unclear_photo: { tone: 'warning', icon: 'image-missing', label: 'Unclear photo' },
};

/** ADM-21 queue "Type" (MVP-D-057 plus Amendment A's board and AI output targets). */
export const REPORT_TARGET_LABEL: Readonly<Record<ReportTarget, string>> = {
  user: 'Person',
  message: 'Message',
  portfolio_project: 'Portfolio project',
  portfolio_image: 'Portfolio photo',
  board: 'Board',
  ai_output: 'Tatva AI output',
  library_design: 'Library design',
  // BF-140 / DS-060: a comment on a shared plan (staff decisions are DS-066).
  plan_comment: 'Plan comment',
  // W4.01: a job (project record) reported from the phone.
  project: 'Job',
};

/** The provenance a run carries (`AiProvenance` plus the capability it ran for). */
export type ProvenanceSource = Pick<
  AdminAiRunRow,
  'capability' | 'provider' | 'model_id' | 'prompt_version' | 'region' | 'data_left_india'
>;

export const NOT_RECORDED = 'Not recorded';

/** "Yes, processed outside India" or "No, stayed in India" for `data_left_india`. */
export function dataLeftIndiaText(left: boolean): string {
  return left ? 'Yes, processed outside India' : 'No, stayed in India';
}

/**
 * The ADM-26 provenance block rows, in the order prompt 09 section 9 names them: feature
 * (capability), model, prompt version, region, then whether data left India.
 */
export function provenanceRows(p: ProvenanceSource): { label: string; value: string }[] {
  const model = p.model_id ? (p.provider ? `${p.model_id} (${p.provider})` : p.model_id) : null;
  return [
    { label: 'Feature', value: CAPABILITY_LABEL[p.capability] },
    { label: 'Model', value: model ?? NOT_RECORDED },
    { label: 'Prompt version', value: p.prompt_version },
    { label: 'Region', value: p.region ?? NOT_RECORDED },
    { label: 'Data left India', value: dataLeftIndiaText(p.data_left_india) },
  ];
}

/** Rupees from paise, two places ("₹1.20"). */
export function costText(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

/** "4.2 s" or "850 ms"; a run without a finish shows a dash. */
export function latencyText(ms: number | null): string {
  if (ms === null) return '–';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Stored file ids inside a run's output (any `file_id` or `file_ids` key, at any depth), so the
 * output images can be opened through the audited private file read. Order kept, no repeats.
 */
export function outputFileIds(output: unknown): string[] {
  const found: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === 'string' && UUID.test(v) && !found.includes(v)) found.push(v);
  };
  const walk = (node: unknown, depth: number) => {
    if (depth > 6 || node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const n of node) walk(n, depth + 1);
      return;
    }
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === 'file_id') add(v);
      else if (k === 'file_ids' && Array.isArray(v)) v.forEach(add);
      else walk(v, depth + 1);
    }
  };
  walk(output, 0);
  return found;
}
