import type { AdminAiRunRow } from '@tatva/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/ai/runs',
  useSearchParams: () => new URLSearchParams(),
}));

const { AiProvenanceBlock, ReportTypeCell, RunStatusPill } =
  await import('@/components/admin/ai/AiParts');
const { AiOutputGate, AiOutputPanel, OUTPUT_COPY, outputProblem } =
  await import('@/components/admin/ai/AiOutputGate');
const { AccessReasonDialog } = await import('@/components/verification/AccessReason');
const { DataTable } = await import('@/components/ui/DataTable');
const { navFor } = await import('@/components/admin/nav');
const { runColumns, RUNS_COPY } = await import('./(app)/ai/runs/columns');
const model = await import('@/lib/ai-model');
const { AdminApiError } = await import('@/lib/admin-client');

const html = (ui: ReactElement) =>
  renderToStaticMarkup(ui)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const run = (over: Partial<AdminAiRunRow> = {}): AdminAiRunRow => ({
  id: id(1),
  capability: 'room_redesign',
  status: 'done',
  provider: 'fake',
  model_id: 'fake-image-1',
  region: 'ap-south-1',
  prompt_version: 'room_redesign@3',
  data_left_india: false,
  attempt: 1,
  tokens_in: 1200,
  tokens_out: 300,
  images_out: 2,
  cost_paise: 120,
  latency_ms: 4200,
  error_code: null,
  created_at: '2026-10-26T09:30:00.000Z',
  finished_at: '2026-10-26T09:30:04.000Z',
  ...over,
});

describe('ADM-21 queue type (MB-8 T18)', () => {
  it('a Tatva AI output row says "Tatva AI output" with the capability on a second line', () => {
    const out = html(<ReportTypeCell target="ai_output" capability="room_redesign" />);
    expect(out).toMatch(
      /<span>Tatva AI output<\/span><span class="[^"]*typeSecond[^"]*">Room redesign<\/span>/,
    );
  });

  it('other targets are one line, and the capability is ignored for them', () => {
    expect(html(<ReportTypeCell target="portfolio_image" />)).toBe('Portfolio photo');
    expect(html(<ReportTypeCell target="board" capability="moodboard" />)).toBe('Board');
    expect(model.REPORT_TARGET_LABEL.ai_output).toBe('Tatva AI output');
  });
});

describe('ADM-26 provenance block (MB-8 T18)', () => {
  it('shows feature, model, prompt version, region and data_left_india, in that order', () => {
    const out = html(<AiProvenanceBlock run={run()} />);
    expect(out).toContain('aria-label="Tatva AI provenance"');
    const labels = [...out.matchAll(/<dt>([^<]+)<\/dt>/g)].map((m) => m[1]);
    expect(labels).toEqual(['Feature', 'Model', 'Prompt version', 'Region', 'Data left India']);
    expect(out).toContain('<dd>Room redesign</dd>');
    expect(out).toContain('<dd>fake-image-1 (fake)</dd>');
    expect(out).toContain('<dd>room_redesign@3</dd>');
    expect(out).toContain('<dd>ap-south-1</dd>');
    expect(out).toContain('<dd>No, stayed in India</dd>');
    expect(out).not.toContain('<img');
  });

  it('a run that left India says so; missing model and region read "Not recorded"', () => {
    const out = html(
      <AiProvenanceBlock
        run={run({ data_left_india: true, model_id: null, provider: null, region: null })}
        headingLevel={3}
      />,
    );
    expect(out).toContain('<h3');
    expect(out).toContain('<dd>Yes, processed outside India</dd>');
    expect(out.match(/<dd>Not recorded<\/dd>/g)).toHaveLength(2);
  });
});

describe('Tatva AI output behind an access reason (MB-8 T18)', () => {
  it('hidden by default: the reason line and Show output; no image and no output data', () => {
    const out = html(<AiOutputGate runId={id(1)} query={{}} />);
    expect(out).toContain(OUTPUT_COPY.hidden);
    expect(out).toContain('Show output');
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<pre');
    // The reason dialog is mounted closed until "Show output" is pressed.
    expect(out).toMatch(/<dialog[^>]*>/);
    expect(out).not.toMatch(/<dialog[^>]*open/);
  });

  it('the hidden panel never draws an image even when images are known', () => {
    const out = html(<AiOutputPanel view={{ kind: 'hidden' }} />);
    expect(out).not.toContain('<img');
  });

  it('after a reason is recorded: the output images and the structured output, with Hide', () => {
    const out = html(
      <AiOutputPanel
        view={{
          kind: 'shown',
          output: { concepts: [{ file_id: id(9), title: 'Warm minimal' }] },
          images: [
            {
              url: 'https://files.example/signed/9',
              expires_at: '2026-10-26T10:00:00.000Z',
              mime: 'image/png',
              width: 1024,
              height: 768,
            },
          ],
        }}
      />,
    );
    expect(out).toContain('<img');
    expect(out).toContain('src="https://files.example/signed/9"');
    expect(out).toContain('alt="Tatva AI output image 1"');
    expect(out).toContain('Warm minimal');
    expect(out).toContain('Hide output');
    expect(out).not.toContain(OUTPUT_COPY.hidden);
  });

  it('the dialog asks why, with Tatva AI output presets and Show output', () => {
    const out = html(
      <AccessReasonDialog open kind="ai_output" onConfirm={() => {}} onClose={() => {}} />,
    );
    expect(out).toContain('Why are you opening this Tatva AI output?');
    expect(out).toContain('<option value="Report review" selected="">Report review</option>');
    expect(out).toContain('Support ticket');
    expect(out).toContain('This is recorded with your name each time you open a Tatva AI output.');
  });

  it('output file ids are found at any depth, once each', () => {
    expect(
      model.outputFileIds({
        file_id: id(1),
        concepts: [{ file_id: id(2) }, { file_ids: [id(2), id(3), 'not-an-id'] }],
      }),
    ).toEqual([id(1), id(2), id(3)]);
    expect(model.outputFileIds(null)).toEqual([]);
  });

  it('a refused read names the role; anything else asks to try again', () => {
    expect(outputProblem(new AdminApiError('STAFF_ROLE_REQUIRED', {}, 'r', 403))).toBe(
      OUTPUT_COPY.forbidden,
    );
    expect(outputProblem(new Error('x'))).toBe(OUTPUT_COPY.failed);
  });
});

describe('Tatva AI runs list (MB-8 T18)', () => {
  const table = (rows: AdminAiRunRow[]) =>
    html(
      <DataTable
        caption={RUNS_COPY.caption}
        columns={runColumns()}
        rows={rows}
        rowKey={(r) => r.id}
        rowHref={(r) => `/ai/runs?run=${r.id}`}
        empty={{ kind: 'cleared', title: RUNS_COPY.empty, line: RUNS_COPY.emptyLine }}
      />,
    );

  it('lists rows with provenance columns and never an output', () => {
    const out = table([
      run(),
      run({
        id: id(2),
        capability: 'room_analysis',
        status: 'blocked_policy',
        data_left_india: true,
        cost_paise: 35,
      }),
    ]);
    const headers = [...out.matchAll(/<th scope="col"[^>]*>([^<]+)<\/th>/g)].map((m) => m[1]);
    expect(headers).toEqual([
      'Feature',
      'Status',
      'Model',
      'Prompt version',
      'Region',
      'Data left India',
      'Cost',
      'Started',
    ]);
    expect(out.match(/<tbody>.*<\/tbody>/s)?.[0].match(/<tr/g)).toHaveLength(2);
    expect(out).toContain(`href="/ai/runs?run=${id(1)}"`);
    expect(out).toContain('Room redesign');
    expect(out).toContain('Room analysis');
    expect(out).toContain('Blocked by policy');
    expect(out).toContain('₹1.20');
    expect(out).toContain('₹0.35');
    expect(out).not.toContain('<img');
  });

  it('empty: the cleared message', () => {
    expect(table([])).toContain(RUNS_COPY.empty);
  });

  it('status pills carry icon and label for every status', () => {
    for (const s of Object.keys(model.RUN_STATUS) as (keyof typeof model.RUN_STATUS)[]) {
      expect(html(<RunStatusPill status={s} />)).toContain(model.RUN_STATUS[s].label);
    }
  });

  it('nav: Tatva AI runs sits under Reports for Ops and Super admin, never for Support', () => {
    const ops = navFor('ops')[0]!.items.map((i) => i.label);
    expect(ops.slice(ops.indexOf('Reports'))).toEqual([
      'Reports',
      'Tatva AI runs',
      'Tatva AI eval',
      'Tatva AI scorecard',
      'Tatva AI metrics',
      'Tatva AI settings',
      'Tatva AI prompts',
      'Tatva AI rulebook',
      'Tatva AI knowledge',
    ]);
    expect(navFor('super_admin')[0]!.items.map((i) => i.href)).toContain('/ai/runs');
    expect(navFor('support').flatMap((g) => g.items.map((i) => i.label))).not.toContain(
      'Tatva AI runs',
    );
  });
});
