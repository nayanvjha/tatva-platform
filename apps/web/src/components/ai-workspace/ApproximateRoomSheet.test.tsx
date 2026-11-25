// @vitest-environment jsdom
import {
  ApproximateSceneRequest,
  deriveRoomFindings,
  summariseRoomReading,
  type ApproximateSceneResult,
  type RoomReadingV3,
  type WorkspaceProject,
  type WorkspaceReading,
} from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApproximateRoomPanel, type SceneClient } from './ApproximateRoomSheet';
import {
  emptySizes,
  sceneEntry,
  sceneFailure,
  sizeMm,
  sizesIssue,
  typedSize,
} from './approximate-room-model';
import { WS, t } from './workspace-copy';

/**
 * ARD 11: "Make an approximate room" on the web. The reading is a TEST FIXTURE shaped like the
 * API's `WorkspaceReading` (the prompt's worked example: a window at 0.7 on the wall the camera
 * faces, a door at 0.1 on the left wall, a bed and a wardrobe); nothing here is real AI output.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const conf = (level: 'high' | 'medium' | 'low', score: number) => ({ level, score });
const V3: RoomReadingV3 = {
  room_type_guess: 'bedroom',
  space_impression: 'medium',
  walls: [],
  windows: [
    {
      kind: 'window',
      wall: 'back',
      horizontal: 'right',
      box: [0.6, 0.2, 0.8, 0.5],
      covering: null,
      confidence: conf('high', 0.8),
    },
  ],
  doors: [
    {
      kind: 'door',
      wall: 'left',
      horizontal: 'left',
      box: [0.05, 0.1, 0.15, 0.9],
      covering: null,
      confidence: conf('medium', 0.5),
    },
    {
      kind: 'door',
      wall: 'unclear',
      horizontal: 'centre',
      box: null,
      covering: null,
      confidence: conf('low', 0.2),
    },
  ],
  ceiling: { type: 'flat', finish: null, fixtures: [], confidence: conf('medium', 0.5) },
  floor: { material: null, finish: 'matte', pattern: null, confidence: conf('high', 0.7) },
  features: [],
  furniture: [
    {
      category: 'bed',
      material: null,
      condition: 'good',
      box: null,
      confidence: conf('high', 0.9),
    },
    {
      category: 'wardrobe',
      material: null,
      condition: 'good',
      box: null,
      confidence: conf('high', 0.9),
    },
  ],
  materials: [],
  lighting: {
    sources: [],
    natural_light_direction: 'from_left',
    time_of_day_guess: 'day',
    confidence: conf('high', 0.8),
  },
  camera: {
    height: 'eye_level',
    lens: 'wide',
    position: 'corner',
    horizon_y: 0.46,
    confidence: conf('medium', 0.6),
  },
  occlusions: [],
  relationships: [],
  field_confidence: {
    room_type: conf('high', 0.9),
    walls: conf('high', 0.8),
    openings: conf('high', 0.75),
    ceiling: conf('medium', 0.5),
    floor: conf('high', 0.78),
    furniture: conf('high', 0.85),
    lighting: conf('high', 0.8),
    camera: conf('medium', 0.6),
  },
  uncertainty_notes: ['The room looks 3 m wide'],
  extensions: { segmentation: null, depth: null },
};

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const reading = (over: Partial<WorkspaceReading> = {}): WorkspaceReading => ({
  run_id: ID(9),
  status: 'done',
  version: 3,
  prompt_version: 'p3',
  v3: V3,
  findings: deriveRoomFindings(V3),
  edits: {},
  summary: summariseRoomReading(V3),
  provenance: null,
  refusal: null,
  error_code: null,
  use_returned: false,
  can_retry: false,
  ...over,
});

const project = (over: Partial<WorkspaceProject> = {}): WorkspaceProject =>
  ({
    id: ID(1),
    room_type: 'auto',
    current_version_id: ID(3),
    versions: [
      { id: ID(2), kind: 'original' },
      { id: ID(3), kind: 'ai_redesign' },
    ],
    reading: reading(),
    scene_state: 'on',
    scene_projects: [],
    ...over,
  }) as unknown as WorkspaceProject;

const RESULT: ApproximateSceneResult = {
  design_project_id: ID(50),
  readiness: 'concept_only',
  placed: ['window-0', 'door-0', 'furniture-0'],
  not_placed: ['furniture-1'],
  labels: { approximate: true },
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function client(
  answer: Awaited<ReturnType<SceneClient['create']>> = {
    ok: true,
    status: 201,
    data: RESULT,
  },
): SceneClient & { create: ReturnType<typeof vi.fn>; preview: ReturnType<typeof vi.fn> } {
  return {
    create: vi.fn().mockResolvedValue(answer),
    preview: vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        scene: {
          room: {
            width: { value_mm: 3600 },
            depth: { value_mm: 3000 },
            openings: [
              { kind: 'window', wall: 'north', offset_mm: 1920, width: { value_mm: 1200 } },
              { kind: 'door', wall: 'west', offset_mm: 2000, width: { value_mm: 900 } },
            ],
          },
          objects: [
            {
              label: 'Bed',
              x_mm: 1800,
              y_mm: 1500,
              width_mm: 1600,
              depth_mm: 2000,
              rotation_deg: 0,
            },
          ],
        },
      },
    }),
  };
}

function render(p: WorkspaceProject = project(), c = client(), online = true) {
  const onCreated = vi.fn();
  act(() =>
    root.render(
      <ApproximateRoomPanel project={p} online={online} onCreated={onCreated} client={c} />,
    ),
  );
  return { c, onCreated };
}
const text = () => host.textContent ?? '';
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === name);
const byLabel = (name: string) =>
  [...host.querySelectorAll('label')].find((l) => l.textContent === name);
const inputFor = (name: string) =>
  document.getElementById(byLabel(name)!.htmlFor) as HTMLInputElement;
const checkbox = (name: string) =>
  [...host.querySelectorAll('label')]
    .find((l) => l.textContent === name)!
    .querySelector('input') as HTMLInputElement;
const radio = (name: string) =>
  [...host.querySelectorAll('[role="radio"]')].find((b) => b.textContent === name)!;
function type(el: HTMLInputElement, value: string) {
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const click = (el: Element) => act(() => (el as HTMLElement).click());
const open = () => click(button(t('ws.scene.entry'))!);
const createButton = () => host.querySelector('[data-scene-create]') as HTMLButtonElement;
function typeSizes(w: string, d: string, h: string) {
  type(inputFor('Width (m)'), w);
  type(inputFor('Depth (m)'), d);
  type(inputFor('Ceiling height (m)'), h);
}
async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('approximate room model', () => {
  it('converts every unit to whole millimetres, rounded', () => {
    expect(sizeMm('m', { main: '3.6', inches: '' })).toBe(3600);
    expect(sizeMm('m', { main: '3,6004', inches: '' })).toBe(3600);
    expect(sizeMm('cm', { main: '295.55', inches: '' })).toBe(2956);
    expect(sizeMm('ft_in', { main: '11', inches: '10' })).toBe(3607);
    expect(sizeMm('ft_in', { main: '9', inches: '' })).toBe(2743);
    expect(sizeMm('ft_in', { main: '9', inches: '12' })).toBeNull();
    expect(sizeMm('m', { main: 'three', inches: '' })).toBeNull();
    expect(typedSize('ft_in', { main: '11', inches: '10' })).toBe('11 ft 10 in');
  });
  it('needs all three sizes, inside the input bounds', () => {
    const s = emptySizes();
    expect(sizesIssue('m', s)).toBe('sizes_needed');
    s.width.main = '3.6';
    s.depth.main = '3';
    s.height.main = '2.9';
    expect(sizesIssue('m', s)).toBeNull();
    s.width.main = '36';
    expect(sizesIssue('m', s)).toBe('sizes_check');
    s.width.main = '3.6';
    s.height.main = '2';
    expect(sizesIssue('m', s)).toBe('sizes_check');
  });
  it('the entry follows scene_state and the reading', () => {
    expect(sceneEntry(project({ scene_state: undefined }))).toBe('hidden');
    expect(sceneEntry(project({ scene_state: 'off' }))).toBe('hidden');
    expect(sceneEntry(project({ reading: null }))).toBe('read_first');
    expect(sceneEntry(project({ reading: reading({ status: 'running' }) }))).toBe('read_first');
    expect(sceneEntry(project({ reading: reading({ v3: null, version: 2 }) }))).toBe('read_first');
    expect(sceneEntry(project())).toBe('ready');
  });
  it('maps every 422 reason and the other answers to copy', () => {
    const r = (status: number, code: string, details: Record<string, unknown> = {}) =>
      sceneFailure({ status, code, details }).key;
    const bad = (reason: string, extra = {}) =>
      r(422, 'WORKSPACE_SCENE_INVALID', { reason, ...extra });
    expect(bad('analysis_required')).toBe('ws.scene.read_first');
    expect(bad('dimensions_required')).toBe('ws.scene.sizes_needed');
    expect(bad('dimensions_out_of_range')).toBe('ws.scene.sizes_check');
    expect(bad('wall_assignment_invalid')).toBe('ws.scene.openings_overlap');
    expect(bad('could_not_build', { issues: ['x'] })).toBe('ws.scene.could_not_build');
    expect(
      sceneFailure({
        status: 422,
        code: 'WORKSPACE_SCENE_INVALID',
        details: { reason: 'wall_assignment_invalid', analysis_ref: 'door-0' },
      }).ref,
    ).toBe('door-0');
    expect(r(404, 'NOT_FOUND')).toBe('ws.err.not_found');
    expect(r(429, 'RATE_LIMITED')).toBe('ws.err.rate_limited');
    expect(r(0, 'NETWORK')).toBe('ws.err.network');
  });
  it('the copy never claims a scan, an exact size or a measured photo', () => {
    const all = Object.entries(WS)
      .filter(([k]) => k.startsWith('ws.scene.'))
      .map(([, v]) => v)
      .join('\n');
    expect(all).not.toMatch(/3D scan|exact|measured from your photo|editable 3D/i);
    expect(all).not.toMatch(new RegExp(String.fromCharCode(0x2014)));
  });
});

describe('ApproximateRoomPanel (web)', () => {
  it('is hidden while the feature is off, and asks for a reading first', () => {
    render(project({ scene_state: 'off' }));
    expect(host.querySelector('[data-scene]')).toBeNull();
    render(project({ reading: null }));
    const entry = button(t('ws.scene.entry'))!;
    expect(entry.getAttribute('aria-disabled')).toBe('true');
    expect(text()).toContain('Read the room first');
  });

  it('shows the rounded millimetres for each unit, feet with inches', () => {
    render();
    open();
    type(inputFor('Width (m)'), '3.6004');
    expect(text()).toContain('= 3600 mm');
    click(radio('cm'));
    type(inputFor('Width (cm)'), '295.55');
    expect(text()).toContain('= 2956 mm');
    click(radio('ft and in'));
    type(inputFor('Width in feet'), '11');
    type(inputFor('Width in inches'), '10');
    expect(text()).toContain('= 3607 mm');
  });

  it('Create is disabled with the reason: sizes missing, then out of range', () => {
    const { c } = render();
    open();
    expect(createButton().getAttribute('aria-disabled')).toBe('true');
    expect(host.querySelector('[data-scene-reason]')!.textContent).toBe(t('ws.scene.sizes_needed'));
    typeSizes('36', '3', '2.9');
    expect(host.querySelector('[data-scene-reason]')!.textContent).toBe(t('ws.scene.sizes_check'));
    click(createButton());
    expect(c.create).not.toHaveBeenCalled();
    typeSizes('3.6', '3', '2.9');
    expect(createButton().getAttribute('aria-disabled')).toBeNull();
    expect(host.querySelector('[data-scene-reason]')).toBeNull();
  });

  it('defaults the walls from the reading and the camera wall; unclear is not in the room', () => {
    render();
    open();
    const wallOf = (ref: string) =>
      (host.querySelector(`[data-ref="${ref}"] select`) as HTMLSelectElement).value;
    expect(wallOf('window-0')).toBe('north');
    expect(wallOf('door-0')).toBe('west');
    expect(wallOf('door-1')).toBe('not_in_room');
    // Facing the right wall (east): the far wall is east, the left wall north.
    click(host.querySelector('[data-wall="east"]')!);
    expect(wallOf('window-0')).toBe('east');
    expect(wallOf('door-0')).toBe('north');
    // Furniture is all ticked; on site is off.
    const boxes = [...host.querySelectorAll('[data-scene-furniture] input')] as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([true, true]);
    expect(checkbox(t('ws.scene.on_site')).checked).toBe(false);
  });

  it('sends the request body the route expects (sizes typed only, never from the reading)', async () => {
    const { c, onCreated } = render();
    open();
    typeSizes('3.6', '3', '2.9');
    // Leave the wardrobe out (the worked example).
    click(checkbox('Wardrobe'));
    click(createButton());
    await flush();
    expect(c.create).toHaveBeenCalledTimes(1);
    const [id, body] = c.create.mock.calls[0]! as [string, unknown];
    expect(id).toBe(ID(1));
    expect(ApproximateSceneRequest.safeParse(body).success).toBe(true);
    expect(body).toEqual({
      source_version_id: ID(2),
      room_type: 'bedroom',
      name: 'Bedroom from photo',
      dimensions: { width_mm: 3600, depth_mm: 3000, ceiling_height_mm: 2900 },
      entered_unit: 'm',
      camera_wall: 'north',
      openings: [
        { analysis_ref: 'window-0', wall: 'north', include: true },
        { analysis_ref: 'door-0', wall: 'west', include: true },
        { analysis_ref: 'door-1', wall: 'not_in_room', include: false },
      ],
      furniture: [
        { analysis_ref: 'furniture-0', include: true },
        { analysis_ref: 'furniture-1', include: false },
      ],
      on_site_confirmed: false,
    });
    expect(onCreated).toHaveBeenCalled();
  });

  it('result card: the label, the plan, sizes as typed and estimated, not placed in words, app link', async () => {
    const { c } = render();
    open();
    typeSizes('3.6', '3', '2.9');
    click(createButton());
    await flush();
    const card = host.querySelector('[data-scene-result]')!;
    expect(card.querySelector('[data-scene-badge]')!.textContent).toBe(
      'Approximate layout from a photo',
    );
    expect(c.preview).toHaveBeenCalledWith(ID(50));
    expect(card.querySelectorAll('[data-plan-opening]')).toHaveLength(2);
    expect(card.querySelectorAll('[data-plan-object]')).toHaveLength(1);
    expect(card.querySelector('[data-scene-sizes]')!.textContent).toContain(
      'Width: 3.6 m, estimated',
    );
    expect(card.querySelector('[data-scene-placed]')!.textContent).toContain('Window 1');
    expect(card.querySelector('[data-scene-not-placed]')!.textContent).toBe(
      'We saw a wardrobe but could not fit our demo wardrobe. Add one in the room designer.',
    );
    const link = card.querySelector('[data-scene-open]') as HTMLAnchorElement;
    expect(link.textContent).toBe('Open in the Tatva app to edit');
    expect(link.getAttribute('href')).toBe(`tatva://design/${ID(50)}`);
    expect(card.textContent).not.toMatch(/3D scan|exact|measured from your photo/i);
  });

  it('on site: the sizes are not called estimated', async () => {
    render();
    open();
    typeSizes('3.6', '3', '2.9');
    click(checkbox(t('ws.scene.on_site')));
    click(createButton());
    await flush();
    expect(host.querySelector('[data-scene-sizes]')!.textContent).not.toContain('estimated');
  });

  it('a 422 shows its reason; the overlap names the opening', async () => {
    const c = client({
      ok: false,
      status: 422,
      code: 'WORKSPACE_SCENE_INVALID',
      details: { reason: 'wall_assignment_invalid', analysis_ref: 'door-0' },
    });
    render(project(), c);
    open();
    typeSizes('3.6', '3', '2.9');
    click(createButton());
    await flush();
    const error = host.querySelector('[data-scene-error]')!;
    expect(error.textContent).toContain(t('ws.scene.openings_overlap'));
    expect(error.textContent).toContain('Door 1');
    expect(host.querySelector('[data-scene-result]')).toBeNull();
  });

  it('lists rooms made before with the badge and the app link', () => {
    render(
      project({
        scene_projects: [
          {
            id: ID(60),
            title: 'Bedroom from photo',
            created_at: '2026-11-24T10:00:00.000Z',
            readiness: 'concept_only',
          },
        ],
      }),
    );
    const list = host.querySelector('[data-scene-projects]')!;
    expect(list.textContent).toContain('Bedroom from photo');
    expect(list.textContent).toContain('Approximate layout from a photo');
    expect(list.querySelector('a')!.getAttribute('href')).toBe(`tatva://design/${ID(60)}`);
  });

  it('offline: Create waits', () => {
    render(project(), client(), false);
    open();
    typeSizes('3.6', '3', '2.9');
    expect(createButton().getAttribute('aria-disabled')).toBe('true');
  });
});
