import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  RoomReadingV3 as RoomReadingV3Schema,
  type ApproximateSceneRequest,
  type ApproximateSceneResult,
  type RoomReadingV3,
  type WorkspaceReading,
} from '@tatva/contracts';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { wsId, wsProject, wsVersion } from '@/lib/testing/workspace-fixtures';
import type { WsResult } from '@/lib/workspace';
import {
  ApproximateRoomEntry,
  ApproximateRoomSheet,
  type ApproximateRoomSheetProps,
} from './ApproximateRoomSheet';
import { defaultWall, sceneFailureText, sizeIn, sizeIssue, typedMm } from './approximate-model';
import { t } from './workspace-copy';

// ARD 11 (prompt 11 E "Frontend app" 1, G, I.5): "Make an approximate room" on the phone. Every
// reading, size and id below is a TEST FIXTURE, not AI output and not a product figure.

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
const DESIGN_ID = wsId(1101);
const RESULT: ApproximateSceneResult = {
  design_project_id: DESIGN_ID,
  readiness: 'concept_only',
  placed: ['furniture-0'],
  not_placed: ['furniture-1'],
  labels: { approximate: true },
};

const ok = <T,>(data: T): WsResult<T> => ({ ok: true, data });
const isDisabled = (id: string) =>
  (screen.getByTestId(id).props as { accessibilityState: { disabled?: boolean } })
    .accessibilityState.disabled;
const checked = (id: string) =>
  (screen.getByTestId(id).props as { accessibilityState: { checked?: boolean } }).accessibilityState
    .checked;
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

function sheet(over: Partial<ApproximateRoomSheetProps> = {}) {
  const props: ApproximateRoomSheetProps = {
    reading: reading(),
    versionId: VERSION.id,
    roomGuess: 'bedroom',
    offline: false,
    create: jest.fn(() => Promise.resolve(ok(RESULT))),
    onOpenDesigner: jest.fn(),
    ...over,
  };
  wrap(<ApproximateRoomSheet {...props} />);
  return props;
}

function typeSizes(w: string, d: string, h: string) {
  fireEvent.changeText(screen.getByTestId('scene-width'), w);
  fireEvent.changeText(screen.getByTestId('scene-depth'), d);
  fireEvent.changeText(screen.getByTestId('scene-height'), h);
}

beforeEach(() => jest.clearAllMocks());

describe('unit conversion (model)', () => {
  it('turns typed sizes into whole millimetres', () => {
    expect(typedMm('m', { main: '3.6', inches: '' })).toBe(3600);
    expect(typedMm('m', { main: '3,6', inches: '' })).toBe(3600);
    expect(typedMm('cm', { main: '360', inches: '' })).toBe(3600);
    expect(typedMm('cm', { main: '290.04', inches: '' })).toBe(2900);
    // 11 ft 10 in = 142 in x 25.4 = 3606.8, rounded.
    expect(typedMm('ft_in', { main: '11', inches: '10' })).toBe(3607);
    expect(typedMm('ft_in', { main: '10', inches: '' })).toBe(3048);
    expect(typedMm('m', { main: '', inches: '' })).toBeNull();
    expect(typedMm('m', { main: 'abc', inches: '' })).toBeNull();
    expect(typedMm('m', { main: '-3', inches: '' })).toBeNull();
  });

  it('writes a size back in another unit, and checks the sanity bounds', () => {
    expect(sizeIn('cm', 3600)).toEqual({ main: '360', inches: '' });
    expect(sizeIn('m', 2900)).toEqual({ main: '2.9', inches: '' });
    expect(sizeIn('ft_in', 3048)).toEqual({ main: '10', inches: '0' });
    expect(sizeIssue({ width: 3600, depth: null, height: 2900 })).toBe('missing');
    expect(sizeIssue({ width: 3600, depth: 3000, height: 1500 })).toBe('range');
    expect(sizeIssue({ width: 25_000, depth: 3000, height: 2900 })).toBe('range');
    expect(sizeIssue({ width: 3600, depth: 3000, height: 2900 })).toBeNull();
  });

  it('defaults opening walls from the camera wall; unclear is not in the room', () => {
    expect(defaultWall('back', 'north')).toBe('north');
    expect(defaultWall('left', 'north')).toBe('west');
    expect(defaultWall('right', 'north')).toBe('east');
    expect(defaultWall('front', 'north')).toBe('south');
    expect(defaultWall('back', 'east')).toBe('east');
    expect(defaultWall('unclear', 'north')).toBe('not_in_room');
  });

  it('says why a create failed', () => {
    const f = (status: number, reason?: string) => ({
      ok: false as const,
      status,
      code: status === 422 ? 'WORKSPACE_SCENE_INVALID' : 'X',
      details: reason ? { reason } : {},
    });
    expect(sceneFailureText(f(422, 'analysis_required'))).toBe(t('ws.scene.read_first'));
    expect(sceneFailureText(f(422, 'dimensions_required'))).toBe(t('ws.scene.sizes_needed'));
    expect(sceneFailureText(f(422, 'dimensions_out_of_range'))).toBe(t('ws.scene.sizes_check'));
    expect(sceneFailureText(f(422, 'wall_assignment_invalid'))).toBe(
      t('ws.scene.openings_overlap'),
    );
    expect(sceneFailureText(f(422, 'could_not_build'))).toBe(t('ws.scene.could_not_build'));
    expect(sceneFailureText(f(429))).toBe(t('ws.err.rate_limited'));
    expect(sceneFailureText(f(404))).toBe(t('ws.err.not_found'));
    expect(sceneFailureText(f(0))).toBe(t('ws.err.network'));
  });
});

describe('ApproximateRoomSheet', () => {
  it('keeps Create off with the reason until all three sizes are typed and in range', () => {
    sheet();
    expect(isDisabled('scene-create')).toBe(true);
    expect(screen.getByText(t('ws.scene.sizes_needed'))).toBeTruthy();
    typeSizes('3.6', '3', '1.5');
    expect(screen.getByTestId('scene-width-mm')).toHaveTextContent('= 3600 mm');
    expect(screen.getByText(t('ws.scene.sizes_check'))).toBeTruthy();
    expect(isDisabled('scene-create')).toBe(true);
    fireEvent.changeText(screen.getByTestId('scene-height'), '2.9');
    expect(isDisabled('scene-create')).toBe(false);
  });

  it('offers feet and inches and shows the rounded millimetres', () => {
    sheet();
    fireEvent.press(screen.getByTestId('scene-unit-ft_in'));
    fireEvent.changeText(screen.getByTestId('scene-width'), '11');
    fireEvent.changeText(screen.getByTestId('scene-width-in'), '10');
    expect(screen.getByTestId('scene-width-mm')).toHaveTextContent('= 3607 mm');
    expect(screen.getByTestId('scene-width').props.keyboardType).toBe('decimal-pad');
    // Switching back keeps the size.
    fireEvent.press(screen.getByTestId('scene-unit-cm'));
    expect(screen.getByTestId('scene-width').props.value).toBe('360.7');
  });

  it('keeps Create off while offline', () => {
    sheet({ offline: true });
    typeSizes('3.6', '3', '2.9');
    expect(isDisabled('scene-create')).toBe(true);
    expect(screen.getByText(t('ws.scene.offline'))).toBeTruthy();
  });

  it('puts openings on walls from the camera wall, and follows a camera change', () => {
    sheet();
    expect(checked('scene-camera-north')).toBe(true);
    expect(checked('scene-opening-window-0-north')).toBe(true);
    expect(checked('scene-opening-door-0-west')).toBe(true);
    expect(checked('scene-opening-window-1-not_in_room')).toBe(true);
    const include = screen.getByLabelText('Include Window 2').props as {
      accessibilityState: { checked?: boolean };
    };
    expect(include.accessibilityState.checked).toBe(false);
    fireEvent.press(screen.getByTestId('scene-camera-east'));
    expect(checked('scene-opening-window-0-east')).toBe(true);
    expect(checked('scene-opening-door-0-north')).toBe(true);
  });

  it('sends the typed sizes, walls, includes and furniture, then shows the result', async () => {
    const props = sheet();
    fireEvent.press(screen.getByLabelText('Living room'));
    fireEvent.changeText(screen.getByTestId('scene-name'), '  My room  ');
    fireEvent.press(screen.getByTestId('scene-unit-cm'));
    typeSizes('360', '300', '290');
    fireEvent.press(screen.getByTestId('scene-opening-door-0-south'));
    fireEvent.press(screen.getByLabelText('Wardrobe'));
    fireEvent.press(screen.getByTestId('scene-create'));
    await flush();
    const body: ApproximateSceneRequest = {
      source_version_id: VERSION.id,
      room_type: 'living',
      name: 'My room',
      dimensions: { width_mm: 3600, depth_mm: 3000, ceiling_height_mm: 2900 },
      entered_unit: 'cm',
      camera_wall: 'north',
      openings: [
        { analysis_ref: 'window-0', wall: 'north', include: true },
        { analysis_ref: 'window-1', wall: 'not_in_room', include: false },
        { analysis_ref: 'door-0', wall: 'south', include: true },
      ],
      furniture: [
        { analysis_ref: 'furniture-0', include: true },
        { analysis_ref: 'furniture-1', include: false },
      ],
      on_site_confirmed: false,
    };
    expect(props.create).toHaveBeenCalledWith(body);

    expect(screen.getByTestId('scene-result')).toBeTruthy();
    expect(screen.getByTestId('scene-badge')).toHaveTextContent('Approximate layout from a photo');
    expect(screen.getByText(t('ws.scene.created'))).toBeTruthy();
    expect(screen.getByText('Width: 360 cm, estimated')).toBeTruthy();
    expect(screen.getByTestId('scene-placed-furniture-0')).toHaveTextContent('bed');
    expect(screen.getByTestId('scene-not-placed-furniture-1')).toHaveTextContent(
      'We saw a wardrobe but could not fit our demo wardrobe. Add one in the room designer.',
    );
    fireEvent.press(screen.getByTestId('scene-open-designer'));
    expect(props.onOpenDesigner).toHaveBeenCalledWith(DESIGN_ID);
  });

  it('sends the on-site flag only when switched on, and the default name', async () => {
    const props = sheet();
    typeSizes('3.6', '3', '2.9');
    fireEvent.press(screen.getByLabelText(t('ws.scene.on_site')));
    fireEvent.press(screen.getByTestId('scene-create'));
    await flush();
    const calls = (props.create as jest.Mock).mock.calls as [ApproximateSceneRequest][];
    const body = calls[0]![0];
    expect(body.on_site_confirmed).toBe(true);
    expect(body.name).toBe('Bedroom from photo');
    expect(body.entered_unit).toBe('m');
    expect(screen.queryByText(/estimated/)).toBeNull();
  });

  it('shows the reason when the server says no, and keeps the form', async () => {
    sheet({
      create: jest.fn(() =>
        Promise.resolve({
          ok: false as const,
          status: 422,
          code: 'WORKSPACE_SCENE_INVALID',
          details: { reason: 'wall_assignment_invalid', analysis_ref: 'door-0' },
        }),
      ),
    });
    typeSizes('3.6', '3', '2.9');
    fireEvent.press(screen.getByTestId('scene-create'));
    await flush();
    expect(screen.getByText(t('ws.scene.failed'))).toBeTruthy();
    expect(screen.getByText(t('ws.scene.openings_overlap'))).toBeTruthy();
    expect(screen.getByTestId('scene-form')).toBeTruthy();
  });

  it('never says scan, exact or measured from your photo', () => {
    sheet();
    const all = JSON.stringify(screen.toJSON());
    expect(all).not.toMatch(/3D scan|exact|measured from your photo|editable 3D/i);
  });
});

describe('ApproximateRoomEntry', () => {
  const done: WorkspaceReading = {
    run_id: wsId(300),
    status: 'done',
    version: 3,
    prompt_version: 'p3',
    v3: reading(),
    findings: null,
    edits: {},
    summary: [],
    provenance: null,
    refusal: null,
    error_code: null,
    use_returned: false,
    can_retry: false,
  };

  it('is hidden while the scene feature is off', () => {
    wrap(
      <ApproximateRoomEntry
        project={wsProject({ reading: done, versions: [VERSION] })}
        offline={false}
        create={jest.fn()}
      />,
    );
    expect(screen.queryByTestId('scene-entry')).toBeNull();
  });

  it('says "Read the room first" without a done reading', () => {
    wrap(
      <ApproximateRoomEntry
        project={wsProject({ scene_state: 'on', versions: [VERSION] })}
        offline={false}
        create={jest.fn()}
      />,
    );
    expect(isDisabled('scene-entry')).toBe(true);
    expect(screen.getByTestId('scene-read-first')).toHaveTextContent('Read the room first');
  });

  it('is ready with a done reading before any version exists', () => {
    wrap(
      <ApproximateRoomEntry
        project={wsProject({
          scene_state: 'on',
          reading: done,
          versions: [],
          current_version_id: null,
        })}
        offline={false}
        create={jest.fn()}
      />,
    );
    expect(isDisabled('scene-entry')).toBe(false);
  });

  it('lists the rooms made with the badge, and opens the room designer', async () => {
    const create = jest.fn(() => Promise.resolve(ok(RESULT)));
    wrap(
      <ApproximateRoomEntry
        project={wsProject({
          scene_state: 'on',
          reading: done,
          versions: [VERSION],
          current_version_id: VERSION.id,
          scene_projects: [
            {
              id: wsId(1100),
              title: 'Bedroom from photo',
              created_at: '2026-11-25T08:00:00.000Z',
              readiness: 'concept_only',
            },
          ],
        })}
        offline={false}
        create={create}
      />,
    );
    expect(screen.getByTestId(`scene-project-${wsId(1100)}`)).toHaveTextContent(
      /Bedroom from photo.*Approximate layout from a photo/,
    );
    fireEvent.press(screen.getByTestId(`scene-project-${wsId(1100)}`));
    expect(router.push).toHaveBeenCalledWith(`/design/${wsId(1100)}`);

    fireEvent.press(screen.getByTestId('scene-entry'));
    typeSizes('3.6', '3', '2.9');
    fireEvent.press(screen.getByTestId('scene-create'));
    await flush();
    expect(create).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByTestId('scene-open-designer'));
    expect(router.push).toHaveBeenLastCalledWith(`/design/${DESIGN_ID}`);
  });
});
