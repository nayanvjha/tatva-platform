import { fireEvent, render, screen, within } from '@testing-library/react-native';
import {
  WorkspaceRoomType,
  colourName,
  workspaceRoomTypeList,
  type WorkspacePreferences,
  type WorkspaceSettings,
  type WorkspaceVastu,
} from '@tatva/contracts';
import { useState } from 'react';
import { ScrollView } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { StyleLoad } from '@/lib/workspace';
import {
  WS_AUTO_STYLE,
  wsConcept,
  wsRun,
  wsStyle,
  wsStyles,
} from '@/lib/testing/workspace-fixtures';
import { ConceptWhy } from './ConceptWhy';
import { PreferencesSection, VastuSection } from './DesignMemory';
import { RoomTypePicker, roomChoices } from './RoomTypePicker';
import { SettingsPanel } from './SettingsPanel';
import { STYLE_SKELETONS, StylePicker } from './StylePicker';
import { generateRequest, withoutPreferences } from './workspace-model';

// ARD 07 (prompt 07 E.14 to E.18, G, J.8): the phone's style cards, the room type list, grounded
// "Why this design" lines with colour dots, what Tatva remembers, and the optional Vastu panel.
// Every id, line, colour and preference below is a TEST FIXTURE, not AI output.

jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));

const metrics = {
  frame: { x: 0, y: 0, width: 375, height: 812 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);
const checked = (el: { props: unknown }) =>
  (el.props as { accessibilityState: { checked?: boolean } }).accessibilityState.checked;
const ready = (over: Partial<StyleLoad> = {}): StyleLoad => ({
  state: 'ready',
  items: wsStyles(),
  auto: WS_AUTO_STYLE,
  ...over,
});

const PREFS: WorkspacePreferences = {
  liked_styles: ['japandi'],
  disliked_styles: ['industrial'],
  liked_materials: ['light-oak', 'cane'],
  avoid_materials: ['glossy-acrylic'],
  colour_mood: 'earthy',
  updated_at: '2026-11-24T08:00:00.000Z',
};
const NOW = '2026-11-24T12:00:00.000Z';

describe('style picker (E.14)', () => {
  it('loading: six skeleton cards and no choices yet', () => {
    wrap(
      <StylePicker
        styleLoad={{ state: 'loading', items: [], auto: null }}
        value={null}
        onChange={jest.fn()}
        disabled={false}
        readingDone={false}
      />,
    );
    expect(screen.getAllByTestId('ws-style-skeleton')).toHaveLength(STYLE_SKELETONS);
    expect(STYLE_SKELETONS).toBe(6);
    expect(screen.getByLabelText('Loading styles')).toBeTruthy();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
  });

  it('failed: "Styles did not load" with Retry, and Auto still works', () => {
    const retry = jest.fn();
    const onChange = jest.fn();
    wrap(
      <StylePicker
        styleLoad={{ state: 'failed', items: [], auto: null, retry }}
        value={wsStyle(1).id}
        onChange={onChange}
        disabled={false}
        readingDone={false}
      />,
    );
    expect(screen.getByText('Styles did not load')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByRole('radio', { name: 'Auto' }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('Auto first with its description, then the 15 styles in the library order', () => {
    wrap(
      <StylePicker
        styleLoad={ready()}
        value={null}
        onChange={jest.fn()}
        disabled={false}
        readingDone={false}
      />,
    );
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(16);
    expect(radios[0]!.props.accessibilityLabel).toBe('Auto');
    expect(radios.slice(1).map((r) => r.props.accessibilityLabel as string)).toEqual(
      wsStyles().map((s) => s.display_name),
    );
    expect(screen.getByText(WS_AUTO_STYLE.description)).toBeTruthy();
    expect(checked(radios[0]!)).toBe(true);
  });

  it('each card has 3 to 5 swatch dots named by swatch_label, the name and two material words', () => {
    const item = wsStyle(1);
    wrap(
      <StylePicker
        styleLoad={ready({ items: [item] })}
        value={null}
        onChange={jest.fn()}
        disabled={false}
        readingDone={false}
      />,
    );
    const swatch = screen.getByLabelText(item.swatch_label);
    expect(swatch.props.accessibilityRole).toBe('image');
    expect(item.swatch_label).toMatch(/^[A-Z][a-z ]+(, [a-z ]+){2,4}$/);
    const dots = (swatch.props.children as unknown[]).flat();
    expect(dots.length).toBeGreaterThanOrEqual(3);
    expect(dots.length).toBeLessThanOrEqual(5);
    const card = screen.getByRole('radio', { name: 'Japandi' });
    expect(within(card).getByText('Japandi')).toBeTruthy();
    expect(within(card).getByText('light oak, ash')).toBeTruthy();
  });

  it('selection: pressing a card sends its id; the chosen card is checked and Auto is not', () => {
    function Host() {
      const [v, setV] = useState<string | null>(null);
      return (
        <StylePicker
          styleLoad={ready()}
          value={v}
          onChange={setV}
          disabled={false}
          readingDone={false}
        />
      );
    }
    wrap(<Host />);
    fireEvent.press(screen.getByRole('radio', { name: 'Japandi' }));
    expect(checked(screen.getByRole('radio', { name: 'Japandi' }))).toBe(true);
    expect(checked(screen.getByRole('radio', { name: 'Auto' }))).toBe(false);
    expect(screen.queryByTestId('ws-style-auto-line')).toBeNull();
  });

  it('Auto says what it uses: the room type before a reading, what was seen after', () => {
    const props = { styleLoad: ready(), value: null, onChange: jest.fn(), disabled: false };
    const { rerender } = wrap(<StylePicker {...props} readingDone={false} />);
    expect(screen.getByText('Auto picks styles for your room type')).toBeTruthy();
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <StylePicker {...props} readingDone />
      </SafeAreaProvider>,
    );
    expect(screen.getByText('Auto picks from what we saw in your room')).toBeTruthy();
  });

  it('settings panel: choosing a style card puts its id in the request', () => {
    let latest: WorkspaceSettings = {};
    function Panel() {
      const [draft, setDraft] = useState<WorkspaceSettings>({});
      return (
        <SettingsPanel
          startOpen
          draft={draft}
          onChange={(n) => {
            latest = n;
            setDraft(n);
          }}
          roomTypes={workspaceRoomTypeList().items}
          styleLoad={ready()}
          cap={4}
          promptMax={1000}
          seedShown={false}
          disabled={false}
          photo={null}
        />
      );
    }
    wrap(<Panel />);
    const minimal = wsStyles().find((s) => s.slug === 'minimal')!;
    fireEvent.press(screen.getByRole('radio', { name: minimal.display_name }));
    const req = generateRequest(latest, { cap: 4, seedSupported: false, regenerate: false });
    expect(req.settings.style_id).toBe(minimal.id);
  });
});

describe('room type list (E.15, J.8)', () => {
  const labels = () =>
    within(screen.getByTestId('ws-room'))
      .getAllByRole('radio')
      .map((r) => r.props.accessibilityLabel as string);

  it('keeps the fixed WorkspaceRoomType order, Auto first, whatever order the route sends', () => {
    const items = workspaceRoomTypeList().items.slice().reverse();
    expect(roomChoices(items).map((c) => c.value)).toEqual([...WorkspaceRoomType.options]);
    wrap(
      <RoomTypePicker roomTypes={items} value={undefined} onChange={jest.fn()} disabled={false} />,
    );
    expect(labels()).toEqual([
      'Auto',
      'Living room',
      'Master bedroom',
      'Kids bedroom',
      'Guest bedroom',
      'Modular kitchen',
      'Dining',
      'Pooja room or corner',
      'Study or home office',
      'Balcony',
      'Utility',
      'Bathroom',
      'Foyer',
      'Multi-purpose room',
    ]);
  });

  it('first screen at 375 pt: wrapping chips with pooja, balcony and utility, no horizontal scroller', () => {
    wrap(
      <RoomTypePicker
        roomTypes={workspaceRoomTypeList().items}
        value="pooja"
        onChange={jest.fn()}
        disabled={false}
      />,
    );
    for (const name of ['Pooja room or corner', 'Balcony', 'Utility'])
      expect(screen.getByRole('radio', { name })).toBeTruthy();
    expect(screen.UNSAFE_queryAllByType(ScrollView)).toHaveLength(0);
    const style = [screen.getByTestId('ws-room').props.style].flat() as {
      flexWrap?: string;
      flexDirection?: string;
    }[];
    expect(style.some((s) => s?.flexWrap === 'wrap' && s.flexDirection === 'row')).toBe(true);
    expect(checked(screen.getByRole('radio', { name: 'Pooja room or corner' }))).toBe(true);
  });

  it('the settings panel uses it: the room list is not inside any scroller', () => {
    wrap(
      <SettingsPanel
        startOpen
        draft={{}}
        onChange={jest.fn()}
        roomTypes={workspaceRoomTypeList().items}
        styleLoad={ready()}
        cap={4}
        promptMax={1000}
        seedShown={false}
        disabled={false}
        photo={null}
      />,
    );
    const room = screen.getByTestId('ws-room');
    for (const sv of screen.UNSAFE_queryAllByType(ScrollView))
      expect(within(sv).queryByTestId('ws-room')).toBeNull();
    expect(within(room).getByRole('radio', { name: 'Utility' })).toBeTruthy();
  });
});

describe('Why this design: grounded lines with colour dots (E.16)', () => {
  const palette = ['#f2ede4', '#8a6f4e', '#2f3b33'];
  it('a line citing direction.palette[i] shows that colour, named for a screen reader', () => {
    const concept = wsConcept(1, false, {
      why: [
        { text: 'Teak brown ties the wood together.', cites: ['direction.palette[1]'] },
        { text: 'Light oak because you kept it.', cites: ['preferences.liked_materials'] },
        {
          text: 'Ivory walls with a deep green accent.',
          cites: ['direction.palette[0]', 'direction.palette[2]'],
        },
      ],
      palette,
      style_slug: 'japandi',
    });
    wrap(<ConceptWhy concept={concept} run={wsRun({ brief_source: 'brief' })} />);
    const lines = screen.getAllByTestId('ws-why-line');
    expect(lines).toHaveLength(3);
    const dotsOf = (i: number) =>
      within(lines[i]!)
        .queryAllByTestId('ws-why-dot')
        .map((d) => ({
          label: d.props.accessibilityLabel as string,
          bg: ([d.props.style].flat() as { backgroundColor?: string }[]).find(
            (x) => x?.backgroundColor,
          )?.backgroundColor,
        }));
    expect(dotsOf(0)).toEqual([{ label: colourName(palette[1]!), bg: palette[1] }]);
    expect(dotsOf(1)).toEqual([]);
    expect(dotsOf(2).map((d) => d.bg)).toEqual([palette[0], palette[2]]);
    expect(within(lines[0]!).getByText('Teak brown ties the wood together.')).toBeTruthy();
  });

  it('a cite past the end of the palette shows no dot', () => {
    const concept = wsConcept(1, false, {
      why: [{ text: 'A fifth colour.', cites: ['direction.palette[5]'] }],
      palette,
    });
    wrap(<ConceptWhy concept={concept} run={wsRun()} />);
    expect(screen.queryAllByTestId('ws-why-dot')).toHaveLength(0);
    expect(screen.getByText('A fifth colour.')).toBeTruthy();
  });
});

describe('what Tatva remembers (E.17)', () => {
  it('empty: "Tatva learns from the concepts you keep", no chips and no Clear', () => {
    wrap(<PreferencesSection preferences={null} onChange={jest.fn()} disabled={false} />);
    expect(screen.getByText('What Tatva remembers for this room')).toBeTruthy();
    expect(screen.getByText('Tatva learns from the concepts you keep')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  });

  it('chips name each memory; removing one sends the full object minus that entry', () => {
    const onChange = jest.fn();
    wrap(
      <PreferencesSection
        preferences={PREFS}
        styleName={(slug) => (slug === 'japandi' ? 'Japandi' : 'Industrial')}
        onChange={onChange}
        disabled={false}
        now={() => NOW}
      />,
    );
    for (const name of [
      'Remove Japandi',
      'Remove light oak',
      'Remove cane',
      'Remove Earthy',
      'Remove Not for this room: Industrial',
      'Remove Not for this room: glossy acrylic',
    ])
      expect(screen.getByRole('button', { name })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Remove light oak' }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...PREFS,
      liked_materials: ['cane'],
      updated_at: NOW,
    });
    fireEvent.press(screen.getByRole('button', { name: 'Remove Earthy' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...PREFS, colour_mood: null, updated_at: NOW });
  });

  it('Clear sends every list empty and no colour mood', () => {
    const onChange = jest.fn();
    wrap(
      <PreferencesSection
        preferences={PREFS}
        onChange={onChange}
        disabled={false}
        now={() => NOW}
      />,
    );
    fireEvent.press(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenCalledWith({
      liked_styles: [],
      disliked_styles: [],
      liked_materials: [],
      avoid_materials: [],
      colour_mood: null,
      updated_at: NOW,
    });
  });

  it('routine saves and Generate leave the server-owned preferences out', () => {
    const draft: WorkspaceSettings = { room_type: 'pooja', preferences: PREFS };
    expect(withoutPreferences(draft)).toEqual({ room_type: 'pooja' });
    const body = generateRequest(draft, { cap: 4, seedSupported: false, regenerate: false });
    expect('preferences' in body.settings).toBe(false);
    expect(body.settings.room_type).toBe('pooja');
  });

  it('the settings panel shows it in Fine-tune with the style names from the list', () => {
    const onChange = jest.fn<void, [WorkspacePreferences]>();
    wrap(
      <SettingsPanel
        startOpen
        draft={{}}
        onChange={jest.fn()}
        roomTypes={workspaceRoomTypeList().items}
        styleLoad={ready()}
        cap={4}
        promptMax={1000}
        seedShown={false}
        disabled={false}
        photo={null}
        memory={{ preferences: PREFS, onChange }}
      />,
    );
    expect(screen.queryByTestId('ws-prefs')).toBeNull();
    fireEvent.press(screen.getByTestId('ws-fine-toggle'));
    expect(screen.getByRole('button', { name: 'Remove Japandi' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove Not for this room: Industrial' }),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Remove Japandi' }));
    expect(onChange.mock.calls[0]![0].liked_styles).toEqual([]);
  });
});

describe('Vastu guidance (E.18)', () => {
  const FOOTER = 'Guidance only. Follow what suits your home.';
  const vastu = (lines: string[]): WorkspaceVastu => ({ lines, footer: FOOTER });

  it('off: the switch only, no panel', () => {
    wrap(<VastuSection on={false} onToggle={jest.fn()} vastu={null} disabled={false} />);
    const sw = screen.getByRole('switch', { name: 'Show Vastu guidance (optional)' });
    expect(checked(sw)).toBe(false);
    expect(screen.queryByTestId('ws-vastu-panel')).toBeNull();
  });

  it('on: a labelled panel with the lines and always the footer', () => {
    wrap(
      <VastuSection
        on
        onToggle={jest.fn()}
        vastu={vastu(['Face east while praying.', 'Keep the corner light and uncluttered.'])}
        disabled={false}
      />,
    );
    const panel = screen.getByLabelText('Vastu guidance');
    expect(within(panel).getByText('Face east while praying.')).toBeTruthy();
    expect(within(panel).getByText('Keep the corner light and uncluttered.')).toBeTruthy();
    expect(within(panel).getByText(FOOTER)).toBeTruthy();
    expect(screen.queryByText('No common Vastu guidance for this room type')).toBeNull();
  });

  it('on with no lines: says so, keeps the footer, and Turn off switches it off', () => {
    const onToggle = jest.fn();
    wrap(<VastuSection on onToggle={onToggle} vastu={vastu([])} disabled={false} />);
    expect(screen.getByText('No common Vastu guidance for this room type')).toBeTruthy();
    expect(screen.getByText(FOOTER)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Turn off' }));
    expect(onToggle).toHaveBeenCalledWith(false);
  });

  it('the switch is a draft field: toggling it sets settings.vastu', () => {
    let latest: WorkspaceSettings = {};
    function Panel() {
      const [draft, setDraft] = useState<WorkspaceSettings>({});
      return (
        <SettingsPanel
          startOpen
          draft={draft}
          onChange={(n) => {
            latest = n;
            setDraft(n);
          }}
          roomTypes={workspaceRoomTypeList().items}
          styleLoad={ready()}
          cap={4}
          promptMax={1000}
          seedShown={false}
          disabled={false}
          photo={null}
          vastu={vastu(['Face east while praying.'])}
        />
      );
    }
    wrap(<Panel />);
    fireEvent.press(screen.getByTestId('ws-fine-toggle'));
    expect(screen.queryByTestId('ws-vastu-panel')).toBeNull();
    fireEvent.press(screen.getByRole('switch', { name: 'Show Vastu guidance (optional)' }));
    expect(latest.vastu).toBe('on');
    expect(screen.getByTestId('ws-vastu-panel')).toBeTruthy();
    fireEvent.press(screen.getByRole('switch', { name: 'Show Vastu guidance (optional)' }));
    expect(latest.vastu).toBe('off');
    expect(screen.queryByTestId('ws-vastu-panel')).toBeNull();
  });
});
