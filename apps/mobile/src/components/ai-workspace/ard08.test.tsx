import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  colourName,
  type ReferenceAnalysis,
  type WorkspaceProject,
  type WorkspaceReference,
} from '@tatva/contracts';
import * as SecureStore from 'expo-secure-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type * as AiModule from '@/lib/ai';
import { ApiError } from '@/lib/api';
import type * as RoomPhotoModule from '@/lib/room-photo';
import type * as UploadModule from '@/lib/upload';
import { wsId, wsProject, wsRun } from '@/lib/testing/workspace-fixtures';
import type { WsResult } from '@/lib/workspace';
import { GenerateBar } from './GenerateBar';
import {
  REFS_NOTE_KEY,
  ReferenceSection,
  ReferenceSlots,
  type ReferenceSlotsProps,
} from './ReferenceSlots';
import { SettingsPanel } from './SettingsPanel';
import {
  pollBusy,
  pollSignature,
  referenceErrorLine,
  referenceWords,
  withoutPreferences,
  wordsOnlyLine,
  type GenState,
} from './workspace-model';

// ARD 08 (prompt 08 E.19 to E.21 and G): the phone's "Inspiration (optional)" section, its slot
// states, the role sheet, remove, retry, the limit, not set up, offline, the one-time note and the
// words-only line under Generate. Every id, colour and word below is a TEST FIXTURE, not AI output.

jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));

type UploadOpts = {
  signal?: AbortSignal;
  onCreated?: (id: string) => void;
  onProgress?: (p: number) => void;
};
const mockUploadFile = jest.fn<Promise<unknown>, [unknown, string, UploadOpts]>();
const mockSettle = jest.fn<Promise<unknown>, unknown[]>();
jest.mock('@/lib/upload', () => {
  const actual = jest.requireActual<typeof UploadModule>('@/lib/upload');
  return {
    ...actual,
    uploadFile: (p: unknown, purpose: string, o: UploadOpts) => mockUploadFile(p, purpose, o),
    pollUntilSettled: (...a: unknown[]) => mockSettle(...a),
  };
});
const mockPick = jest.fn<Promise<unknown>, [string]>();
jest.mock('@/lib/room-photo', () => {
  const actual = jest.requireActual<typeof RoomPhotoModule>('@/lib/room-photo');
  return { ...actual, pickRoomPhoto: (s: string) => mockPick(s) };
});
const mockRemoveFile = jest.fn<Promise<unknown>, [string]>();
jest.mock('@/lib/ai', () => {
  const actual = jest.requireActual<typeof AiModule>('@/lib/ai');
  return {
    ...actual,
    aiApi: { ...actual.aiApi, removeFile: (id: string) => mockRemoveFile(id) },
  };
});

const metrics = {
  frame: { x: 0, y: 0, width: 375, height: 812 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);
const flush = async (n = 12) => {
  await act(async () => {
    for (let i = 0; i < n; i += 1) await Promise.resolve();
  });
};
const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
    await Promise.resolve();
  });
  await flush();
};
const isDisabled = (el: { props: unknown }) =>
  (el.props as { accessibilityState: { disabled?: boolean } }).accessibilityState.disabled;
const checked = (el: { props: unknown }) =>
  (el.props as { accessibilityState: { checked?: boolean } }).accessibilityState.checked;

const PALETTE = ['#f2ede4', '#b08d57', '#3f5e4a', '#2b2b2b'];
const analysis = (over: Partial<ReferenceAnalysis> = {}): ReferenceAnalysis => ({
  palette: PALETTE,
  materials: ['light-oak', 'cane', 'linen'],
  furniture: ['sofa'],
  lighting: ['warm'],
  style_words: ['japandi', 'calm'],
  style_match: null,
  composition: { view: 'wide', height: 'eye_level' },
  mood: ['calm'],
  contains_people: false,
  contains_text: false,
  contains_logo_or_brand: false,
  refusal: null,
  notes: [],
  flags: { injection_suspected: false },
  ...over,
});
const ref = (n: number, over: Partial<WorkspaceReference> = {}): WorkspaceReference => ({
  id: wsId(200 + n),
  file_id: wsId(220 + n),
  role: 'style',
  status: 'ready',
  analysis: analysis(),
  created_at: `2026-11-24T10:0${n}:00.000Z`,
  ...over,
});
const OK: WsResult<unknown> = { ok: true, data: undefined };
const FAIL = (code: string, details: Record<string, unknown> = {}, status = 422) =>
  ({ ok: false, status, code, details }) as const;

const slots = (over: Partial<ReferenceSlotsProps> = {}) => {
  const props: ReferenceSlotsProps = {
    references: [],
    state: 'on',
    max: 3,
    offline: false,
    uploads: [],
    uploadError: null,
    onAdd: jest.fn(),
    onCancelUpload: jest.fn(),
    onRole: jest.fn(() => Promise.resolve(OK)),
    onRetry: jest.fn(() => Promise.resolve(OK)),
    onRemove: jest.fn(() => Promise.resolve(OK)),
    ...over,
  };
  wrap(<ReferenceSlots {...props} />);
  return props;
};

beforeEach(async () => {
  await SecureStore.deleteItemAsync(REFS_NOTE_KEY);
  mockUploadFile.mockReset();
  mockSettle.mockReset();
  mockPick.mockReset();
  mockRemoveFile.mockReset();
  mockRemoveFile.mockResolvedValue(undefined);
});

describe('Inspiration section (E.19)', () => {
  it('empty: the title, the help line and one "Add an inspiration photo" slot', async () => {
    const p = slots();
    await flush();
    expect(screen.getByText('Inspiration (optional)')).toBeTruthy();
    expect(
      screen.getByText('Add up to 3 pictures you like and say what to take from each.'),
    ).toBeTruthy();
    const add = screen.getByRole('button', { name: 'Add an inspiration photo' });
    expect(isDisabled(add)).toBe(false);
    await press(add);
    expect(p.onAdd).toHaveBeenCalledTimes(1);
  });

  it('the one-time note shows before the first add and never again (kept on the phone)', async () => {
    const note =
      'Use photos you took or are allowed to use. Tatva uses their colours, materials and furniture ideas, never copies the room. Photos with people are not accepted.';
    const first = slots();
    expect(await screen.findByText(note)).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Add an inspiration photo' }));
    expect(first.onAdd).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(note)).toBeNull();
    expect(await SecureStore.getItemAsync(REFS_NOTE_KEY)).toBe('1');
    screen.unmount();
    slots();
    await flush();
    expect(screen.queryByTestId('ws-refs-note')).toBeNull();
  });

  it('uploading: the real percentage as a progress bar, and Cancel', async () => {
    const p = slots({ uploads: [{ key: 'u1', uri: 'file:///pick.jpg', percent: 42 }] });
    await flush();
    const bar = screen.getByRole('progressbar');
    expect(bar.props.accessibilityLabel).toBe('Uploading 42%');
    expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 42 });
    expect(screen.getByText('Uploading 42%')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Cancel' }));
    expect(p.onCancelUpload).toHaveBeenCalledWith('u1');
  });

  it.each(['pending', 'analysing'] as const)(
    '%s: "Reading this picture" with role and Remove',
    async (status) => {
      const r = ref(1, { status, analysis: null });
      slots({ references: [r] });
      await flush();
      expect(screen.getByText('Reading this picture')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Take from it: Style' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Remove reference 1' })).toBeTruthy();
      expect(screen.queryAllByTestId('ws-ref-dot')).toHaveLength(0);
    },
  );

  it('ready: 3 to 6 palette dots named by colourName and up to 3 words', async () => {
    const r = ref(1, { role: 'colour' });
    slots({ references: [r] });
    await flush();
    const dots = screen.getAllByTestId('ws-ref-dot');
    expect(dots).toHaveLength(4);
    expect(dots.map((d) => d.props.accessibilityLabel as string)).toEqual(PALETTE.map(colourName));
    expect(screen.getByText('japandi, calm, light oak')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Take from it: Colour' })).toBeTruthy();
    expect(screen.queryByText('Reading this picture')).toBeNull();
  });

  it.each([
    ['person', 'Shows a person'],
    ['document', 'Looks like a document'],
    ['not_an_interior', 'Not a room or interior'],
  ] as const)('refused (%s): dimmed picture, the plain reason, only Remove', async (why, text) => {
    const r = ref(1, { status: 'refused', analysis: analysis({ refusal: why }) });
    const p = slots({ references: [r] });
    await flush();
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Take from it/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryAllByTestId('ws-ref-dot')).toHaveLength(0);
    await press(screen.getByRole('button', { name: 'Remove reference 1' }));
    expect(p.onRemove).toHaveBeenCalledWith(r.id);
  });

  it('failed: "We could not read this picture." with Try again (retry) and Remove', async () => {
    const r = ref(1, { status: 'failed', analysis: null });
    const p = slots({ references: [r] });
    await flush();
    expect(screen.getByText('We could not read this picture. It will not be used.')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Try again' }));
    expect(p.onRetry).toHaveBeenCalledWith(r.id);
    await press(screen.getByRole('button', { name: 'Remove reference 1' }));
    expect(p.onRemove).toHaveBeenCalledWith(r.id);
  });

  it('a failed remove says why in plain words', async () => {
    slots({
      references: [ref(1)],
      onRemove: jest.fn(() => Promise.resolve(FAIL('NETWORK', {}, 0))),
    });
    await flush();
    await press(screen.getByRole('button', { name: 'Remove reference 1' }));
    expect(screen.getByTestId('ws-refs-error').props.children).toBe(
      'We could not reach Tatva. Check your connection and try again.',
    );
  });

  it('limit reached: no add slot, and the full line', async () => {
    slots({ references: [ref(1), ref(2), ref(3)] });
    await flush();
    expect(screen.queryByRole('button', { name: 'Add an inspiration photo' })).toBeNull();
    expect(
      screen.getByText('You have added 3 references. Remove one to add another.'),
    ).toBeTruthy();
    expect(screen.queryByTestId('ws-refs-note')).toBeNull();
  });

  it('an upload in flight counts toward the limit', async () => {
    slots({
      references: [ref(1), ref(2)],
      uploads: [{ key: 'u1', uri: 'file:///pick.jpg', percent: 10 }],
    });
    await flush();
    expect(screen.queryByRole('button', { name: 'Add an inspiration photo' })).toBeNull();
  });

  it('not set up: add disabled with "Reading inspiration photos is not set up yet"', async () => {
    const p = slots({ state: 'not_set_up' });
    await flush();
    const add = screen.getByRole('button', { name: 'Add an inspiration photo' });
    expect(isDisabled(add)).toBe(true);
    expect(screen.getByText('Reading inspiration photos is not set up yet')).toBeTruthy();
    fireEvent.press(add);
    expect(p.onAdd).not.toHaveBeenCalled();
  });

  it('offline: add disabled with a note, and slot actions wait', async () => {
    const p = slots({ offline: true, references: [ref(1)] });
    await flush();
    const add = screen.getByRole('button', { name: 'Add an inspiration photo' });
    expect(isDisabled(add)).toBe(true);
    expect(
      screen.getByText('You are offline. You can add inspiration photos when you are back online.'),
    ).toBeTruthy();
    expect(isDisabled(screen.getByRole('button', { name: 'Remove reference 1' }))).toBe(true);
    fireEvent.press(add);
    expect(p.onAdd).not.toHaveBeenCalled();
  });
});

describe('role sheet', () => {
  it('the six roles with their meanings; picking one patches the role and closes', async () => {
    const r = ref(1);
    const p = slots({ references: [r] });
    await flush();
    await press(screen.getByRole('button', { name: 'Take from it: Style' }));
    expect(screen.getByTestId('ws-refs-role-sheet')).toBeTruthy();
    const radios = screen.getAllByRole('radio');
    expect(radios.map((x) => x.props.accessibilityLabel as string)).toEqual([
      'Style',
      'Colour',
      'Material',
      'Furniture',
      'Lighting',
      'Layout',
    ]);
    expect(radios.map((x) => x.props.accessibilityHint as string)).toEqual([
      'its overall style',
      'its colours',
      'its materials and textures',
      'its furniture types and shapes',
      'its lighting and mood',
      'its composition, only for Conceptual ideas',
    ]);
    expect(checked(radios[0]!)).toBe(true);
    await press(screen.getByRole('radio', { name: 'Lighting' }));
    expect(p.onRole).toHaveBeenCalledWith(r.id, 'lighting');
    expect(screen.queryByTestId('ws-refs-role-sheet')).toBeNull();
  });

  it('the same role closes without a request; a failed change keeps the sheet open', async () => {
    const r = ref(1);
    const p = slots({
      references: [r],
      onRole: jest.fn(() => Promise.resolve(FAIL('NETWORK', {}, 0))),
    });
    await flush();
    await press(screen.getByRole('button', { name: 'Take from it: Style' }));
    await press(screen.getByRole('radio', { name: 'Style' }));
    expect(p.onRole).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ws-refs-role-sheet')).toBeNull();
    await press(screen.getByRole('button', { name: 'Take from it: Style' }));
    await press(screen.getByRole('radio', { name: 'Material' }));
    expect(p.onRole).toHaveBeenCalledWith(r.id, 'material');
    expect(screen.getByTestId('ws-refs-role-sheet')).toBeTruthy();
  });
});

describe('uploads (ReferenceSection)', () => {
  const picked = (w = 1600, h = 1200) => ({
    uri: 'file:///pick.jpg',
    width: w,
    height: h,
    mimeType: 'image/jpeg',
    fileSize: 900_000,
  });
  const FILE = wsId(300);
  const section = (
    over: Partial<{
      project: Pick<WorkspaceProject, 'references' | 'references_state' | 'limits'>;
      offline: boolean;
      add: () => Promise<WsResult<WorkspaceProject>>;
    }> = {},
  ) => {
    const add = jest.fn(
      over.add ?? (() => Promise.resolve({ ok: true as const, data: wsProject() })),
    );
    const patch = jest.fn(() => Promise.resolve({ ok: true as const, data: wsProject() }));
    const remove = jest.fn(() => Promise.resolve({ ok: true as const, data: undefined }));
    const withConsent = jest.fn((run: () => void) => run());
    wrap(
      <ReferenceSection
        project={over.project ?? wsProject({ references_state: 'on' })}
        offline={over.offline ?? false}
        withConsent={withConsent}
        addReference={add}
        patchReference={patch}
        removeReference={remove}
      />,
    );
    return { add, patch, remove, withConsent };
  };

  it('off: nothing is rendered', async () => {
    section({ project: wsProject({ references_state: 'off' }) });
    await flush();
    expect(screen.queryByTestId('ws-refs')).toBeNull();
  });

  it('pick, upload as ai_reference with progress, wait until ready, attach with role Style', async () => {
    mockPick.mockResolvedValue(picked());
    let progress: ((p: number) => void) | undefined;
    let finish: (v: unknown) => void = () => undefined;
    mockUploadFile.mockImplementation((_p, _purpose, o) => {
      o.onCreated?.(FILE);
      progress = o.onProgress;
      return new Promise((r) => {
        finish = r;
      });
    });
    mockSettle.mockResolvedValue('ready');
    const h = section();
    await flush();
    await press(screen.getByRole('button', { name: 'Add an inspiration photo' }));
    expect(h.withConsent).toHaveBeenCalledTimes(1);
    expect(mockPick).toHaveBeenCalledWith('library');
    expect(mockUploadFile.mock.calls[0]![1]).toBe('ai_reference');
    await act(async () => {
      progress?.(0.37);
      await Promise.resolve();
    });
    expect(screen.getByText('Uploading 37%')).toBeTruthy();
    await act(async () => {
      finish({ fileId: FILE, status: { ready: false } });
      await Promise.resolve();
    });
    await flush();
    expect(mockSettle.mock.calls[0]![0]).toBe(FILE);
    expect(h.add).toHaveBeenCalledWith({ file_id: FILE, role: 'style' });
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(mockRemoveFile).not.toHaveBeenCalled();
  });

  it('Cancel stops the upload and deletes the file record', async () => {
    mockPick.mockResolvedValue(picked());
    let signal: AbortSignal | undefined;
    mockUploadFile.mockImplementation((_p, _purpose, o) => {
      o.onCreated?.(FILE);
      signal = o.signal;
      return new Promise(() => undefined);
    });
    const h = section();
    await flush();
    await press(screen.getByRole('button', { name: 'Add an inspiration photo' }));
    await press(screen.getByRole('button', { name: 'Cancel' }));
    expect(signal?.aborted).toBe(true);
    expect(mockRemoveFile).toHaveBeenCalledWith(FILE);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(h.add).not.toHaveBeenCalled();
  });

  it('a picture under 640 px on the short edge is refused on the phone', async () => {
    mockPick.mockResolvedValue(picked(1200, 600));
    section();
    await flush();
    await press(screen.getByRole('button', { name: 'Add an inspiration photo' }));
    expect(mockUploadFile).not.toHaveBeenCalled();
    expect(screen.getByTestId('ws-refs-error').props.children).toBe(
      'This picture is too small. Use one at least 640 pixels on its shorter side.',
    );
  });

  it.each([
    ['duplicate', 'You have already added this picture.'],
    ['too_small', 'This picture is too small. Use one at least 640 pixels on its shorter side.'],
    ['reference_limit', 'You have added 3 references. Remove one to add another.'],
  ])('422 rule %s: the plain line, and the unattached picture is deleted', async (rule, text) => {
    mockPick.mockResolvedValue(picked());
    mockUploadFile.mockImplementation((_p, _purpose, o) => {
      o.onCreated?.(FILE);
      return Promise.resolve({ fileId: FILE, status: {} });
    });
    mockSettle.mockResolvedValue('ready');
    section({
      add: () => Promise.resolve(FAIL('VALIDATION_FAILED', { issues: [{ rule }] })),
    });
    await flush();
    await press(screen.getByRole('button', { name: 'Add an inspiration photo' }));
    await flush();
    expect(screen.getByTestId('ws-refs-error').props.children).toBe(text);
    expect(mockRemoveFile).toHaveBeenCalledWith(FILE);
  });

  it('the upload purpose not allowed (flag off) reads as not set up', async () => {
    mockPick.mockResolvedValue(picked());
    mockUploadFile.mockRejectedValue(new ApiError('FILE_PURPOSE_NOT_ALLOWED', 403, 'req-1', {}));
    const h = section();
    await flush();
    await press(screen.getByRole('button', { name: 'Add an inspiration photo' }));
    await flush();
    expect(screen.getByTestId('ws-refs-error').props.children).toBe(
      'Reading inspiration photos is not set up yet',
    );
    expect(h.add).not.toHaveBeenCalled();
  });

  it('role change and retry go through the project hook', async () => {
    const r1 = ref(1, { status: 'failed', analysis: null });
    const r2 = ref(2);
    const h = section({ project: wsProject({ references_state: 'on', references: [r1, r2] }) });
    await flush();
    await press(screen.getByRole('button', { name: 'Try again' }));
    expect(h.patch).toHaveBeenCalledWith(r1.id, { retry: true });
    await press(screen.getByRole('button', { name: 'Take from it: Style' }));
    await press(screen.getByRole('radio', { name: 'Furniture' }));
    expect(h.patch).toHaveBeenCalledWith(r2.id, { role: 'furniture' });
    await press(screen.getByRole('button', { name: 'Remove reference 2' }));
    expect(h.remove).toHaveBeenCalledWith(r2.id);
  });
});

describe('settings panel placement', () => {
  const base = {
    draft: {},
    onChange: jest.fn(),
    roomTypes: [],
    styleLoad: { state: 'ready' as const, items: [], auto: null },
    cap: 1,
    promptMax: 1000,
    seedShown: false,
    disabled: false,
    photo: null,
  };
  it('renders the slot node after Fine-tune, and nothing when the host passes none', async () => {
    wrap(<SettingsPanel {...base} startOpen />);
    await flush();
    expect(screen.queryByTestId('ws-refs')).toBeNull();
    screen.unmount();
    wrap(
      <SettingsPanel
        startOpen
        {...base}
        references={
          <ReferenceSlots
            {...{
              references: [],
              state: 'on',
              max: 3,
              offline: false,
              uploads: [],
              uploadError: null,
              onAdd: jest.fn(),
              onCancelUpload: jest.fn(),
              onRole: jest.fn(),
              onRetry: jest.fn(),
              onRemove: jest.fn(),
            }}
          />
        }
      />,
    );
    await flush();
    expect(screen.getByTestId('ws-refs')).toBeTruthy();
  });
});

describe('generate bar words-only line (E.21)', () => {
  const state: GenState = { label: 'Generate', line: null, disabled: false, action: 'generate' };
  it.each([
    [0, null],
    [1, '1 reference was used as words only'],
    [2, '2 references were used as words only'],
  ])('%i used as words', async (n, text) => {
    wrap(<GenerateBar state={state} onPress={jest.fn()} wordsOnly={n} />);
    await flush();
    if (text) expect(screen.getByTestId('ws-generate-words-only').props.children).toBe(text);
    else expect(screen.queryByTestId('ws-generate-words-only')).toBeNull();
  });
});

describe('reference rules', () => {
  it('the poller stays busy while a reference is read, and a status change resets it', () => {
    const idle = wsProject({ references: [ref(1)] });
    expect(pollBusy(idle)).toBe(false);
    const reading = wsProject({ references: [ref(1, { status: 'analysing', analysis: null })] });
    expect(pollBusy(reading)).toBe(true);
    expect(pollBusy(wsProject({ references: [ref(1, { status: 'pending' })] }))).toBe(true);
    expect(pollSignature(reading)).not.toBe(pollSignature(idle));
    expect(pollBusy(wsProject({ runs: [wsRun()] }))).toBe(true);
  });

  it('settings.references is never written back from the phone', () => {
    expect(
      withoutPreferences({
        room_type: 'living',
        references: [{ reference_id: wsId(1), role: 'style' }],
      }),
    ).toEqual({ room_type: 'living' });
  });

  it('words, lines and errors', () => {
    expect(referenceWords(null)).toEqual([]);
    expect(referenceWords(analysis({ style_words: [], materials: ['brass'] }))).toEqual(['brass']);
    expect(wordsOnlyLine(null)).toBeNull();
    expect(wordsOnlyLine(3)).toBe('3 references were used as words only');
    expect(referenceErrorLine({ code: 'AI_DISABLED', details: { reason: 'not_set_up' } }, 3)).toBe(
      'Reading inspiration photos is not set up yet',
    );
    expect(referenceErrorLine({ code: 'AI_LIMIT_REACHED', details: {} }, 3)).toBe(
      'No uses left for now.',
    );
    expect(referenceErrorLine({ code: 'AI_CONSENT_REQUIRED', details: {} }, 3)).toBe(
      'Allow Tatva AI to use your photo to make a design.',
    );
    expect(referenceErrorLine({ code: 'NOT_FOUND', details: {} }, 3)).toBe(
      'We could not find this design.',
    );
  });
});
