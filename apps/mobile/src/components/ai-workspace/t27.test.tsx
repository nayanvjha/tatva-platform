import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  RoomReadingV3 as RoomReadingV3Schema,
  type ApproximateSceneCheck,
  type ApproximateSceneRequest,
  type ApproximateSceneResult,
  type FromThisDesign,
  type RoomReadingV3,
  type SceneClearanceLine,
} from '@tatva/contracts';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { wsId, wsVersion } from '@/lib/testing/workspace-fixtures';
import { workspaceApi, type WsResult } from '@/lib/workspace';
import { ApproximateRoomSheet, type ApproximateRoomSheetProps } from './ApproximateRoomSheet';
import { FromThisDesignLinks, SceneCheckPanel } from './Plan3d';
import { clearanceText, pieceText, prefilledSizes } from './plan3d-model';
import { ResultActionRow } from './ResultActions';
import { WS, t } from './workspace-copy';

// T2-7 (09-TATVA-2/T2-7-SPATIAL-PLAN.md): "Plan this room in 3D" from a design. Every reading,
// size, id and gap below is a TEST FIXTURE, not AI output and not a product or standard figure.

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));

const conf = (level: 'high' | 'medium' | 'low') => ({
  level,
  score: level === 'high' ? 0.9 : level === 'medium' ? 0.5 : 0.2,
});

function reading(over: Partial<RoomReadingV3> = {}): RoomReadingV3 {
  const opening = (kind: 'window' | 'door', wall: 'back' | 'left' | 'unclear') => ({
    kind,
    wall,
    horizontal: 'centre' as const,
    box: null,
    covering: null,
    confidence: conf('high'),
  });
  const piece = (category: string) => ({
    category,
    material: null,
    condition: 'good' as const,
    box: null,
    confidence: conf('high'),
  });
  return RoomReadingV3Schema.parse({
    room_type_guess: 'bedroom',
    space_impression: 'medium',
    walls: [],
    windows: [opening('window', 'back'), opening('window', 'unclear')],
    doors: [opening('door', 'left')],
    ceiling: { type: 'flat', finish: null, fixtures: [], confidence: conf('medium') },
    floor: { material: null, finish: 'matte', pattern: null, confidence: conf('medium') },
    features: [],
    furniture: [piece('bed'), piece('wardrobe')],
    materials: [],
    lighting: {
      sources: [],
      natural_light_direction: 'from_right',
      time_of_day_guess: 'day',
      confidence: conf('medium'),
    },
    camera: {
      height: 'eye_level',
      lens: 'normal',
      position: 'corner',
      horizon_y: 0.5,
      confidence: conf('medium'),
    },
    occlusions: [],
    relationships: [],
    field_confidence: {
      room_type: conf('high'),
      walls: conf('medium'),
      openings: conf('medium'),
      ceiling: conf('medium'),
      floor: conf('medium'),
      furniture: conf('high'),
      lighting: conf('medium'),
      camera: conf('medium'),
    },
    uncertainty_notes: [],
    extensions: { segmentation: null, depth: null },
    ...over,
  });
}

const VERSION = wsVersion(1, { kind: 'original', made_with_ai: false, is_current: true });
const DESIGN_ID = wsId(2701);
const OUTPUT_ID = wsId(2702);
const BOARD_ID = wsId(2703);
const RESULT: ApproximateSceneResult = {
  design_project_id: DESIGN_ID,
  readiness: 'concept_only',
  placed: ['furniture-1'],
  not_placed: [],
  labels: { approximate: true },
};
const line = (over: Partial<SceneClearanceLine> = {}): SceneClearanceLine => ({
  kind: 'bed_side',
  category: 'bed',
  measured_mm: 600,
  at_least: false,
  verdict: 'fine',
  estimate: true,
  rule_id: 'BED-01',
  source: 'TATVA-DOCS/24 research/06 BED-01',
  ...over,
});
const CHECK: ApproximateSceneCheck = {
  design_project_id: DESIGN_ID,
  source_output_id: OUTPUT_ID,
  pieces: [
    {
      ref: 'concept-0',
      words: 'Low platform bed',
      category: 'bed',
      state: 'placed',
      size: 'estimated',
    },
    {
      ref: 'concept-1',
      words: 'Paper screens',
      category: null,
      state: 'not_placed',
      size: 'estimated',
    },
  ],
  lines: [
    line({ kind: 'walkway', category: null, measured_mm: null }),
    line(),
    line({ kind: 'front', category: 'wardrobe', measured_mm: 450, verdict: 'tight' }),
  ],
  labels: { estimate: true },
};
const FROM: FromThisDesign = {
  output_id: OUTPUT_ID,
  workspace_project_id: wsId(2704),
  rooms: [{ id: DESIGN_ID, title: 'Bedroom from photo' }],
  moodboards: [{ id: BOARD_ID, name: 'Bedroom moodboard: Japandi' }],
};

const ok = <T,>(data: T): WsResult<T> => ({ ok: true, data });
const miss = { ok: false as const, status: 404, code: 'NOT_FOUND', details: {} };
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
};
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (node: ReactNode) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{node}</SafeAreaProvider>);
const isDisabled = (id: string) =>
  (screen.getByTestId(id).props as { accessibilityState: { disabled?: boolean } })
    .accessibilityState.disabled;

beforeEach(() => jest.clearAllMocks());

describe('T2-7a: Plan this room in 3D in the More row', () => {
  const base = {
    actions: { save: 'save' as const, share: false, download: false, refine: true, moreLike: true },
    readOnly: false,
    review: undefined,
    saving: false,
    moreLike: { disabled: false, line: null },
    onSave: jest.fn(),
    onShare: jest.fn(),
    onDownload: jest.fn(),
    onRefine: jest.fn(),
    onMoreLike: jest.fn(),
    moodboard: { busy: false, onMake: jest.fn() },
  };

  it('sits next to Make the moodboard, two taps from the design', () => {
    const onOpen = jest.fn();
    render(<ResultActionRow {...base} plan3d={{ disabled: false, onOpen }} />);
    expect(screen.queryByTestId('ws-plan-3d')).toBeNull();
    fireEvent.press(screen.getByTestId('ws-more'));
    expect(screen.getByRole('button', { name: 'Plan this room in 3D' })).toBeTruthy();
    expect(screen.getByTestId('ws-make-moodboard')).toBeTruthy();
    fireEvent.press(screen.getByTestId('ws-plan-3d'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('is off with the reason until the room is read, and absent when the 3D room is off', () => {
    const onOpen = jest.fn();
    const { rerender } = render(
      <ResultActionRow
        {...base}
        plan3d={{ disabled: true, hint: t('ws.plan3d.read_first'), onOpen }}
      />,
    );
    fireEvent.press(screen.getByTestId('ws-more'));
    expect(isDisabled('ws-plan-3d')).toBe(true);
    expect(screen.getByTestId('ws-plan-3d-hint').props.children).toBe(t('ws.plan3d.read_first'));
    rerender(<ResultActionRow {...base} />);
    expect(screen.queryByTestId('ws-plan-3d')).toBeNull();
  });
});

describe('T2-7a: the sheet opens prefilled and sends the design', () => {
  function sheet(over: Partial<ApproximateRoomSheetProps> = {}) {
    const props: ApproximateRoomSheetProps = {
      reading: reading(),
      versionId: VERSION.id,
      roomGuess: 'bedroom',
      offline: false,
      create: jest.fn(() => Promise.resolve(ok(RESULT))),
      onOpenDesigner: jest.fn(),
      sourceOutputId: OUTPUT_ID,
      initialSizes: prefilledSizes({
        width_mm: 3600,
        depth_mm: 3000,
        ceiling_height_mm: 2900,
        on_site_confirmed: false,
      }),
      loadCheck: jest.fn(() => Promise.resolve(ok(CHECK))),
      ...over,
    };
    wrap(<ApproximateRoomSheet {...props} />);
    return props;
  }

  it('prefills the last typed sizes in metres, never from the reading', () => {
    expect(prefilledSizes(null)).toBeNull();
    sheet();
    expect(screen.getByTestId('scene-width').props.value).toBe('3.6');
    expect(screen.getByTestId('scene-depth').props.value).toBe('3');
    expect(screen.getByTestId('scene-height').props.value).toBe('2.9');
    expect(screen.getByTestId('scene-prefilled')).toBeTruthy();
    expect(isDisabled('scene-create')).toBe(false);
  });

  it('without sizes the fields are empty and the old intro shows for the plain entry', () => {
    sheet({ initialSizes: null, sourceOutputId: undefined });
    expect(screen.getByTestId('scene-width').props.value).toBe('');
    expect(screen.queryByTestId('scene-prefilled')).toBeNull();
    expect(screen.getAllByText(t('ws.scene.intro')).length).toBeGreaterThan(0);
  });

  it('sends source_output_id, then shows the pieces, the lines as estimates and the moodboard link', async () => {
    const spy = jest.spyOn(workspaceApi, 'fromDesign').mockResolvedValue(ok(FROM));
    const props = sheet();
    fireEvent.press(screen.getByTestId('scene-create'));
    await flush();
    const body = (props.create as jest.Mock<Promise<unknown>, [ApproximateSceneRequest]>).mock
      .calls[0]![0];
    expect(body.source_output_id).toBe(OUTPUT_ID);
    expect(body.dimensions).toEqual({ width_mm: 3600, depth_mm: 3000, ceiling_height_mm: 2900 });
    expect(props.loadCheck).toHaveBeenCalledWith(DESIGN_ID);
    expect(spy).toHaveBeenCalledWith({ design_project_id: DESIGN_ID });
    expect(screen.getByTestId('plan3d-piece-concept-0').props.children).toBe(
      'Low platform bed, estimated size',
    );
    expect(screen.getByTestId('plan3d-line-0').props.children).toBe(
      'Walkway from the door: reaches every piece, fine (estimate)',
    );
    expect(screen.getByTestId('plan3d-estimate-note')).toBeTruthy();
    // "From this design" lists the moodboard, not the room on screen.
    expect(screen.queryByTestId(`from-design-room-${DESIGN_ID}`)).toBeNull();
    fireEvent.press(screen.getByTestId(`from-design-board-${BOARD_ID}`));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/boards/[id]',
      params: { id: BOARD_ID },
    });
    spy.mockRestore();
  });

  it('the old request body (plain entry) carries no source_output_id', async () => {
    const props = sheet({ sourceOutputId: undefined });
    fireEvent.press(screen.getByTestId('scene-create'));
    await flush();
    const body = (props.create as jest.Mock<Promise<unknown>, [ApproximateSceneRequest]>).mock
      .calls[0]![0];
    expect(body).not.toHaveProperty('source_output_id');
  });
});

describe('T2-7c: clearance lines in plain words', () => {
  it('says the measured gap, fine or tight, and estimate; never a standard figure', () => {
    expect(clearanceText(line())).toBe('Beside the bed: about 600 mm, fine (estimate)');
    expect(clearanceText(line({ kind: 'bed_foot', estimate: false }))).toBe(
      'At the foot of the bed: about 600 mm, fine',
    );
    expect(
      clearanceText(
        line({ kind: 'front', category: 'wardrobe', measured_mm: 450, verdict: 'tight' }),
      ),
    ).toBe('In front of the wardrobe: about 450 mm, tight (estimate)');
    expect(clearanceText(line({ kind: 'bed_side', measured_mm: 2000, at_least: true }))).toBe(
      'Beside the bed: at least 2,000 mm, fine (estimate)',
    );
    expect(clearanceText(line({ kind: 'sofa_table', category: 'sofa', measured_mm: 400 }))).toBe(
      'Sofa to coffee table: about 400 mm, fine (estimate)',
    );
    expect(
      clearanceText(line({ kind: 'walkway', category: null, measured_mm: null, verdict: 'tight' })),
    ).toBe('Walkway from the door: no clear way in, tight (estimate)');
    expect(
      clearanceText(
        line({ kind: 'walkway', category: 'desk', measured_mm: null, verdict: 'tight' }),
      ),
    ).toBe('Walkway from the door: does not reach the desk, tight (estimate)');
    expect(pieceText(CHECK.pieces[1]!)).toBe(
      'Paper screens: not placed. Add it in the room designer.',
    );
  });

  it('the panel draws up to three lines and nothing when the route is missing', async () => {
    const { unmount } = wrap(<SceneCheckPanel load={() => Promise.resolve(ok(CHECK))} />);
    expect(screen.getByTestId('plan3d-check-loading')).toBeTruthy();
    await flush();
    expect(screen.getAllByTestId(/^plan3d-line-/)).toHaveLength(3);
    unmount();
    wrap(<SceneCheckPanel load={() => Promise.resolve(miss)} />);
    await flush();
    expect(screen.queryByTestId('plan3d-check')).toBeNull();
  });

  it('the T2-7 words hold no em dash and no digit', () => {
    for (const [k, v] of Object.entries(WS)) {
      if (!k.startsWith('ws.plan3d.')) continue;
      expect(v).not.toMatch(/\u2014/);
      expect(v.replace(/3D/g, '')).not.toMatch(/\d/);
    }
  });
});

describe('T2-7d: From this design', () => {
  it('on a moodboard lists the 3D room and opens it; nothing for an older server', async () => {
    const { unmount } = wrap(
      <FromThisDesignLinks
        by={{ board_id: BOARD_ID }}
        self={BOARD_ID}
        load={() => Promise.resolve(ok(FROM))}
      />,
    );
    await flush();
    expect(screen.queryByTestId(`from-design-board-${BOARD_ID}`)).toBeNull();
    expect(screen.getByText('3D room: Bedroom from photo')).toBeTruthy();
    fireEvent.press(screen.getByTestId(`from-design-room-${DESIGN_ID}`));
    expect(router.push).toHaveBeenCalledWith(`/design/${DESIGN_ID}`);
    unmount();
    wrap(
      <FromThisDesignLinks
        by={{ board_id: BOARD_ID }}
        self={BOARD_ID}
        load={() => Promise.resolve(miss)}
      />,
    );
    await flush();
    expect(screen.queryByTestId('from-this-design')).toBeNull();
  });

  it('draws nothing when the only item is the one on screen', async () => {
    wrap(
      <FromThisDesignLinks
        by={{ design_project_id: DESIGN_ID }}
        self={DESIGN_ID}
        load={() => Promise.resolve(ok({ ...FROM, moodboards: [] }))}
      />,
    );
    await flush();
    expect(screen.queryByTestId('from-this-design')).toBeNull();
  });
});
