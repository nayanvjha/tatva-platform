import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { AiImageRun, FurnitureSpecView } from '@tatva/contracts';
import {
  FurniturePanel,
  createFailureText,
  parseMissing,
  rangeLine,
  type FurnitureApi,
} from './FurniturePanel';
import { t } from './workspace-copy';

// AI3-09: furniture specs in the phone's Spec tab. Every id, size and name below is a TEST
// FIXTURE, not Tatva AI output or a product claim.

jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

const ID = '11111111-1111-4111-8111-111111111111';
const SPEC_ID = '22222222-2222-4222-8222-222222222222';
const RULE = {
  rule_id: 'FUR-CHR-01',
  min: 430,
  max: 485,
  basis: 'assumption' as const,
  assumption: true,
  source: 'TATVA-DOCS/27 doc 06 3.2',
};

const SPEC: FurnitureSpecView = {
  id: SPEC_ID,
  project_id: ID,
  category: 'chair',
  title: 'Oak dining chair',
  version: 1,
  values: [
    {
      parameter: 'seat_height',
      label: 'Seat height',
      unit: 'mm',
      value: 450,
      origin: 'specified',
      rule: RULE,
      range: 'within',
    },
    {
      parameter: 'seat_depth',
      label: 'Seat depth',
      unit: 'mm',
      value: 380,
      origin: 'specified',
      rule: { ...RULE, rule_id: 'FUR-CHR-02', min: 400, max: 450 },
      range: 'below',
    },
    {
      parameter: 'seat_width',
      label: 'Seat width',
      unit: 'mm',
      value: 460,
      origin: 'proposed',
      rule: { ...RULE, rule_id: 'FUR-CHR-03', min: 450, max: null },
      range: 'within',
    },
  ],
  missing: [
    { parameter: 'back_angle', label: 'Back angle', unit: 'deg' },
    { parameter: 'joint_types', label: 'Joint types', unit: 'text' },
  ],
  materials: [{ part: 'frame', source: 'knowledge', ref_id: ID, name: 'Oak', note: null }],
  structure: { state: 'needs_test_data' },
  design_status: 'preliminary_design',
  created_at: '2026-12-02T00:00:00.000Z',
  updated_at: '2026-12-02T00:00:00.000Z',
};

const RUN = { run_id: ID } as unknown as AiImageRun;

function fakeApi(over: Partial<FurnitureApi> = {}): FurnitureApi {
  return {
    list: jest.fn(() => Promise.resolve({ ok: true as const, data: { items: [SPEC] } })),
    create: jest.fn(() =>
      Promise.resolve({ ok: true as const, data: { ...SPEC, id: ID, title: 'New chair' } }),
    ),
    update: jest.fn(() =>
      Promise.resolve({
        ok: true as const,
        data: { ...SPEC, version: 2, missing: SPEC.missing.slice(1) },
      }),
    ),
    remove: jest.fn(() => Promise.resolve({ ok: true as const, data: undefined })),
    startConcept: jest.fn(() => Promise.resolve({ ok: true as const, data: RUN })),
    ...over,
  };
}

describe('AI3-09 furniture specs (phone)', () => {
  it('shows each value with who gave it, its Tatva range, the missing list and strength', async () => {
    render(<FurniturePanel projectId={ID} api={fakeApi()} />);
    await flush();
    expect(screen.getByText('Oak dining chair')).toBeTruthy();
    expect(screen.getByText('Early design')).toBeTruthy();
    expect(screen.getByText('Seat height: 450 mm')).toBeTruthy();
    expect(
      screen.getByText('Tatva range 430 to 485 mm (FUR-CHR-01, a Tatva assumption)'),
    ).toBeTruthy();
    expect(screen.getAllByTestId('ws-furn-origin-specified')).toHaveLength(2);
    expect(screen.getAllByTestId('ws-furn-origin-proposed')).toHaveLength(1);
    expect(screen.getByText('Proposed by Tatva AI')).toBeTruthy();
    expect(screen.getByTestId('ws-furn-outside-seat_depth')).toBeTruthy();
    expect(screen.getByText(t('ws.furn.missing'))).toBeTruthy();
    expect(screen.getByTestId('ws-furn-missing-back_angle')).toBeTruthy();
    expect(screen.getByTestId('ws-furn-missing-joint_types')).toBeTruthy();
    expect(screen.getByText('Frame: Oak')).toBeTruthy();
    expect(screen.getByTestId('ws-furn-structure')).toBeTruthy();
  });

  it('hides itself while the switch is off (404)', async () => {
    const api = fakeApi({
      list: jest.fn(() =>
        Promise.resolve({ ok: false as const, status: 404, code: 'NOT_FOUND', details: {} }),
      ),
    });
    render(<FurniturePanel projectId={ID} api={api} />);
    await flush();
    expect(screen.queryByTestId('ws-furn')).toBeNull();
  });

  it('makes a spec from the category and words, and says plainly when Tatva AI is not set up', async () => {
    const api = fakeApi({
      create: jest.fn(() =>
        Promise.resolve({ ok: false as const, status: 503, code: 'AI_DISABLED', details: {} }),
      ),
    });
    render(<FurniturePanel projectId={ID} api={api} />);
    await flush();
    fireEvent.press(screen.getByLabelText('Wardrobe'));
    fireEvent.changeText(screen.getByTestId('ws-furn-text'), 'A hinged wardrobe');
    fireEvent.press(screen.getByTestId('ws-furn-make'));
    await flush();
    expect(api.create).toHaveBeenCalledWith(
      ID,
      { category: 'wardrobe', text: 'A hinged wardrobe' },
      expect.any(String),
    );
    expect(screen.getByText(t('ws.furn.fail_setup'))).toBeTruthy();
  });

  it('adds a missing value with the version it read, and reloads when the spec changed', async () => {
    const api = fakeApi();
    render(<FurniturePanel projectId={ID} api={api} />);
    await flush();
    fireEvent.changeText(screen.getByTestId('ws-furn-input-back_angle'), '100');
    fireEvent.press(screen.getByTestId('ws-furn-add-back_angle'));
    await flush();
    expect(api.update).toHaveBeenCalledWith(ID, SPEC_ID, {
      version: 1,
      values: [{ parameter: 'back_angle', value: 100 }],
    });
    expect(screen.queryByTestId('ws-furn-missing-back_angle')).toBeNull();

    (api.update as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 409,
      code: 'INVALID_STATE',
      details: {},
    });
    fireEvent.changeText(screen.getByTestId('ws-furn-input-joint_types'), 'dowel');
    fireEvent.press(screen.getByTestId('ws-furn-add-joint_types'));
    await flush();
    expect(screen.getByTestId('ws-furn-changed')).toBeTruthy();
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('starts a concept picture with no sizes and opens it; removes a spec', async () => {
    const api = fakeApi();
    const onConcept = jest.fn();
    render(<FurniturePanel projectId={ID} api={api} onConcept={onConcept} />);
    await flush();
    fireEvent.press(screen.getByTestId('ws-furn-picture'));
    await flush();
    expect(api.startConcept).toHaveBeenCalledWith(
      {
        brief: {
          category: 'furniture',
          subject: 'chair',
          materials: ['Oak'],
          notes: 'Oak dining chair',
        },
        count: 1,
      },
      expect.any(String),
    );
    expect(onConcept).toHaveBeenCalledWith(ID);
    fireEvent.press(screen.getByTestId('ws-furn-remove'));
    await flush();
    expect(api.remove).toHaveBeenCalledWith(ID, SPEC_ID);
    expect(screen.getByText(t('ws.furn.none'))).toBeTruthy();
  });

  it('clears a value so it goes back on the missing list', async () => {
    const api = fakeApi();
    render(<FurniturePanel projectId={ID} api={api} />);
    await flush();
    fireEvent.press(screen.getByTestId('ws-furn-clear-seat_width'));
    await flush();
    expect(api.update).toHaveBeenCalledWith(ID, SPEC_ID, {
      version: 1,
      values: [{ parameter: 'seat_width', value: null }],
    });
  });

  it('reads typed values strictly and words failures plainly', () => {
    expect(parseMissing(SPEC.missing[0]!, '100')).toBe(100);
    expect(parseMissing(SPEC.missing[0]!, '10.5')).toBeNull();
    expect(parseMissing(SPEC.missing[0]!, ' ')).toBeNull();
    expect(parseMissing(SPEC.missing[1]!, ' dowel ')).toBe('dowel');
    expect(rangeLine({ ...RULE, max: null })).toBe(
      'Tatva range at least 430 mm (FUR-CHR-01, a Tatva assumption)',
    );
    expect(rangeLine({ ...RULE, assumption: false, basis: 'standard' })).toContain(
      'a published figure',
    );
    const f = (status: number) => createFailureText({ ok: false, status, code: 'X', details: {} });
    expect(f(422)).toBe(t('ws.furn.fail_blocked'));
    expect(f(409)).toBe(t('ws.furn.fail_limit'));
    expect(f(429)).toBe(t('ws.furn.fail_busy'));
    expect(f(0)).toBe(t('ws.furn.fail'));
  });
});
