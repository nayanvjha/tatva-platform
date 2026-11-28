import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ECOSYSTEM_HELP, type AppFeature, type FeatureFlagId } from '@tatva/contracts';
import type * as ReactModule from 'react';
import HelpScreen from '@/app/account/help';
import { FeatureGate, NOT_AVAILABLE } from '@/components/NotAvailable';
import { NOT_SET_UP, NotSetUp } from '@/components/NotSetUp';
import { StartChooser } from '@/components/home/StartChooser';
import { aiStateCopy, AI_STATE_NAMES, CONSENT } from '@/components/ai/copy';
import type * as ApiModule from '@/lib/api';
import { featureOn, featureState, refreshFeatures, resetFeatures, type Features } from './features';
import { startChoices } from './start-choices';
import { Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

// EC-003: the app reads every switch from GET /app/features; start choices, gates and the
// "not set up" and "not available" states follow it. Tests live outside src/app.

type RequestOpts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});
const mockPush = jest.fn<void, unknown[]>();
const mockReplace = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: (...a: unknown[]) => mockReplace(...a),
      back: jest.fn(),
      canGoBack: () => true,
    },
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});

const on: AppFeature = { state: 'on', missing: [] };
const notSetUp: AppFeature = { state: 'not_set_up', missing: ['ai_key'] };
const off: AppFeature = { state: 'off', missing: [] };
const only = (ids: FeatureFlagId[], value: AppFeature = on): Features =>
  Object.fromEntries(ids.map((id) => [id, value]));

beforeEach(() => {
  resetFeatures();
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
});

describe('start choices honour the flags (spec 3.1, 12.1)', () => {
  it('with nothing on, only "Find a professional" is offered', () => {
    expect(startChoices({}).map((c) => c.id)).toEqual(['professional']);
  });

  it('each choice appears with its own feature, absent (not greyed) without it', () => {
    expect(startChoices(only(['room_upload'])).map((c) => c.id)).toEqual([
      'redesign',
      'professional',
    ]);
    expect(startChoices(only(['design_canvas'])).map((c) => c.id)).toEqual([
      'room',
      'professional',
    ]);
    expect(startChoices(only(['collections'])).map((c) => c.id)).toEqual(['ideas', 'professional']);
    expect(startChoices(only(['room_upload'], off)).map((c) => c.id)).toEqual(['professional']);
  });

  it('a feature that is on but not set up still shows its choice; its flow explains', () => {
    expect(startChoices(only(['room_upload'], notSetUp)).map((c) => c.id)).toContain('redesign');
  });

  it('choices with no phone flow yet have no entry point (spec 7.7)', () => {
    const all = only(['plan_generation', 'catalogue', 'product_search', 'room_upload']);
    const ids = startChoices(all).map((c) => c.id);
    expect(ids).not.toContain('plan');
    expect(ids).not.toContain('products');
  });

  it('the chooser sheet lists the same choices and opens the picked one', async () => {
    mockRequest.mockResolvedValue({ flags: only(['design_canvas', 'collections']) });
    await act(async () => {
      await refreshFeatures();
    });
    const onClose = jest.fn();
    render(
      <SafeAreaProvider initialMetrics={metrics}>
        <StartChooser visible onClose={onClose} />
      </SafeAreaProvider>,
    );
    expect(screen.queryByTestId('start-redesign')).toBeNull();
    fireEvent.press(screen.getByTestId('start-room'));
    expect(onClose).toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith('/design/new');
  });
});

describe('GET /app/features is the one route', () => {
  it('reads every switch from it, and states default to off', async () => {
    mockRequest.mockResolvedValueOnce({ flags: { collections: on, photo_analysis: notSetUp } });
    const f = await refreshFeatures();
    expect(mockRequest).toHaveBeenCalledWith('/app/features', expect.anything());
    expect(featureState(f, 'collections')).toBe('on');
    expect(featureState(f, 'photo_analysis')).toBe('not_set_up');
    expect(featureOn(f, 'photo_analysis')).toBe(true);
    expect(featureState(f, 'catalogue')).toBe('off');
  });
});

describe('Not available (EC-X-04) and Not set up (spec 7.5)', () => {
  it('a gate shows nothing before the answer, then Not available with Go home when off', async () => {
    let answer: (v: unknown) => void = () => undefined;
    mockRequest.mockReturnValueOnce(new Promise((r) => (answer = r)));
    render(
      <FeatureGate ids={['design_canvas']}>
        <Text>inside</Text>
      </FeatureGate>,
    );
    expect(screen.queryByText('inside')).toBeNull();
    expect(screen.queryByText(NOT_AVAILABLE.title)).toBeNull();
    await act(async () => {
      answer({ flags: {} });
      await Promise.resolve();
    });
    expect(screen.getByText(NOT_AVAILABLE.title)).toBeTruthy();
    fireEvent.press(screen.getByText(NOT_AVAILABLE.action));
    expect(mockReplace).toHaveBeenCalledWith('/');
  });

  it('a gate lets the group through when its feature is on', async () => {
    mockRequest.mockResolvedValueOnce({ flags: only(['design_canvas']) });
    render(
      <FeatureGate ids={['design_canvas']}>
        <Text>inside</Text>
      </FeatureGate>,
    );
    expect(await screen.findByText('inside')).toBeTruthy();
  });

  it('Not set up says what is missing, with no button and no example result', () => {
    render(<NotSetUp need="ai_key" />);
    expect(screen.getByText(NOT_SET_UP.title)).toBeTruthy();
    expect(screen.getByText(NOT_SET_UP.body.ai_key)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('Tatva AI states include not_set_up with the spec words and no action', () => {
    expect(AI_STATE_NAMES).toContain('not_set_up');
    const c = aiStateCopy('not_set_up');
    expect(c.title).toBe('Not set up yet');
    expect(c.body).toBe(NOT_SET_UP.body.ai_key);
    expect(c.actions).toEqual(['continue_without_ai']);
  });

  it('no counsel placeholder is shown to members', () => {
    expect(JSON.stringify(CONSENT)).not.toContain('[COUNSEL');
  });
});

describe('Help (EC-X-05)', () => {
  it('shows how Tatva AI works and every label', () => {
    render(
      <SafeAreaProvider initialMetrics={metrics}>
        <HelpScreen />
      </SafeAreaProvider>,
    );
    expect(screen.getByText(ECOSYSTEM_HELP.ai.title)).toBeTruthy();
    for (const s of ECOSYSTEM_HELP.labels.sections)
      for (const t of s.terms) expect(screen.getByText(t.term)).toBeTruthy();
  });
});
