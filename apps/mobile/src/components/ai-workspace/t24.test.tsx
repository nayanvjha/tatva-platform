import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  WorkspaceReading,
  workspaceRoomTypeList,
  type PatchWorkspaceReading,
  type WorkspaceBudgetBand,
  type WorkspaceSettings,
} from '@tatva/contracts';
import { useState, type ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { WS_AUTO_STYLE, WS_READING_V3, wsReading, wsStyle } from '@/lib/testing/workspace-fixtures';
import { ReadingPanel } from './ReadingPanel';
import { SettingsPanel } from './SettingsPanel';
import {
  hasKeepSentence,
  keepChoices,
  keptInPrompt,
  openQuestions,
  roomUseOpen,
  understandingGroups,
  withKeepSentence,
} from './understanding-model';
import { WS, t } from './workspace-copy';

// T2-4: "What Tatva understands" and "What Tatva needs to know" on the phone. The reading is a
// TEST FIXTURE (`WS_READING_V3`), not AI output. No simulator (house rule): Jest only.

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (node: ReactNode) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{node}</SafeAreaProvider>);

const groupText = (id: string) =>
  screen
    .getByTestId(`understand-${id}`)
    .findAll((n) => typeof n.props.children === 'string')
    .map((n) => n.props.children as string)
    .join(' | ');

describe('understandingGroups: every line from the stored reading', () => {
  it('the fixture is a valid WorkspaceReading', () => {
    expect(WorkspaceReading.safeParse(wsReading()).success).toBe(true);
  });

  it('groups in order, with words from the reading only', () => {
    const groups = understandingGroups(wsReading());
    expect(groups.map((g) => g.id)).toEqual([
      'room',
      'fixed',
      'furniture',
      'light',
      'materials',
      'colours',
      'limits',
    ]);
    const labels = (id: string) => groups.find((g) => g.id === id)!.items.map((i) => i.label);
    const notes = (id: string) => groups.find((g) => g.id === id)!.notes;
    expect(labels('room')).toEqual([
      'Bedroom',
      'Feels medium-sized',
      'Seen at eye level from the doorway',
    ]);
    expect(labels('fixed')).toEqual([
      'Two windows on the left',
      'One door on the right',
      'Flat ceiling',
      'Ceiling fan',
      'Loft',
    ]);
    // Things the reading has no slot for are named as not read, never guessed.
    expect(notes('fixed')).toEqual([t('ws.understand.not_read_services')]);
    expect(labels('furniture')).toEqual(['Bed', 'Wardrobe', 'Study desk']);
    expect(labels('light')).toEqual(['Daylight from the left', 'Ceiling light']);
    expect(labels('materials')).toEqual([
      'Back wall: paint',
      'Floor: vitrified tile',
      'Countertop: granite',
    ]);
    // A plain colour name from the stored wall colour, never the code.
    expect(labels('colours')).toHaveLength(1);
    expect(labels('colours')[0]).toMatch(/^Back wall looks [a-z ]+$/);
    expect(notes('limits')).toEqual([
      'Hard to see: the ceiling.',
      'Partly visible: the furniture.',
      'The bed hides part of the wardrobe.',
      t('ws.understand.no_sizes'),
    ]);
    const all = JSON.stringify(groups.map((g) => [g.items.map((i) => i.label), g.notes]));
    expect(all).not.toMatch(/\d|%|#|MODEL NOTE/);
  });

  it('uses the member corrections, and says what was not seen', () => {
    const r = wsReading({
      edits: {
        room_type: 'study',
        furniture: { add: [], remove: ['bed', 'wardrobe', 'study-desk'] },
      },
    });
    const groups = understandingGroups(r);
    const room = groups.find((g) => g.id === 'room')!;
    expect(room.items[0]).toMatchObject({ label: 'Study', edited: true });
    const furniture = groups.find((g) => g.id === 'furniture')!;
    expect(furniture.items).toEqual([]);
    expect(furniture.notes).toEqual([t('ws.understand.no_furniture')]);

    const plain = understandingGroups(
      wsReading({
        v3: { ...WS_READING_V3, walls: WS_READING_V3.walls.map((w) => ({ ...w, colour: null })) },
      }),
    );
    expect(plain.find((g) => g.id === 'colours')!.notes).toEqual([t('ws.understand.no_colours')]);
  });

  it('an older reading without v3 has no groups', () => {
    expect(understandingGroups(wsReading({ v3: null }))).toEqual([]);
  });
});

describe('what Tatva needs to know: only open questions', () => {
  const sure = wsReading();
  const unsure = wsReading({
    v3: { ...WS_READING_V3, room_type_guess: null },
  });

  it('room use only when no room type is chosen and the reading is not sure', () => {
    expect(roomUseOpen({}, sure)).toBe(false);
    expect(roomUseOpen({}, unsure)).toBe(true);
    expect(roomUseOpen({ room_type: 'bedroom_master' }, unsure)).toBe(false);
    expect(roomUseOpen({}, wsReading({ edits: { room_type: 'study' } }))).toBe(false);
    // The member said "Not sure": the question opens.
    expect(roomUseOpen({}, wsReading({ edits: { room_type: null } }))).toBe(true);
    const low = wsReading({
      v3: {
        ...WS_READING_V3,
        field_confidence: {
          ...WS_READING_V3.field_confidence,
          room_type: { level: 'low', score: 0.2 },
        },
      },
    });
    expect(roomUseOpen({}, low)).toBe(true);
    expect(roomUseOpen({}, wsReading({ v3: { ...WS_READING_V3, room_type_guess: 'other' } }))).toBe(
      true,
    );
  });

  it('skips answered questions', () => {
    const none = { value: null };
    expect(openQuestions({ draft: {}, reading: unsure, prompt: '', budget: none })).toEqual([
      'use',
      'change',
      'keep',
      'budget',
    ]);
    expect(
      openQuestions({
        draft: { preservation: 'strict', room_type: 'bedroom_master' },
        reading: unsure,
        prompt: 'Brighter. Keep unchanged from the photo: bed.',
        budget: { value: 'mid' },
      }),
    ).toEqual([]);
    // Budget is never asked while the room options are unknown (older server).
    expect(openQuestions({ draft: {}, reading: sure, prompt: '', budget: undefined })).toEqual([
      'change',
      'keep',
    ]);
    // Nothing to keep when no furniture was seen.
    const empty = wsReading({ v3: { ...WS_READING_V3, furniture: [] } });
    expect(keepChoices(empty)).toEqual([]);
    expect(openQuestions({ draft: {}, reading: empty, prompt: '', budget: undefined })).toEqual([
      'change',
    ]);
  });

  it('the keep sentence replaces itself, never doubles, and respects the limit', () => {
    expect(withKeepSentence('', ['bed'], 1000)).toBe('Keep unchanged from the photo: bed.');
    const once = withKeepSentence('Warmer light.', ['bed', 'study-desk'], 1000)!;
    expect(once).toBe('Warmer light. Keep unchanged from the photo: bed and study desk.');
    expect(hasKeepSentence(once)).toBe(true);
    expect(withKeepSentence(once, ['tv-unit'], 1000)).toBe(
      'Warmer light. Keep unchanged from the photo: TV unit.',
    );
    expect(withKeepSentence(once, [], 1000)).toBe('Warmer light.');
    expect(withKeepSentence('x'.repeat(990), ['wardrobe'], 1000)).toBeNull();
    // The member's own words about keeping something are never touched.
    const own = 'Keep the curtains as they are.';
    expect(hasKeepSentence(own)).toBe(false);
    expect(withKeepSentence(own, ['bed'], 1000)).toBe(`${own} Keep unchanged from the photo: bed.`);
    // The ticks are read back from the words.
    expect(keptInPrompt(once, ['bed', 'wardrobe', 'study-desk'])).toEqual(['bed', 'study-desk']);
    expect(keptInPrompt('Warmer light.', ['bed'])).toEqual([]);
    // The sentence must not read as a request to change the room's use (compiler v7 rule).
    expect(once).not.toMatch(/replace|remove|swap|instead of|into|\bchang/i);
  });
});

describe('ReadingPanel: "What Tatva understands"', () => {
  const props = (over: Partial<Parameters<typeof ReadingPanel>[0]> = {}) => ({
    reading: wsReading(),
    hasPhoto: true,
    notSetUp: false,
    offline: false,
    busy: false,
    onRetry: jest.fn(),
    onCancel: jest.fn(),
    onEdit: jest.fn<Promise<boolean>, [PatchWorkspaceReading]>().mockResolvedValue(true),
    onChooseAnother: jest.fn(),
    ...over,
  });

  it('shows the groups with confidence words, and a line with a choice opens its correction', async () => {
    const p = props();
    render(<ReadingPanel {...p} />);
    expect(screen.getByText('What Tatva understands')).toBeTruthy();
    expect(groupText('fixed')).toContain('Ceiling fan');
    expect(groupText('fixed')).toContain(WS['ws.understand.not_read_services']);
    expect(groupText('limits')).toContain('Hard to see: the ceiling.');
    expect(screen.getByLabelText('Loft, partly visible')).toBeTruthy();
    expect(screen.getByLabelText('Flat ceiling, guessed')).toBeTruthy();
    // A fact the reading cannot change is read only.
    fireEvent.press(screen.getByTestId('reading-chip-feature_loft'));
    expect(screen.queryByTestId('reading-editor')).toBeNull();
    // The room type line opens the existing correction sheet and PATCHes the reading.
    fireEvent.press(screen.getByTestId('reading-chip-room_type'));
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Study'));
      await Promise.resolve();
    });
    expect(p.onEdit).toHaveBeenCalledWith({ room_type: 'study' });
  });

  it('an older reading keeps the old title and asks to read again', () => {
    render(<ReadingPanel {...props({ reading: wsReading({ v3: null, can_retry: true }) })} />);
    expect(screen.getByText('Your room')).toBeTruthy();
    expect(screen.queryByText('What Tatva understands')).toBeNull();
    expect(screen.getByTestId('reading-retry')).toBeTruthy();
  });
});

let latest: WorkspaceSettings = {};
const checked = (el: { props: unknown }) =>
  (el.props as { accessibilityState: { checked?: boolean } }).accessibilityState.checked;
function Panel({
  initial = {},
  reading = wsReading(),
  band,
  onBand = jest.fn(),
  disabled = false,
  promptMax = 1000,
}: {
  initial?: WorkspaceSettings;
  reading?: WorkspaceReading;
  band?: WorkspaceBudgetBand | null;
  onBand?: (b: WorkspaceBudgetBand | null) => void;
  disabled?: boolean;
  promptMax?: number;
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
      styleLoad={{ state: 'ready', items: [wsStyle(1)], auto: WS_AUTO_STYLE }}
      cap={4}
      promptMax={promptMax}
      seedShown={false}
      disabled={disabled}
      photo={null}
      reading={reading}
      budget={band === undefined ? undefined : { value: band, onChange: onBand }}
      understanding={
        <ReadingPanel
          reading={reading}
          hasPhoto
          notSetUp={false}
          offline={disabled}
          busy={false}
          onRetry={jest.fn()}
          onCancel={jest.fn()}
          onEdit={jest.fn().mockResolvedValue(true)}
          onChooseAnother={jest.fn()}
        />
      }
    />
  );
}

describe('SettingsPanel: the two parts before Generate', () => {
  beforeEach(() => {
    latest = {};
  });

  it('shows both parts in the open, outside More options', () => {
    wrap(<Panel band={null} />);
    expect(screen.getByText('What Tatva understands')).toBeTruthy();
    expect(screen.getByText('What Tatva needs to know')).toBeTruthy();
    expect(screen.queryByTestId('ws-more')).toBeNull();
    // A sure reading: the room use is not asked.
    expect(screen.queryByTestId('need-use')).toBeNull();
    expect(screen.getByTestId('need-change')).toBeTruthy();
    expect(screen.getByTestId('need-keep')).toBeTruthy();
    expect(screen.getByTestId('need-budget')).toBeTruthy();
  });

  it('each answer writes the existing setting, and the row stays to change it', async () => {
    const onBand = jest.fn();
    wrap(
      <Panel
        reading={wsReading({ v3: { ...WS_READING_V3, room_type_guess: null } })}
        band={null}
        onBand={onBand}
      />,
    );
    fireEvent.press(screen.getByLabelText('Study or home office'));
    expect(latest.room_type).toBe('study_home_office');
    fireEvent.press(screen.getByText('Full redesign'));
    expect(latest.preservation).toBe('conceptual');
    expect(screen.getByText(WS['ws.stays.conceptual_help'])).toBeTruthy();
    fireEvent.press(screen.getByText('Refresh the look'));
    expect(latest.preservation).toBe('strict');
    // Answered rows stay, so a mis-tap can be changed.
    expect(screen.getByTestId('need-use')).toBeTruthy();
    expect(screen.getByTestId('need-change')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId('need-keep-bed'));
      await Promise.resolve();
    });
    expect(latest.prompt).toBe('Keep unchanged from the photo: bed.');
    expect(screen.getByTestId('ws-prompt').props.value).toBe('Keep unchanged from the photo: bed.');
    fireEvent.press(screen.getByTestId('need-keep-wardrobe'));
    expect(latest.prompt).toBe('Keep unchanged from the photo: bed and wardrobe.');
    fireEvent.press(screen.getByTestId('need-keep-bed'));
    expect(latest.prompt).toBe('Keep unchanged from the photo: wardrobe.');
    fireEvent.press(screen.getByText('Premium'));
    expect(onBand).toHaveBeenCalledWith('premium');
    // An idea chip replaces the words: the keep sentence is gone, so the tick goes too.
    expect(checked(screen.getByTestId('need-keep-wardrobe'))).toBe(true);
    fireEvent.press(screen.getByTestId('ws-idea-1'));
    expect(latest.prompt).not.toMatch(/Keep unchanged/);
    expect(checked(screen.getByTestId('need-keep-wardrobe'))).toBe(false);
  });

  it('answered settings are not asked; nothing open says so', () => {
    wrap(
      <Panel
        initial={{ preservation: 'flexible', prompt: 'Keep unchanged from the photo: bed.' }}
        band="simple"
      />,
    );
    expect(screen.queryByTestId('need-change')).toBeNull();
    expect(screen.queryByTestId('need-keep')).toBeNull();
    expect(screen.queryByTestId('need-budget')).toBeNull();
    expect(screen.getByText(WS['ws.need.none'])).toBeTruthy();
  });

  it('no budget row before the room options answered; a full description is not cut', () => {
    wrap(<Panel initial={{ prompt: 'x'.repeat(995) }} promptMax={1000} />);
    expect(screen.queryByTestId('need-budget')).toBeNull();
    fireEvent.press(screen.getByTestId('need-keep-wardrobe'));
    expect(screen.getByText(WS['ws.need.keep_full'])).toBeTruthy();
    expect(screen.getByTestId('ws-prompt').props.value).toBe('x'.repeat(995));
  });

  it('offline: the questions read but do not change', () => {
    wrap(<Panel band={null} disabled />);
    fireEvent.press(screen.getByText('Full redesign'));
    fireEvent.press(screen.getByTestId('need-keep-bed'));
    expect(latest).toEqual({});
    expect(screen.getByTestId('reading-offline')).toBeTruthy();
  });

  it('without a finished reading nothing new shows', () => {
    wrap(
      <SettingsPanel
        draft={{}}
        onChange={jest.fn()}
        roomTypes={workspaceRoomTypeList().items}
        styleLoad={{ state: 'ready', items: [], auto: WS_AUTO_STYLE }}
        cap={4}
        promptMax={1000}
        seedShown={false}
        disabled={false}
        photo={null}
        reading={null}
      />,
    );
    expect(screen.queryByTestId('ws-needs')).toBeNull();
    expect(screen.queryByText('What Tatva understands')).toBeNull();
  });
});

describe('T2-4 copy', () => {
  it('the palette share is a rule of thumb, not a measurement', () => {
    expect(WS['ws.details.palette_share']).toBe('about {share} percent of the room');
    expect(t('ws.details.palette_share', { share: 60 })).toBe('about 60 percent of the room');
  });

  it('plain words: no em dash, no digit, no rupee figure', () => {
    const words = Object.entries(WS)
      .filter(([k]) => k.startsWith('ws.understand.') || k.startsWith('ws.need.'))
      .map(([, v]) => v);
    expect(words.length).toBeGreaterThan(20);
    for (const w of words) {
      expect(w).not.toMatch(/—|\d|₹|Rs\b/);
    }
  });
});
