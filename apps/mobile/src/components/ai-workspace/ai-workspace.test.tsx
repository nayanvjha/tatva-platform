import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  workspaceRoomTypeList,
  type WorkspaceReading,
  type WorkspaceSettings,
} from '@tatva/contracts';
import { useState } from 'react';
import { Image, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PrivateImage } from '@/components/ai/PrivateImage';
import { reportImageDrawn, reportImageFailure } from '@/lib/private-image-report';
import { fetchPrivateLink } from '@/lib/private-link-fetch';
import {
  WS_AUTO_STYLE,
  WS_PROJECT,
  wsConcept,
  wsProject,
  wsRun,
  wsStyle,
  wsVersion,
} from '@/lib/testing/workspace-fixtures';
import { ConceptStrip } from './ConceptStrip';
import { DesignCanvas } from './DesignCanvas';
import { GenerateBar } from './GenerateBar';
import { SettingsPanel } from './SettingsPanel';
import { StageIndicator } from './StageIndicator';
import { VersionList } from './VersionList';
import {
  ASK_IDEAS,
  assumptionLine,
  generateRequest,
  generateState,
  readingRoomWords,
  type GenInput,
} from './workspace-model';
import { t } from './workspace-copy';

// ARD 04B: the phone workspace components. Every control changes the request body (acceptance 4):
// each test below changes one control and checks the `GenerateConceptsRequest` built from the
// draft. Every id is a TEST FIXTURE, not AI output.

jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

let latest: WorkspaceSettings = {};
const isDisabled = (el: { props: unknown }) =>
  (el.props as { accessibilityState: { disabled?: boolean } }).accessibilityState.disabled;
function Panel({
  initial = {},
  cap = 4,
  seedShown = false,
  disabled = false,
  reading,
  more,
}: {
  initial?: WorkspaceSettings;
  cap?: number;
  seedShown?: boolean;
  disabled?: boolean;
  reading?: WorkspaceReading | null;
  more?: React.ReactNode;
}) {
  const [draft, setDraft] = useState<WorkspaceSettings>(initial);
  return (
    <SettingsPanel
      draft={draft}
      onChange={(next) => {
        latest = next;
        setDraft(next);
      }}
      roomTypes={workspaceRoomTypeList().items}
      styleLoad={{
        state: 'ready',
        items: [wsStyle(1, { id: '00000000-0000-4000-8000-0000000000aa' })],
        auto: WS_AUTO_STYLE,
      }}
      cap={cap}
      promptMax={1000}
      seedShown={seedShown}
      disabled={disabled}
      photo={null}
      reading={reading}
      more={more}
    />
  );
}
/** A finished reading that saw `room` (only the fields the assumption line reads). */
const readingSaw = (room: string, edited?: string | null) =>
  ({
    status: 'done',
    v3: { room_type_guess: room },
    edits: edited === undefined ? {} : { room_type: edited },
  }) as unknown as WorkspaceReading;
const body = (cap = 4, seedSupported = false) =>
  generateRequest(latest, { cap, seedSupported, regenerate: false });
const radio = (name: string) => fireEvent.press(screen.getByRole('radio', { name }));
// RR-3: room type and style sit behind the assumption line's "Change", the rest behind "More options".
const openChange = () => fireEvent.press(screen.getByTestId('ws-assume'));
const openMore = () => fireEvent.press(screen.getByTestId('ws-more-toggle'));
const openFine = () => {
  openMore();
  fireEvent.press(screen.getByTestId('ws-fine-toggle'));
};

beforeEach(() => {
  latest = {};
});
// `initial` seeds `latest` so a test that only reads it sees the starting draft.

describe('settings panel: every control changes the request body (02-SCREEN-SPECS 3)', () => {
  it('room type', () => {
    wrap(<Panel />);
    openChange();
    radio('Pooja room or corner');
    expect(body().settings.room_type).toBe('pooja');
  });

  it('style', () => {
    wrap(<Panel />);
    openChange();
    radio('Japandi');
    expect(body().settings.style_id).toBe('00000000-0000-4000-8000-0000000000aa');
  });

  it('describe (and markup is not saved)', () => {
    wrap(<Panel />);
    fireEvent.changeText(screen.getByTestId('ws-prompt'), 'Warm wood and brass');
    expect(body().settings.prompt).toBe('Warm wood and brass');
    fireEvent.changeText(screen.getByTestId('ws-prompt'), 'a <b> tag');
    expect(body().settings.prompt).toBe('Warm wood and brass');
  });

  it('what stays (Strict resets a manual camera)', () => {
    wrap(
      <Panel
        initial={{
          preservation: 'flexible',
          camera: { mode: 'manual', direction: 'left', height: 'eye', lens: 'wide' },
        }}
      />,
    );
    openMore();
    radio('Strict');
    expect(body().settings.preservation).toBe('strict');
    expect(body().settings.camera).toEqual({ mode: 'auto' });
  });

  it.each([
    [
      'Time of day',
      'Golden hour',
      (s: WorkspaceSettings) => s.lighting?.time_of_day,
      'golden_hour',
    ],
    ['Lights', 'Warm', (s: WorkspaceSettings) => s.lighting?.fixtures, 'warm'],
    ['Furnishing', 'Minimal', (s: WorkspaceSettings) => s.furnishing, 'minimal'],
    ['Plants', 'Lush', (s: WorkspaceSettings) => s.plants, 'lush'],
    ['Decor', 'Styled', (s: WorkspaceSettings) => s.accessories, 'styled'],
    ['Floor', 'Terrazzo', (s: WorkspaceSettings) => s.materials?.floor, 'terrazzo'],
    ['Walls', 'Wallpaper', (s: WorkspaceSettings) => s.materials?.walls, 'wallpaper'],
    ['Colour mood', 'Earthy', (s: WorkspaceSettings) => s.colour_mood, 'earthy'],
  ])('fine-tune %s', (_row, option, read, value) => {
    wrap(<Panel />);
    openFine();
    radio(option);
    expect(read(body().settings)).toBe(value);
    expect(screen.getByTestId('ws-fine-toggle').props.accessibilityLabel).toContain('1 changed');
  });

  it('camera manual: direction, height and lens (drawn pickers, hidden under Strict)', () => {
    wrap(<Panel initial={{ preservation: 'flexible' }} />);
    openFine();
    radio('Manual');
    expect(screen.getByTestId('ws-camera-manual')).toBeTruthy();
    radio('Corner left');
    radio('High');
    radio('Wide');
    expect(body().settings.camera).toEqual({
      mode: 'manual',
      direction: 'corner_left',
      height: 'high',
      lens: 'wide',
    });
    radio('Strict');
    expect(screen.queryByTestId('ws-camera-manual')).toBeNull();
  });

  it('concepts: 1 to the cap, fixed at 1 while variations are off', () => {
    wrap(<Panel />);
    openFine();
    fireEvent.press(screen.getByRole('button', { name: 'More concepts' }));
    expect(body().concepts).toBe(4);
    fireEvent.press(screen.getByRole('button', { name: 'Fewer concepts' }));
    expect(body().concepts).toBe(3);
  });

  it('concepts fixed at 1 shows its reason and both buttons are off', () => {
    wrap(<Panel cap={1} />);
    openFine();
    expect(screen.getByText('One concept at a time for now.')).toBeTruthy();
    expect(isDisabled(screen.getByRole('button', { name: 'More concepts' }))).toBe(true);
    expect(body(1).concepts).toBe(1);
  });

  it('seed only when the service applies seeds', () => {
    wrap(<Panel seedShown />);
    openFine();
    fireEvent.changeText(screen.getByTestId('ws-seed'), '12345');
    expect(body(4, true).settings.seed).toBe(12345);
    expect(body(4, false).settings.seed).toBeUndefined();
  });

  it('no seed row, no reference slots and no Improve when not built or not supported', () => {
    wrap(<Panel />);
    openFine();
    expect(screen.queryByTestId('ws-seed')).toBeNull();
    expect(screen.queryByText('References')).toBeNull();
    expect(screen.queryByText('Improve')).toBeNull();
  });

  it('reset to Auto brings every fine-tune row back', () => {
    wrap(<Panel initial={{ plants: 'lush', furnishing: 'full', room_type: 'living' }} />);
    openFine();
    fireEvent.press(screen.getByRole('button', { name: 'Reset to Auto' }));
    expect(latest).toEqual({ room_type: 'living' });
  });

  it('offline: controls read but do not change', () => {
    wrap(<Panel disabled />);
    openChange();
    radio('Pooja room or corner');
    expect(latest).toEqual({});
  });
});

describe('RR-3 describe first, everything else behind More options', () => {
  it('the first thing is the large question box; pickers and the rest are folded away', () => {
    wrap(<Panel />);
    expect(screen.getByText('What would you like to change about this room?')).toBeTruthy();
    expect(screen.getByTestId('ws-prompt').props.accessibilityLabel).toBe(
      'What would you like to change about this room?',
    );
    // Room type (14 chips), Style, What stays and Fine-tune are not on the screen.
    expect(screen.queryByTestId('ws-room')).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Japandi' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Strict' })).toBeNull();
    expect(screen.queryByTestId('ws-fine-toggle')).toBeNull();
    const more = screen.getByTestId('ws-more-toggle');
    expect(more.props.accessibilityState).toEqual({ expanded: false });
    expect(more.props.accessibilityLabel).toBe('More options');
  });

  it('shows the eight ideas; a tap fills the box and the words go in the request', () => {
    wrap(<Panel />);
    expect(ASK_IDEAS).toHaveLength(8);
    for (const key of ASK_IDEAS) expect(screen.getByText(t(key))).toBeTruthy();
    fireEvent.press(
      screen.getByRole('button', { name: 'Use this idea: Make the room look more spacious' }),
    );
    expect(screen.getByTestId('ws-prompt').props.value).toBe('Make the room look more spacious');
    expect(body().settings.prompt).toBe('Make the room look more spacious');
    fireEvent.press(screen.getByTestId('ws-idea-8'));
    expect(body().settings.prompt).toBe('Make it beautiful on a limited budget');
  });

  it('ideas do nothing while offline', () => {
    wrap(<Panel disabled />);
    fireEvent.press(screen.getByTestId('ws-idea-1'));
    expect(latest).toEqual({});
  });

  it('the assumption line: what the reading saw, style from the words, and Change opens the pickers', () => {
    wrap(<Panel reading={readingSaw('living')} />);
    expect(screen.getByTestId('ws-assume-line').props.children).toBe(
      'Living room, style chosen from your words.',
    );
    fireEvent.press(screen.getByRole('button', { name: /^Room and style: .* Change$/ }));
    expect(screen.getByTestId('ws-room')).toBeTruthy();
    radio('Pooja room or corner');
    radio('Japandi');
    expect(screen.getByTestId('ws-assume-line').props.children).toBe(
      'Pooja room or corner, Japandi style.',
    );
  });

  it('the line only describes: the reading never fills the room type in the request', () => {
    wrap(<Panel reading={readingSaw('kitchen')} />);
    fireEvent.changeText(screen.getByTestId('ws-prompt'), 'Brighter');
    expect(body().settings.room_type).toBeUndefined();
    expect(body().settings.style_id).toBeUndefined();
  });

  it('opening Change and More options changes nothing in the request; What stays stays Strict', () => {
    wrap(<Panel />);
    openChange();
    openMore();
    expect(latest).toEqual({});
    expect(screen.getByRole('radio', { name: 'Strict', checked: true })).toBeTruthy();
    // The body is the one an untouched draft always sent (no field added by the new layout).
    expect(body()).toEqual(
      generateRequest({}, { cap: 4, seedSupported: false, regenerate: false }),
    );
    expect('preservation' in body().settings).toBe(false);
  });

  it('More options holds the host extras (reading, approximate room) and keeps them mounted', () => {
    wrap(<Panel more={<Text testID="host-extra">Your room</Text>} />);
    expect(screen.queryByTestId('host-extra')).toBeNull();
    openMore();
    expect(screen.getByTestId('host-extra')).toBeTruthy();
    expect(screen.getByTestId('ws-fine-toggle')).toBeTruthy();
    openMore();
    expect(screen.queryByTestId('host-extra')).toBeNull();
    expect(screen.getByTestId('host-extra', { includeHiddenElements: true })).toBeTruthy();
  });

  it('More options says how many folded settings differ from the defaults', () => {
    wrap(<Panel initial={{ preservation: 'flexible', plants: 'lush', vastu: 'on' }} />);
    expect(screen.getByTestId('ws-more-toggle').props.accessibilityLabel).toBe(
      'More options, 3 changed',
    );
  });

  it('assumptionLine and readingRoomWords read only finished readings, the edit first', () => {
    const names = { room: () => null, style: () => null };
    expect(assumptionLine({}, { ...names, reading: null })).toBe(
      'Room type read from your photo, style chosen from your words.',
    );
    expect(readingRoomWords(readingSaw('bedroom', 'pooja'))).toBe('Pooja room');
    expect(readingRoomWords(readingSaw('other'))).toBeNull();
    expect(readingRoomWords({ ...readingSaw('living'), status: 'running' })).toBeNull();
  });
});

describe('generate bar (02-SCREEN-SPECS 3.8)', () => {
  const base: GenInput = {
    guest: false,
    hasPhoto: true,
    online: true,
    running: false,
    sending: false,
    notSetUp: false,
    paused: false,
    runElsewhere: false,
    limit: null,
    consentNeeded: false,
    lastFailed: false,
    uses: { remaining: 4, limit: 5, reset_at: '2026-11-30T00:00:00.000Z', period_days: 7 },
  };
  it.each([
    [{ hasPhoto: false }, 'Add a photo first'],
    [{ running: true }, 'A design is already being made'],
    [{ online: false }, 'You are offline'],
    [{ notSetUp: true }, 'Not set up yet'],
    [{ paused: true }, 'Paused for now'],
    [{ runElsewhere: true }, 'A design is already being made'],
  ] as const)('is disabled with its reason (%o)', (over, line) => {
    const onPress = jest.fn();
    wrap(<GenerateBar state={generateState({ ...base, ...over })} onPress={onPress} />);
    expect(screen.getByTestId('ws-generate-line').props.children).toBe(line);
    fireEvent.press(screen.getByTestId('ws-generate'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('enabled shows the uses line from the payload, and nothing when the server omits it', () => {
    const onPress = jest.fn();
    const { rerender } = wrap(<GenerateBar state={generateState(base)} onPress={onPress} />);
    expect(screen.getByTestId('ws-generate-line').props.children).toMatch(
      /^Uses 1 of 4 left until/,
    );
    fireEvent.press(screen.getByTestId('ws-generate'));
    expect(onPress).toHaveBeenCalledTimes(1);
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <GenerateBar state={generateState({ ...base, uses: {} })} onPress={onPress} />
      </SafeAreaProvider>,
    );
    expect(screen.queryByTestId('ws-generate-line')).toBeNull();
  });
});

describe('stage, concepts and versions', () => {
  it('the stage line comes from the run and is announced politely', () => {
    wrap(<StageIndicator run={wsRun({ concept: 2, of: 3 })} />);
    const line = screen.getByTestId('ws-stage-line');
    expect(line.props.children).toBe('Making concept 2 of 3');
    expect(line.props.accessibilityLiveRegion).toBe('polite');
  });

  it('concepts: ready ones select, waiting ones say so and cannot be pressed', () => {
    const onSelect = jest.fn();
    const project = wsProject({ runs: [wsRun({ concepts: [wsConcept(1, true)] })] });
    wrap(<ConceptStrip project={project} selectedOutputId={null} onSelect={onSelect} />);
    const ready = screen.getByRole('button', { name: /Concept 1, Kept/ });
    fireEvent.press(ready);
    expect(onSelect).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByRole('button', { name: /Concept 2 is on its way/ }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('versions: empty line, then the strip with the current mark and All versions', () => {
    const onAll = jest.fn();
    const { rerender } = wrap(
      <VersionList
        versions={[]}
        currentId={null}
        selectedId={null}
        onView={jest.fn()}
        onAll={onAll}
      />,
    );
    expect(
      screen.getByText('Your versions will appear here after your first design.'),
    ).toBeTruthy();
    const v = wsVersion(1);
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <VersionList
          versions={[v]}
          currentId={v.id}
          selectedId={null}
          onView={jest.fn()}
          onAll={onAll}
        />
      </SafeAreaProvider>,
    );
    expect(screen.getByRole('button', { name: 'Tatva AI image 1, In use' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'All versions' }));
    expect(onAll).toHaveBeenCalled();
  });
});

describe('canvas (02-SCREEN-SPECS 4.1)', () => {
  it('shows Tatva AI chip on a generated picture and zooms with the accessibility actions', () => {
    wrap(
      <DesignCanvas
        image={{ fileId: WS_PROJECT, label: 'Concept 1. Made with Tatva AI', ai: true }}
        beforeFileId={null}
        compare={false}
      />,
    );
    expect(screen.getByText('Tatva AI image')).toBeTruthy();
    const stage = screen.getByTestId('ws-canvas-stage');
    act(() => {
      fireEvent(stage, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    });
    const scale = () =>
      (screen.getByTestId('ws-canvas-zoom').props.style as { transform: { scale?: number }[] }[])
        .flat()
        .find((x) => x && 'transform' in x)!
        .transform.find((x) => x.scale !== undefined)!.scale;
    expect(scale()).toBe(1.5);
    for (let i = 0; i < 10; i += 1)
      act(() => {
        fireEvent(stage, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
      });
    expect(scale()).toBe(4);
    act(() => {
      fireEvent(stage, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    });
    expect(scale()).toBe(1);
  });

  it('a picture that does not load retries once quietly, then says so and loads again', async () => {
    jest.useFakeTimers();
    try {
      wrap(
        <PrivateImage
          fileId={WS_PROJECT}
          label="Photo"
          style={{}}
          states={{ failed: 'This picture did not load.', retry: 'Load again' }}
        />,
      );
      await act(async () => {
        await Promise.resolve();
      });
      expect(
        screen.getByTestId('private-image-loading', { includeHiddenElements: true }),
      ).toBeTruthy();
      const links = (fetchPrivateLink as jest.Mock).mock.calls.length;
      act(() => {
        fireEvent(screen.UNSAFE_getByType(Image), 'error', { nativeEvent: { error: 'boom' } });
      });
      // First failure: no note yet; a fresh link after the pause.
      expect(screen.queryByText('This picture did not load.')).toBeNull();
      await act(async () => {
        jest.advanceTimersByTime(900);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect((fetchPrivateLink as jest.Mock).mock.calls.length).toBe(links + 1);
      act(() => {
        fireEvent(screen.UNSAFE_getByType(Image), 'error', { nativeEvent: { error: 'boom' } });
      });
      expect(screen.getByText('This picture did not load.')).toBeTruthy();
      expect(reportImageFailure).toHaveBeenCalledWith(
        WS_PROJECT,
        expect.objectContaining({ stage: 'retry_exhausted', error: 'boom' }),
      );
      fireEvent.press(screen.getByRole('button', { name: 'Load again' }));
      expect(screen.queryByText('This picture did not load.')).toBeNull();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByLabelText('Photo')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('never draws the picture before its address exists (RR-1 root cause)', async () => {
    let resolve: (v: { url: string; expiresAt: number }) => void = () => undefined;
    (fetchPrivateLink as jest.Mock).mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    wrap(
      <PrivateImage
        fileId="33333333-3333-4333-8333-333333333333"
        label="Photo"
        style={{}}
        states={{ failed: 'This picture did not load.', retry: 'Load again' }}
      />,
    );
    expect(screen.UNSAFE_queryByType(Image)).toBeNull();
    await act(async () => {
      resolve({ url: 'https://api.test/x.jpg', expiresAt: Date.now() + 300_000 });
      await Promise.resolve();
    });
    expect(screen.UNSAFE_getByType(Image).props.source).toEqual({ uri: 'https://api.test/x.jpg' });
  });

  it('reports a drawn picture with its size (device proof in the API log)', async () => {
    wrap(
      <PrivateImage
        fileId="44444444-4444-4444-8444-444444444444"
        label="Photo"
        style={{}}
        states={{ failed: 'This picture did not load.', retry: 'Load again' }}
      />,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    act(() => {
      fireEvent(screen.UNSAFE_getByType(Image), 'load', {
        nativeEvent: { source: { width: 1536, height: 2048 } },
      });
    });
    expect(reportImageDrawn).toHaveBeenCalledWith(
      '44444444-4444-4444-8444-444444444444',
      'display',
      expect.objectContaining({ attempt: 0, width: 1536, height: 2048 }),
    );
    expect(screen.queryByTestId('private-image-loading')).toBeNull();
  });

  it('compare mode shows the before and after divider', () => {
    wrap(
      <DesignCanvas
        image={{ fileId: WS_PROJECT, label: 'Concept 1', ai: true }}
        beforeFileId={WS_PROJECT}
        compare
      />,
    );
    expect(screen.getByRole('adjustable', { name: 'Before and after divider' })).toBeTruthy();
  });
});
