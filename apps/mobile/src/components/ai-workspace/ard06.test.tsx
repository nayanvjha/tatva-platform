import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { workspaceRoomTypeList, type WorkspaceSettings } from '@tatva/contracts';
import { useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { wsConcept, wsProject, wsRun, wsVersion } from '@/lib/testing/workspace-fixtures';
import { ConceptStrip } from './ConceptStrip';
import { ConceptWhy } from './ConceptWhy';
import { SettingsPanel, type ImproveFn } from './SettingsPanel';
import { StageIndicator } from './StageIndicator';
import { VersionList } from './VersionList';
import { versionKept } from './workspace-model';

// ARD 06: the phone pieces of the image-to-image engine: concept names and kept tags, "Why this
// design", stage words per stage, kept versions, and Improve with Undo. Every id, line and colour
// below is a TEST FIXTURE, not AI output.

jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
};

describe('concept strip: names and Kept or Not kept', () => {
  it('shows each made concept by name with its tag, and says both to a screen reader', () => {
    const project = wsProject({
      runs: [
        wsRun({
          status: 'done',
          stage: 'done',
          of: 2,
          concepts: [
            wsConcept(1, true, { concept_label: 'Warm minimal' }),
            wsConcept(2, false, { concept_label: 'Earthy calm' }),
          ],
        }),
      ],
    });
    wrap(<ConceptStrip project={project} selectedOutputId={null} onSelect={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Concept 1: Warm minimal, Kept' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Concept 2: Earthy calm, Not kept' })).toBeTruthy();
    expect(screen.getByText('Concept 1: Warm minimal')).toBeTruthy();
    expect(screen.getByText('Kept')).toBeTruthy();
    expect(screen.getByText('Not kept')).toBeTruthy();
  });

  it('ready concepts of a partial run select at once while the rest are on their way', () => {
    const onSelect = jest.fn();
    const project = wsProject({
      runs: [wsRun({ status: 'partial', stage: 'partial', of: 3, concepts: [wsConcept(1)] })],
    });
    wrap(<ConceptStrip project={project} selectedOutputId={null} onSelect={onSelect} />);
    fireEvent.press(screen.getByRole('button', { name: 'Concept 1, Not kept' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByRole('button', { name: /Concept 2 is on its way/ }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('Why this design', () => {
  const concept = wsConcept(1, false, {
    why: [
      { text: 'Warm wood because you chose Japandi.', cites: ['direction.materials'] },
      { text: 'Soft light for an evening room.', cites: ['direction'] },
    ],
    palette: ['#f2ede4', '#8a6f4e', '#2f3b33'],
    preservation: 'strict',
  });

  it('shows the why lines and labelled palette chips', () => {
    wrap(<ConceptWhy concept={concept} run={wsRun({ brief_source: 'brief' })} />);
    expect(screen.getByText('Why this design')).toBeTruthy();
    expect(screen.getByText('Warm wood because you chose Japandi.')).toBeTruthy();
    expect(screen.getByText('Soft light for an evening room.')).toBeTruthy();
    for (const n of [1, 2, 3]) expect(screen.getByLabelText(`Colour ${n} of 3`)).toBeTruthy();
    expect(screen.queryByText('Brief made from your choices')).toBeNull();
    expect(screen.queryByText('Conceptual idea')).toBeNull();
  });

  it('says "Brief made from your choices" for a controls brief and marks a conceptual idea', () => {
    wrap(
      <ConceptWhy
        concept={{ ...concept, preservation: 'conceptual' }}
        run={wsRun({ brief_source: 'controls' })}
      />,
    );
    expect(screen.getByText('Brief made from your choices')).toBeTruthy();
    expect(screen.getByText('Conceptual idea')).toBeTruthy();
  });

  it('shows nothing when the concept has no why lines', () => {
    wrap(<ConceptWhy concept={wsConcept(1)} run={wsRun({ brief_source: 'controls' })} />);
    expect(screen.queryByTestId('ws-why')).toBeNull();
    expect(screen.queryByText('Why this design')).toBeNull();
  });
});

describe('stage words come from the run only', () => {
  const line = () => screen.getByTestId('ws-stage-line').props.children as string;
  it.each([
    [{ status: 'queued', stage: 'queued', concept: null, of: null }, 'Waiting to start'],
    [{ stage: 'preparing_brief', concept: null, of: null }, 'Planning your design'],
    [{ stage: 'generating', concept: 2, of: 3 }, 'Making concept 2 of 3'],
    [{ stage: 'generating', concept: null, of: null }, 'Making your design'],
    [{ stage: 'checking' }, 'Checking the result'],
    [{ stage: 'saving' }, 'Saving your design'],
  ] as const)('%j says %s', (over, words) => {
    wrap(<StageIndicator run={wsRun(over)} />);
    expect(line()).toBe(words);
    expect(screen.getByTestId('ws-stage-line').props.accessibilityLiveRegion).toBe('polite');
  });
});

describe('versions: Kept and Not kept', () => {
  it('reads kept from the concept the version was made for', () => {
    const kept = wsVersion(1);
    const unkept = wsVersion(2);
    const old = wsVersion(3);
    const runs = [
      wsRun({
        status: 'done',
        stage: 'done',
        concepts: [
          wsConcept(1, true, { version_id: kept.id }),
          wsConcept(2, false, { version_id: unkept.id }),
        ],
      }),
    ];
    expect(versionKept(kept, runs)).toBe(true);
    expect(versionKept(unkept, runs)).toBe(false);
    expect(versionKept(old, runs)).toBeNull();
    // A concept from before 06 without a version id matches by its picture.
    expect(
      versionKept({ id: 'x', file_id: wsConcept(4).file_id! }, [
        wsRun({ concepts: [wsConcept(4, true)] }),
      ]),
    ).toBe(true);
    wrap(
      <VersionList
        versions={[kept, unkept, old]}
        runs={runs}
        currentId={kept.id}
        selectedId={null}
        onView={jest.fn()}
        onAll={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Tatva AI image 1, Kept, In use' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tatva AI image 2, Not kept' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tatva AI image 3' })).toBeTruthy();
  });
});

describe('Improve and Undo in the describe box', () => {
  let latest: WorkspaceSettings = {};
  function Panel({ initial = {}, improve }: { initial?: WorkspaceSettings; improve?: ImproveFn }) {
    const [draft, setDraft] = useState<WorkspaceSettings>(initial);
    return (
      <SettingsPanel
        draft={draft}
        onChange={(next) => {
          latest = next;
          setDraft(next);
        }}
        roomTypes={workspaceRoomTypeList().items}
        styleLoad={{ state: 'ready', items: [], auto: null }}
        cap={4}
        promptMax={1000}
        seedShown={false}
        disabled={false}
        photo={null}
        improve={improve}
      />
    );
  }
  const isDisabled = (el: { props: unknown }) =>
    (el.props as { accessibilityState: { disabled?: boolean } }).accessibilityState.disabled;
  beforeEach(() => {
    latest = {};
  });

  it('is not there when the host gives no improve (prompt_assist false or offline)', () => {
    wrap(<Panel initial={{ prompt: 'warm wood' }} />);
    expect(screen.queryByTestId('ws-improve')).toBeNull();
  });

  it('is off with a reason while the box is empty', () => {
    wrap(<Panel improve={jest.fn()} />);
    expect(isDisabled(screen.getByTestId('ws-improve'))).toBe(true);
    expect(screen.getByText('Write a few words first')).toBeTruthy();
  });

  it('replaces the words on success, saves them, and Undo puts the old words back', async () => {
    const improve = jest.fn<ReturnType<ImproveFn>, Parameters<ImproveFn>>(() =>
      Promise.resolve({ ok: true, prompt: 'Warm oak floor, soft linen sofa, calm evening light.' }),
    );
    wrap(<Panel initial={{ prompt: 'warm wood' }} improve={improve} />);
    await act(async () => {
      fireEvent.press(screen.getByTestId('ws-improve'));
      await Promise.resolve();
    });
    await flush();
    expect(improve).toHaveBeenCalledWith('warm wood', expect.any(AbortSignal));
    expect(screen.getByTestId('ws-prompt').props.value).toBe(
      'Warm oak floor, soft linen sofa, calm evening light.',
    );
    expect(latest.prompt).toBe('Warm oak floor, soft linen sofa, calm evening light.');
    expect(screen.getByText('Text improved. You can undo this.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('ws-improve-undo'));
    expect(screen.getByTestId('ws-prompt').props.value).toBe('warm wood');
    expect(latest.prompt).toBe('warm wood');
    expect(screen.queryByTestId('ws-improve-undo')).toBeNull();
  });

  it('shows Improving while it waits', async () => {
    let finish: (v: { ok: true; prompt: string }) => void = () => undefined;
    const improve: ImproveFn = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    wrap(<Panel initial={{ prompt: 'warm wood' }} improve={improve} />);
    await act(async () => {
      fireEvent.press(screen.getByTestId('ws-improve'));
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Improving' })).toBeTruthy();
    await act(async () => {
      finish({ ok: true, prompt: 'Warm wood and linen.' });
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByRole('button', { name: 'Improve' })).toBeTruthy();
  });

  it('an error leaves the words unchanged and says so; a quiet stop says nothing', async () => {
    const fail = jest.fn<ReturnType<ImproveFn>, Parameters<ImproveFn>>(() =>
      Promise.resolve({ ok: false, quiet: false }),
    );
    const { unmount } = wrap(<Panel initial={{ prompt: 'warm wood' }} improve={fail} />);
    await act(async () => {
      fireEvent.press(screen.getByTestId('ws-improve'));
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByTestId('ws-prompt').props.value).toBe('warm wood');
    expect(
      screen.getByText('We could not improve the text. Your words are unchanged.'),
    ).toBeTruthy();
    expect(screen.queryByTestId('ws-improve-undo')).toBeNull();
    unmount();

    wrap(
      <Panel
        initial={{ prompt: 'warm wood' }}
        improve={() => Promise.resolve({ ok: false, quiet: true })}
      />,
    );
    await act(async () => {
      fireEvent.press(screen.getByTestId('ws-improve'));
      await Promise.resolve();
    });
    await flush();
    expect(screen.queryByTestId('ws-improve-error')).toBeNull();
    expect(screen.getByTestId('ws-prompt').props.value).toBe('warm wood');
  });
});
