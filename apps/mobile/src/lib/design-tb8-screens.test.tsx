import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  DesignSceneV2 as DesignSceneV2Schema,
  type DesignProject,
  type DesignScene,
  type DesignSceneV2,
} from '@tatva/contracts';
import {
  createBlankScene,
  measurement,
  objectFromLibrary,
  upgradeScene,
  validateScene,
} from '@tatva/design';
import type { ReactNode } from 'react';
import type { ReactTestRendererJSON } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { z } from 'zod';
import { DesignEditor } from '@/components/design/DesignEditor';
import { PlanView } from '@/components/design/PlanView';
import { RoomForm } from '@/components/design/RoomForm';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { createApiClient } from '@/lib/api/client';
import { designApi } from './design';

/**
 * TB8.3 (D-TB-55 to D-TB-65): scene v2 on the phone. The header on design calls, the L-shaped
 * room form, columns, beams and service points on the plan, dimension lines and their toggle,
 * select several with group and align (undoable), overrides with a reason, and the 409 and 422
 * banners. The API is mocked by path; the engine is the real one.
 */

type Opts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
const { ApiError } = jest.requireActual<typeof ApiModule>('@/lib/api');

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  Redirect: () => null,
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));

const ID = '00000000-0000-4000-8000-000000000981';
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (node: ReactNode) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{node}</ToastProvider>
    </SafeAreaProvider>,
  );
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
};
const layout = () =>
  fireEvent(screen.getByTestId('plan-view'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 420 } },
  });

/** Every string drawn in the tree, SVG text included. */
function drawnText(): string {
  const out: string[] = [];
  const walk = (n: ReactTestRendererJSON | ReactTestRendererJSON[] | string | null) => {
    if (!n) return;
    if (typeof n === 'string') return void out.push(n);
    if (Array.isArray(n)) return n.forEach(walk);
    const content = (n.props as { content?: unknown }).content;
    if (typeof content === 'string') out.push(content);
    (n.children ?? []).forEach(walk);
  };
  walk(screen.toJSON());
  return out.join(' | ');
}

const tape = (mm: number) => measurement(mm, 'tape', { onSite: true });

function bedroom(w = 3_600, d = 4_200): DesignScene {
  const s = createBlankScene({
    name: 'Our bedroom',
    roomType: 'bedroom',
    width: tape(w),
    depth: tape(d),
    ceilingHeight: tape(2_900),
  });
  s.room.openings = [
    {
      id: 'door-1',
      kind: 'door',
      wall: 'south',
      offset_mm: 2_300,
      width: tape(900),
      height_mm: 2_100,
      sill_mm: 0,
      swing: 'in_right',
    },
    {
      id: 'window-1',
      kind: 'window',
      wall: 'north',
      offset_mm: 1_000,
      width: tape(1_500),
      height_mm: 1_200,
      sill_mm: 900,
      swing: null,
    },
  ];
  return s;
}

function project(scene: DesignScene | DesignSceneV2, version = 1): DesignProject {
  return {
    id: ID,
    title: 'Our bedroom',
    room_type: 'bedroom',
    visibility: 'private',
    version,
    scene: scene as DesignScene,
    validation: validateScene(scene),
    attribution: null,
    created_at: '2026-11-06T08:00:00.000Z',
    updated_at: '2026-11-06T08:00:00.000Z',
  };
}

/** Saves answer with the saved scene, one version on. */
function echoSaves() {
  mockRequest.mockImplementation((_path, opts) => {
    const body = opts!.body as { base_version: number; scene: DesignSceneV2 };
    return Promise.resolve(project(body.scene, body.base_version + 1));
  });
}
const savedBodies = () =>
  mockRequest.mock.calls
    .filter(([p]) => p.endsWith('/scene'))
    .map(([, o]) => o!.body as { base_version: number; scene: DesignSceneV2 });

beforeEach(() => {
  mockRequest.mockReset();
});

describe('scene versions on the wire (D-TB-56)', () => {
  it('sends x-tatva-scene-versions 1,2 on a design call and the shared link', async () => {
    const fetchImpl = jest.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const client = createApiClient({
      baseUrl: 'https://api.test',
      getToken: () => Promise.resolve(null),
      appVersion: '0.3.0',
      platform: 'ios',
      fetchImpl,
    });
    const Ok = z.object({ ok: z.boolean() });
    await client.request(`/design/projects/${ID}`, { schema: Ok });
    await client.request(`/design/shared/${'a'.repeat(43)}`, { schema: Ok });
    for (const [, init] of fetchImpl.mock.calls as [string, RequestInit][]) {
      expect((init.headers as Record<string, string>)['x-tatva-scene-versions']).toBe('1,2');
    }
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('reads a v1 answer as v2 and saves v2 with unstamped overrides', async () => {
    mockRequest.mockResolvedValueOnce(project(bedroom()));
    const got = await designApi.get(ID);
    expect(got.scene?.schema_version).toBe(2);
    expect(got.scene?.room.notches).toEqual([]);
    echoSaves();
    const scene = {
      ...got.scene!,
      rule_overrides: [
        {
          rule_id: 'BED-01',
          values: { value_mm: 400 },
          reason: 'The wall side is only for making the bed',
          by_user_id: '00000000-0000-4000-8000-000000000999',
          at: '2026-11-06T08:00:00.000Z',
        },
      ],
    };
    await designApi.save(ID, 1, scene);
    const body = savedBodies()[0]!;
    expect(body.scene.schema_version).toBe(2);
    expect(body.scene.rule_overrides[0]).toMatchObject({ by_user_id: null, at: null });
  });
});

describe('DS-02 room shape (D-TB-59)', () => {
  it('an L-shaped room saves a v2 scene with the notch and the wall thickness', () => {
    const onSave = jest.fn<void, [DesignSceneV2]>();
    wrap(
      <RoomForm
        name="Our bedroom"
        roomType="bedroom"
        scene={null}
        saving={false}
        onSave={onSave}
      />,
    );
    fireEvent.changeText(screen.getByTestId('room-width'), '3600');
    fireEvent.changeText(screen.getByTestId('room-depth'), '4200');
    fireEvent.changeText(screen.getByTestId('room-height'), '2900');
    fireEvent.changeText(screen.getByTestId('door-offset'), '2300');
    fireEvent.changeText(screen.getByTestId('door-width'), '900');
    fireEvent.changeText(screen.getByTestId('window-offset'), '1000');
    fireEvent.changeText(screen.getByTestId('window-width'), '1500');
    fireEvent.changeText(screen.getByTestId('window-sill'), '900');
    expect(screen.queryByTestId('cut-width')).toBeNull();
    fireEvent.press(screen.getByText('L-shaped'));
    fireEvent.press(screen.getByText('Bottom left'));
    fireEvent.changeText(screen.getByTestId('cut-width'), '4 ft');
    fireEvent.changeText(screen.getByTestId('cut-depth'), '1000');
    fireEvent.changeText(screen.getByTestId('wall-thickness'), '230');
    fireEvent.press(screen.getByText('Save room'));
    const saved = onSave.mock.calls[0]![0];
    expect(saved.schema_version).toBe(2);
    expect(saved.room.shape).toBe('l_shape');
    expect(saved.room.notches).toHaveLength(1);
    expect(saved.room.notches[0]!.corner).toBe('sw');
    expect(saved.room.notches[0]!.width).toMatchObject({ value_mm: 1_219, state: 'site_verified' });
    expect(saved.room.notches[0]!.depth.value_mm).toBe(1_000);
    expect(saved.room.wall_thickness_mm).toBe(230);
    expect(DesignSceneV2Schema.safeParse(saved).success).toBe(true);
  });

  it('refuses a cut-out as wide as the room', () => {
    const onSave = jest.fn();
    wrap(<RoomForm name="R" roomType="bedroom" scene={null} saving={false} onSave={onSave} />);
    for (const [id, v] of [
      ['room-width', '3000'],
      ['room-depth', '4000'],
      ['room-height', '2900'],
      ['door-offset', '300'],
      ['door-width', '900'],
      ['window-offset', '1000'],
      ['window-width', '1000'],
      ['window-sill', '900'],
    ] as const) {
      fireEvent.changeText(screen.getByTestId(id), v);
    }
    fireEvent.press(screen.getByText('L-shaped'));
    fireEvent.changeText(screen.getByTestId('cut-width'), '3000');
    fireEvent.changeText(screen.getByTestId('cut-depth'), '1000');
    fireEvent.press(screen.getByText('Save room'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText('The cut-out must be narrower than the room')).toBeTruthy();
  });
});

function fitted(): DesignSceneV2 {
  const s = upgradeScene(bedroom());
  return {
    ...s,
    room: {
      ...s.room,
      shape: 'l_shape',
      notches: [{ corner: 'ne', width: tape(800), depth: tape(900) }],
      wall_thickness_mm: 230,
    },
    structure: [
      { id: 'col-1', kind: 'column', x_mm: 150, y_mm: 3_000, width: tape(300), depth: tape(300) },
      {
        id: 'beam-1',
        kind: 'beam',
        axis: 'x',
        offset_mm: 2_100,
        width_mm: 230,
        depth_below: tape(300),
      },
    ],
    services: [
      { id: 'sb-1', kind: 'switch_board', wall: 'west', position: tape(1_000), height_mm: 300 },
    ],
  };
}

describe('the plan on v2 (D-TB-55)', () => {
  it('draws the notch, a column, a beam, a service point and the wall band', () => {
    wrap(<PlanView scene={fitted()} report={null} />);
    layout();
    expect(screen.getByTestId('plan-notch-ne')).toBeTruthy();
    expect(screen.getByTestId('plan-column-col-1')).toBeTruthy();
    expect(screen.getByTestId('plan-beam-beam-1')).toBeTruthy();
    expect(screen.getByTestId('plan-service-sb-1')).toBeTruthy();
    expect(screen.getByTestId('plan-wall-band')).toBeTruthy();
    expect(drawnText()).toContain('SB');
  });
});

function twoTables(): DesignSceneV2 {
  const s = upgradeScene(bedroom());
  return {
    ...s,
    objects: [
      objectFromLibrary('side-table-round', 'a', 1_000, 1_000),
      objectFromLibrary('side-table-round', 'b', 2_000, 2_500),
    ],
  };
}

describe('DS-04 dimension lines (D-TB-63)', () => {
  it('shows the room sides, the selected piece distances, and hides with the toggle', () => {
    wrap(<DesignEditor project={project(twoTables())} onSaved={() => undefined} />);
    layout();
    expect(screen.getAllByTestId(/^plan-dim-side-/)).toHaveLength(4);
    expect(drawnText()).toContain('3,600 mm');
    expect(drawnText()).toContain('4,200 mm');
    expect(screen.queryByTestId('plan-dim-clear-left')).toBeNull();
    const a = twoTables().objects[0]!;
    fireEvent.press(screen.getAllByText(a.label)[0]!);
    for (const side of ['left', 'right', 'top', 'bottom'])
      expect(screen.getByTestId(`plan-dim-clear-${side}`)).toBeTruthy();
    expect(drawnText()).toContain(`${(1_000 - a.width_mm / 2).toLocaleString('en-IN')} mm`);
    fireEvent.press(screen.getByLabelText('Dimensions'));
    expect(screen.queryAllByTestId(/^plan-dim-/)).toHaveLength(0);
  });
});

describe('DS-04 select several, group and align (D-TB-64)', () => {
  it('aligns two pieces to the same left edge, and undo restores them', async () => {
    echoSaves();
    const scene = twoTables();
    wrap(<DesignEditor project={project(scene)} onSaved={() => undefined} />);
    fireEvent.press(screen.getByLabelText('Select several'));
    const label = scene.objects[0]!.label;
    fireEvent.press(screen.getAllByText(label)[0]!);
    fireEvent.press(screen.getAllByText(label)[1]!);
    expect(screen.getByTestId('multi-count')).toHaveTextContent('2 selected');
    fireEvent.press(screen.getByLabelText('Align left edges'));
    fireEvent.press(screen.getByText('Save'));
    await flush();
    const aligned = savedBodies()[0]!.scene.objects;
    expect(aligned.map((o) => o.x_mm)).toEqual([1_000, 1_000]);
    expect(aligned.map((o) => o.y_mm)).toEqual([1_000, 2_500]);

    fireEvent.press(screen.getByText('Undo'));
    fireEvent.press(screen.getByText('Save'));
    await flush();
    expect(savedBodies()[1]!.scene.objects.map((o) => o.x_mm)).toEqual([1_000, 2_000]);
  });

  it('groups two pieces; moving one then moves both', async () => {
    echoSaves();
    const scene = twoTables();
    wrap(<DesignEditor project={project(scene)} onSaved={() => undefined} />);
    fireEvent.press(screen.getByLabelText('Select several'));
    const label = scene.objects[0]!.label;
    fireEvent.press(screen.getAllByText(label)[0]!);
    fireEvent.press(screen.getAllByText(label)[1]!);
    expect(screen.queryByLabelText('Ungroup the selected pieces')).toBeNull();
    fireEvent.press(screen.getByLabelText('Group the selected pieces'));
    expect(screen.getByLabelText('Ungroup the selected pieces')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Select several'));
    fireEvent.press(screen.getAllByText(label)[0]!);
    expect(screen.getByTestId('group-note')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Move right 50 mm'));
    fireEvent.press(screen.getByText('Save'));
    await flush();
    const moved = savedBodies()[0]!.scene.objects;
    expect(moved.map((o) => o.x_mm)).toEqual([1_050, 2_050]);
    expect(new Set(moved.map((o) => o.group_id)).size).toBe(1);
    expect(moved[0]!.group_id).not.toBeNull();
  });
});

describe('DS-04 columns, beams and points (D-TB-55)', () => {
  it('adds a column at a free corner, edits it in feet and removes it', async () => {
    echoSaves();
    wrap(<DesignEditor project={project(twoTables())} onSaved={() => undefined} />);
    fireEvent.press(screen.getByLabelText('Column'));
    expect(screen.getByTestId('structure-inspector')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('column-width'), '1 ft 6 in');
    fireEvent(screen.getByTestId('column-width'), 'submitEditing');
    fireEvent.press(screen.getByLabelText('Beam'));
    fireEvent.press(screen.getByLabelText('Switch board'));
    fireEvent.press(screen.getByText('Save'));
    await flush();
    const saved = savedBodies()[0]!.scene;
    expect(saved.structure).toEqual([
      expect.objectContaining({ id: 'column-1', kind: 'column', x_mm: 150, y_mm: 150 }),
      expect.objectContaining({
        id: 'beam-1',
        kind: 'beam',
        axis: 'x',
        offset_mm: 2_100,
        width_mm: 230,
      }),
    ]);
    expect(saved.structure[0]).toMatchObject({
      width: { value_mm: 457, state: 'site_verified' },
    });
    expect(saved.services).toEqual([
      expect.objectContaining({ kind: 'switch_board', wall: 'north', height_mm: 1_200 }),
    ]);
    expect(saved.services[0]!.position.value_mm).toBe(600);
    fireEvent.press(screen.getByLabelText('Remove switch board'));
    expect(screen.queryByTestId('structure-inspector')).toBeNull();
  });
});

describe('DS-04 overrides with a reason (D-TB-61)', () => {
  const bedAt400 = () => ({
    ...upgradeScene(bedroom()),
    objects: [objectFromLibrary('bed-queen-panel', 'bed-1', 1_210, 1_050)],
  });

  it('asks for a reason, adds the override, lists it and saves it unstamped', async () => {
    echoSaves();
    wrap(<DesignEditor project={project(bedAt400())} onSaved={() => undefined} />);
    expect(screen.getByTestId('finding-BED-01')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Change this value for this project: BED-01'));
    expect(screen.getByTestId('override-current')).toHaveTextContent('Asked now: 600 mm');
    fireEvent.changeText(screen.getByTestId('override-value'), '400');
    fireEvent.changeText(screen.getByTestId('override-reason'), 'too short');
    fireEvent.press(screen.getByText('Use this value'));
    expect(screen.getByText('Give a reason of at least 10 characters')).toBeTruthy();
    fireEvent.changeText(
      screen.getByTestId('override-reason'),
      'The wall side is only for making the bed',
    );
    fireEvent.press(screen.getByText('Use this value'));
    expect(screen.queryByTestId('override-sheet')).toBeNull();
    expect(screen.queryByTestId('finding-BED-01')).toBeNull();
    expect(screen.getByTestId('override-BED-01')).toHaveTextContent(
      /BED-01 Bed side access: 400 mm/,
    );
    expect(screen.getByText('Reason: The wall side is only for making the bed')).toBeTruthy();
    fireEvent.press(screen.getByText('Save'));
    await flush();
    expect(savedBodies()[0]!.scene.rule_overrides).toEqual([
      {
        rule_id: 'BED-01',
        values: { value_mm: 400 },
        reason: 'The wall side is only for making the bed',
        by_user_id: null,
        at: null,
      },
    ]);
    fireEvent.press(screen.getByLabelText('Remove the change to BED-01'));
    expect(screen.queryByTestId('overrides')).toBeNull();
    expect(screen.getByTestId('finding-BED-01')).toBeTruthy();
  });

  it('a regulation finding has no change action', () => {
    wrap(
      <DesignEditor
        project={project(upgradeScene(bedroom(2_300, 3_800)))}
        onSaved={() => undefined}
      />,
    );
    expect(screen.getAllByTestId('finding-RM-01').length).toBeGreaterThan(0);
    expect(screen.queryByLabelText('Change this value for this project: RM-01')).toBeNull();
  });
});

describe('DS-04 save errors (D-TB-57, D-TB-61)', () => {
  it('explains a newer scene (409) and refused overrides (422)', async () => {
    mockRequest.mockRejectedValueOnce(new ApiError('DESIGN_SCENE_NEWER', 409, 'req'));
    wrap(<DesignEditor project={project(twoTables())} onSaved={() => undefined} />);
    fireEvent.press(screen.getByText('Cove light'));
    fireEvent.press(screen.getByText('Save'));
    await flush();
    expect(
      screen.getByText(
        'This design was changed in a newer version of the app. Update the app to edit it.',
      ),
    ).toBeTruthy();
    mockRequest.mockRejectedValueOnce(
      new ApiError('DESIGN_OVERRIDE_NOT_ALLOWED', 422, 'req', { rule_ids: ['RM-01', 'GEO-01'] }),
    );
    fireEvent.press(screen.getByText('Save'));
    await flush();
    expect(
      screen.getByText('These checks cannot be changed for a project: RM-01, GEO-01.'),
    ).toBeTruthy();
  });
});
