import type {
  AdminAiMetrics,
  AdminAiPromptRow,
  AdminAiRunDetail,
  AdminAiSettingsView,
} from '@tatva/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/ai/settings',
  useSearchParams: () => new URLSearchParams(),
}));

const { RunDetailView } = await import('@/components/admin/ai/RunDetail');
const { RunParamsPanel } = await import('@/components/admin/ai/RunParamsGate');
const { MetricsTables } = await import('@/components/admin/ai/MetricsTables');
const { AiSettingsEditor, DiffPreview, saveProblem, AdapterBadges } =
  await import('@/components/admin/ai/AiSettingsEditor');
const { PromptCard } = await import('@/components/admin/ai/PromptVersions');
const { ToastProvider } = await import('@/components/ui/Toast');
const model = await import('@/lib/ai-admin-model');
const { AdminApiError } = await import('@/lib/admin-client');

const html = (ui: ReactElement) =>
  renderToStaticMarkup(ui)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REQ = '11111111-2222-4333-8444-555555555555';

const detail: AdminAiRunDetail = {
  run: {
    id: id(1),
    capability: 'room_redesign',
    status: 'done',
    provider: 'gemini',
    model_id: 'gemini-nano-banana-2.1',
    region: 'global',
    prompt_version: 'c4',
    data_left_india: true,
    attempt: 2,
    tokens_in: 10,
    tokens_out: 20,
    images_out: 1,
    cost_paise: 350,
    latency_ms: 9000,
    error_code: null,
    created_at: '2026-11-25T09:00:00.000Z',
    finished_at: '2026-11-25T09:00:09.000Z',
    parent_run_id: null,
    started_at: '2026-11-25T09:00:01.000Z',
    nonce_set: true,
    reserved_paise: 0,
    answered_model: 'fake-fallback-1',
  },
  request_id: REQ,
  params: null,
  param_keys: ['controls', 'prompt'],
  events: [
    {
      id: id(10),
      step: 'provider',
      started_at: '2026-11-25T09:00:02.000Z',
      finished_at: '2026-11-25T09:00:08.000Z',
      outcome: 'ok',
      provider: 'gemini',
      latency_ms: 6000,
      request_id: REQ,
      detail: { attempt: 1 },
    },
  ],
  outputs: [
    {
      id: id(20),
      variant_index: 0,
      file_id: id(21),
      kept: true,
      moderation_status: 'pending',
      checks: { size: true },
      created_at: '2026-11-25T09:00:09.000Z',
    },
  ],
  links: { project_id: id(30), edit_ids: [], turn_ids: [], version_ids: [id(31)] },
};

const view: AdminAiSettingsView = {
  kill_switch: false,
  paused_capabilities: [],
  envelope_paise_month: 1_500_000,
  month_spend_paise: 32_400,
  routes: {
    room_redesign: { primary: 'gemini', model_id: 'gemini-nano-banana-2.1', region: 'global' },
  },
  providers: { anthropic: { enabled: true }, gemini: { enabled: true } },
  capabilities: { room_redesign: true, room_edit: false },
  active_prompts: { room_redesign: 'c4' },
  adapters: [
    { name: 'anthropic', set_up: true },
    { name: 'gemini', set_up: false },
  ],
  pickup: { api_cache_ms: 30_000, worker: 'every_job' },
};

describe('ARD 13 run detail', () => {
  it('shows provenance, the request id, the steps with request ids, outputs and links', () => {
    const out = html(<RunDetailView detail={detail} />);
    expect(out).toContain('Tatva AI provenance');
    expect(out.split(REQ).length - 1).toBeGreaterThanOrEqual(2);
    expect(out).toContain('provider');
    expect(out).toContain('6.0 s');
    expect(out).toContain('pending');
    expect(out).toContain(id(31));
    expect(out).toContain('₹3.50');
    // W0.05: the fallback model that answered.
    expect(out).toContain('Answered by fallback');
    expect(out).toContain('fake-fallback-1');
    expect(out).not.toContain('<img');
  });

  it('params stay hidden behind the reason, showing keys only', () => {
    const hidden = html(<RunParamsPanel params={null} paramKeys={detail.param_keys} />);
    expect(hidden).toContain(model.AI_ADMIN_COPY.paramsHidden);
    expect(hidden).toContain('controls, prompt');
    expect(hidden).not.toContain('<pre');
    const shown = html(<RunParamsPanel params={{ prompt: 'warm room' }} paramKeys={[]} />);
    expect(shown).toContain('warm room');
  });
});

describe('ARD 13 metrics', () => {
  const m: AdminAiMetrics = {
    from: '2026-11-01',
    to: '2026-11-25',
    computed_at: '2026-11-25T10:00:00.000Z',
    totals: { runs: 40, failed: 4, failure_rate: 0.1, retried: 2, retry_rate: 0.05 },
    latency: [
      { capability: 'room_analysis', provider: 'anthropic', runs: 30, p50_ms: 4200, p95_ms: 9100 },
    ],
    failures: [{ error_code: 'PROVIDER_TIMEOUT', runs: 4, share: 0.1 }],
    runs_per_day: [{ day: '2026-11-24', runs: 12 }],
    images: {
      image_cost_paise: 1000,
      outputs: 8,
      accepted: 4,
      cost_per_accepted_paise: 250,
      definition: 'An image output is accepted when it was kept.',
    },
    envelope: { month_spend_paise: 32_400, envelope_paise_month: 1_500_000 },
  };
  it('draws totals, latency, failures, days, images with the definition and the cap', () => {
    const out = html(<MetricsTables m={m} />);
    for (const s of [
      '10.0%',
      '5.0%',
      '4.2 s',
      '9.1 s',
      'PROVIDER_TIMEOUT',
      '2026-11-24',
      '₹2.50',
      'accepted when it was kept',
      '₹324.00 of ₹15000.00 this month',
    ])
      expect(out).toContain(s);
  });
  it('helpers: dashes for missing figures, a cap line without a cap', () => {
    expect(model.percentText(null)).toBe('–');
    expect(model.msText(null)).toBe('–');
    expect(model.envelopeText({ month_spend_paise: 0, envelope_paise_month: null })).toContain(
      'no monthly cap set',
    );
  });
});

describe('ARD 13 settings', () => {
  it('adapters show set up or not set up, never a key', () => {
    const out = html(<AdapterBadges view={view} />);
    expect(out).toContain('Set up');
    expect(out).toContain('Not set up');
    expect(out.toLowerCase()).not.toMatch(/api_key|secret/);
  });

  it('ops reads only: no save buttons; super admin sees them', () => {
    const ops = html(
      <ToastProvider>
        <AiSettingsEditor initial={view} canWrite={false} />
      </ToastProvider>,
    );
    expect(ops).toContain(model.AI_ADMIN_COPY.readOnly);
    expect(ops).not.toContain('Save route');
    const admin = html(
      <ToastProvider>
        <AiSettingsEditor initial={view} canWrite />
      </ToastProvider>,
    );
    expect(admin).toContain('Save route');
    expect(admin).toContain('gemini gemini-nano-banana-2.1 (global)');
  });

  it('the diff names each changed key with before and after, and leaves out unchanged ones', () => {
    const rows = model.settingsDiff(view, {
      kill_switch: true,
      envelope_paise_month: 1_500_000,
      routes: {
        room_edit: {
          primary: 'gemini',
          model_id: 'gemini-nano-banana-2.1',
          region: 'global',
          fallback: null,
        },
      },
      prompt_activation: { capability: 'room_redesign', version: 'c3' },
    });
    expect(rows).toEqual([
      { key: 'Kill switch', before: 'Off', after: 'On' },
      { key: 'Route: Room edit', before: 'None', after: 'gemini gemini-nano-banana-2.1 (global)' },
      { key: 'Active prompt: Room redesign', before: 'c4', after: 'c3' },
    ]);
    const table = html(<DiffPreview rows={rows} />);
    expect(table).toContain('Before');
    expect(html(<DiffPreview rows={[]} />)).toContain(model.AI_ADMIN_COPY.noChange);
  });

  it('a refused save says why', () => {
    expect(saveProblem(new AdminApiError('FORBIDDEN', {}, undefined, 403))).toBe(
      model.AI_ADMIN_COPY.saveForbidden,
    );
    expect(saveProblem(new Error('x'))).toBe(model.AI_ADMIN_COPY.saveFailed);
  });
});

describe('ARD 13 prompts', () => {
  const row: AdminAiPromptRow = {
    id: id(40),
    capability: 'room_redesign',
    version: 'c3',
    owner: 'ard',
    active: false,
    system: 'You redesign rooms.',
    template: '{{brief}}',
    created_at: '2026-11-24T00:00:00.000Z',
  };
  it('shows text and Make active only for super admin on an inactive version', () => {
    const admin = html(<PromptCard row={row} canWrite />);
    expect(admin).toContain('You redesign rooms.');
    expect(admin).toContain('Make active');
    expect(html(<PromptCard row={row} canWrite={false} />)).not.toContain('Make active');
    const active = html(<PromptCard row={{ ...row, active: true }} canWrite />);
    expect(active).toContain('Active');
    expect(active).not.toContain('Make active');
  });
});
