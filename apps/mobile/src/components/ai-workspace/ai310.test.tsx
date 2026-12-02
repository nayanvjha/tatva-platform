import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  certificationClaims,
  ENGINEERING_INDICATOR_NOTE,
  ENGINEERING_NEEDS_ENGINEER,
  ENGINEERING_STATUS_LABELS,
  type EngineeringCheckRun,
} from '@tatva/contracts';
import { ChecksPanel, wholeMm, type ChecksApi } from './ChecksPanel';
import { t } from './workspace-copy';

// AI3-10: Tatva checks in the phone's Spec tab. Every id and figure below is a TEST FIXTURE, not
// a check result of a real design.

jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

const ID = '11111111-1111-4111-8111-111111111111';
const RUN: EngineeringCheckRun = {
  run_id: '33333333-3333-4333-8333-333333333333',
  created_at: '2026-12-02T00:00:00.000Z',
  room: null,
  design_status: 'visual_concept',
  summary: { pass: 0, fail: 1, incomplete: 0, needs_engineer: 1 },
  records: [
    {
      id: '44444444-4444-4444-8444-444444444444',
      run_id: '33333333-3333-4333-8333-333333333333',
      subject_kind: 'member_item',
      subject_id: null,
      subject_ref: 'item-1',
      subject_label: 'Floating shelf',
      subject_version: null,
      layer: 4,
      method_id: 'beam.ss.udl',
      method_version: '1',
      method_status: 'draft',
      code_version: 'checks-1',
      status: 'fail',
      needs_engineer: true,
      inputs: [],
      missing: [],
      result: {
        value: 516.8,
        limit: 6,
        unit: 'mm',
        formula: '5 × w × L⁴ / (384 × E × I) × 1.5',
        note: 'Sag with books is about 516.8 mm, over the Tatva limit of 6 mm.',
        findings: [],
      },
      created_at: '2026-12-02T00:00:00.000Z',
    },
  ],
};

function fakeApi(over: Partial<ChecksApi> = {}): ChecksApi {
  return {
    latest: jest.fn(() =>
      Promise.resolve({
        ok: true as const,
        data: { run: null },
      }),
    ) as ChecksApi['latest'],
    validate: jest.fn(() =>
      Promise.resolve({ ok: true as const, data: RUN }),
    ) as ChecksApi['validate'],
    ...over,
  };
}

describe('ChecksPanel (AI3-10)', () => {
  it('is hidden while the switch is off', async () => {
    const api = fakeApi({
      latest: jest.fn(() =>
        Promise.resolve({ ok: false, status: 404 }),
      ) as unknown as ChecksApi['latest'],
    });
    render(<ChecksPanel projectId={ID} api={api} />);
    await flush();
    expect(screen.queryByTestId('ws-checks')).toBeNull();
  });

  it('shows the empty state, then the T7 shelf as over the limit and needing an engineer', async () => {
    const api = fakeApi();
    render(<ChecksPanel projectId={ID} api={api} />);
    await flush();
    expect(screen.getByTestId('ws-checks-none')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('ws-checks-span'), '1800');
    fireEvent.changeText(screen.getByTestId('ws-checks-thickness'), '12');
    fireEvent.press(screen.getByText(t('ws.checks.floating')));
    fireEvent.press(screen.getByTestId('ws-checks-shelf-run'));
    await flush();
    expect(api.validate).toHaveBeenCalledWith(
      ID,
      {
        items: [
          {
            kind: 'shelf',
            span_mm: 1800,
            thickness_mm: 12,
            material: 'plywood_mr',
            load: 'books',
            mounting: 'floating',
          },
        ],
      },
      expect.any(String),
    );
    expect(screen.getByTestId('ws-checks-status').props.children).toBe(
      ENGINEERING_STATUS_LABELS.fail,
    );
    expect(screen.getByTestId('ws-checks-engineer')).toBeTruthy();
    expect(screen.getByTestId('ws-checks-indicator')).toBeTruthy();
  });

  it('refuses a shelf that is not in whole millimetres without calling the server', async () => {
    const api = fakeApi();
    render(<ChecksPanel projectId={ID} api={api} />);
    await flush();
    fireEvent.changeText(screen.getByTestId('ws-checks-span'), '18.5');
    fireEvent.changeText(screen.getByTestId('ws-checks-thickness'), '12');
    fireEvent.press(screen.getByTestId('ws-checks-shelf-run'));
    await flush();
    expect(api.validate).not.toHaveBeenCalled();
    expect(screen.getByTestId('ws-checks-failure')).toBeTruthy();
    expect(wholeMm('1800')).toBe(1800);
    expect(wholeMm('-3')).toBeNull();
  });

  it('a failed run says so in plain words; a load error offers a retry', async () => {
    const api = fakeApi({
      latest: jest.fn(() =>
        Promise.resolve({ ok: false, status: 500 }),
      ) as unknown as ChecksApi['latest'],
      validate: jest.fn(() =>
        Promise.resolve({
          ok: false,
          status: 429,
        }),
      ) as unknown as ChecksApi['validate'],
    });
    render(<ChecksPanel projectId={ID} api={api} />);
    await flush();
    expect(screen.getByTestId('ws-checks-error')).toBeTruthy();
    fireEvent.press(screen.getByTestId('ws-checks-run'));
    await flush();
    expect(screen.getByTestId('ws-checks-failure').props.children).toBe(t('ws.checks.fail_busy'));
  });

  it('no check copy claims safety, a pass or certification, or says bare AI', () => {
    const keys = [
      'ws.checks.title',
      'ws.checks.note',
      'ws.checks.none',
      'ws.checks.empty',
      'ws.checks.method',
      'ws.checks.load',
    ] as const;
    const words = [
      ...keys.map((k) => t(k, { method: 'beam.ss.udl', version: '1' })),
      ENGINEERING_NEEDS_ENGINEER,
      ENGINEERING_INDICATOR_NOTE,
      ...Object.values(ENGINEERING_STATUS_LABELS),
    ];
    for (const w of words) {
      expect(certificationClaims(w)).toEqual([]);
      expect(w).not.toMatch(/\bpass(es)?\b|\bsafe\b|—/i);
      expect(w.replace(/Tatva AI/g, '')).not.toMatch(/\bAI\b/);
    }
  });
});
