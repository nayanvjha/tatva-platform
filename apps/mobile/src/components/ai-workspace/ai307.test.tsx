import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { IdeaEntry } from './IdeaEntry';
import { IdeaRunScreen, IdeaStartScreen } from './IdeaScreens';

// AI3-07 "Start from an idea" on the phone: the entry's flag gate, the brief sent, the results.

const mockPush = jest.fn<void, unknown[]>();
const mockReplace = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => ({
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    replace: (...a: unknown[]) => mockReplace(...a),
  },
}));
let mockFlags: Record<string, { state: string; missing: string[] }> = {};
jest.mock('@/lib/features', () => ({
  useFeatures: () => mockFlags,
  featureOn: (f: Record<string, { state: string }>, id: string) =>
    (f[id]?.state ?? 'off') !== 'off',
}));
jest.mock('@/lib/connection', () => ({ useIsOffline: () => false }));
const mockStartConcept = jest.fn<Promise<unknown>, unknown[]>();
const mockImageRun = jest.fn<Promise<unknown>, unknown[]>();
jest.mock('@/lib/workspace', () => ({
  isUuid: (v: string) => /^[0-9a-f-]{36}$/i.test(v),
  workspaceApi: {
    startConcept: (...a: unknown[]) => mockStartConcept(...a),
    imageRun: (...a: unknown[]) => mockImageRun(...a),
  },
}));
const mockWithConsent = jest.fn((run: () => void) => run());
jest.mock('./WorkspaceScreens', () => ({
  leave: jest.fn(),
  useWorkspaceAi: () => ({ withConsent: mockWithConsent, sheet: { visible: false } }),
  WsScreen: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('./WorkspaceShell', () => ({
  WorkspaceTopBar: ({ title }: { title: ReactNode }) => title,
}));
jest.mock('@/components/ai/AIConsentSheet', () => ({ AIConsentSheet: () => null }));
jest.mock('@/components/ai/PrivateImage', () => {
  const { Text: T } = jest.requireActual<{ Text: typeof Text }>('react-native');
  return { PrivateImage: ({ label }: { label: string }) => <T>{label}</T> };
});

const RUN = '00000000-0000-4000-8000-000000000071';
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (n: ReactNode) => (
  <SafeAreaProvider initialMetrics={metrics}>
    <View>{n}</View>
  </SafeAreaProvider>
);
const run = (over: Record<string, unknown> = {}) => ({
  run_id: RUN,
  capability: 'image_generate',
  status: 'done',
  error_code: null,
  outputs: [
    {
      output_id: '00000000-0000-4000-8000-0000000000a1',
      file_id: '00000000-0000-4000-8000-0000000000f1',
      variant_index: 0,
    },
  ],
  labels: ['made_with_ai'],
  notes: [],
  home_project_id: null,
  created_at: '2026-12-01T10:00:00.000Z',
  concept_category: 'exterior',
  design_status: 'visual_concept',
  ...over,
});

beforeEach(() => {
  mockPush.mockReset();
  mockReplace.mockReset();
  mockStartConcept.mockReset();
  mockImageRun.mockReset();
  mockWithConsent.mockClear();
});

describe('AI3-07 the entry', () => {
  it('is hidden while image_generate is off and offers the four categories when it is on', () => {
    mockFlags = {};
    const { toJSON, rerender } = render(wrap(<IdeaEntry />));
    expect(screen.queryByTestId('ws-idea-entry')).toBeNull();
    mockFlags = { image_generate: { state: 'on', missing: [] } };
    rerender(wrap(<IdeaEntry />));
    expect(toJSON()).toBeTruthy();
    expect(screen.getByText('Start from an idea')).toBeTruthy();
    for (const c of ['furniture', 'ceiling', 'wall', 'exterior'])
      expect(screen.getByTestId(`ws-idea-${c}`)).toBeTruthy();
    fireEvent.press(screen.getByTestId('ws-idea-wall'));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/ai/workspace/idea',
      params: { category: 'wall' },
    });
  });
});

describe('AI3-07 the brief', () => {
  it('sends the structured brief through consent and opens the results', async () => {
    mockStartConcept.mockResolvedValue({ ok: true, data: run({ status: 'queued' }) });
    render(wrap(<IdeaStartScreen initial="exterior" />));
    fireEvent.changeText(
      screen.getByLabelText('Materials (optional, separated by commas)'),
      'brick, teak',
    );
    await act(async () => {
      fireEvent.press(screen.getByTestId('ws-idea-start-button'));
      await Promise.resolve();
    });
    expect(mockWithConsent).toHaveBeenCalledTimes(1);
    expect(mockStartConcept).toHaveBeenCalledWith(
      {
        brief: { category: 'exterior', subject: 'independent_house', materials: ['brick', 'teak'] },
        count: 2,
        aspect: '4:3',
      },
      expect.any(String),
    );
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/ai/workspace/idea/[runId]',
      params: { runId: RUN },
    });
  });

  it('a refusal shows plain words, never the code', async () => {
    mockStartConcept.mockResolvedValue({
      ok: false,
      status: 404,
      code: 'FEATURE_OFF',
      details: {},
    });
    render(wrap(<IdeaStartScreen initial="furniture" />));
    await act(async () => {
      fireEvent.press(screen.getByTestId('ws-idea-start-button'));
      await Promise.resolve();
    });
    expect(screen.getByTestId('ws-idea-error')).toBeTruthy();
    expect(screen.queryByText('FEATURE_OFF')).toBeNull();
    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe('AI3-07 the results', () => {
  it('shows each picture as a Visual idea made with Tatva AI', async () => {
    mockImageRun.mockResolvedValue({ ok: true, data: run() });
    render(wrap(<IdeaRunScreen runId={RUN} />));
    await act(async () => {});
    expect(screen.getByText('Your pictures are ready.')).toBeTruthy();
    expect(screen.getByText('Made with Tatva AI')).toBeTruthy();
    expect(screen.getByText('Tatva AI concept 1: Exterior')).toBeTruthy();
    expect(screen.getByTestId('ws-design-status')).toBeTruthy();
  });

  it("a run that is not the caller's reads as not found", async () => {
    mockImageRun.mockResolvedValue({ ok: false, status: 404, code: 'NOT_FOUND', details: {} });
    render(wrap(<IdeaRunScreen runId={RUN} />));
    await act(async () => {});
    expect(screen.getByTestId('ws-idea-missing')).toBeTruthy();
    expect(screen.getByText('We could not find these pictures.')).toBeTruthy();
  });
});

// Keep `Text` referenced for the JSX factory in the PrivateImage mock.
void Text;
