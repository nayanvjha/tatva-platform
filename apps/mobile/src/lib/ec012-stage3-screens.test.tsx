import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { DesignProject, DesignScene, SceneObject } from '@tatva/contracts';
import {
  createBlankScene,
  measurement,
  objectFromLibrary,
  upgradeScene,
  validateScene,
  type DesignCommand,
} from '@tatva/design';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DS } from '@/components/design/copy';
import { DesignEditor } from '@/components/design/DesignEditor';
import { Inspector } from '@/components/design/Inspector';
import { PlanView } from '@/components/design/PlanView';
import { handlePoint, resizeFromHandle } from '@/components/design/planGeometry';
import { surfaceFinishes } from '@/components/design/RoomFinishes';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import type * as FeaturesModule from '@/lib/features';

/**
 * EC-012 stage 3 (D-EC-1210 to D-EC-1214): the beginner editor polish on the phone. A free angle
 * and 15 degree turns behind "More options"; the corner handle that resizes a piece about its
 * centre; wall and floor finishes for the room; and `editor_2d` off opening the room to look at.
 * The engine is the real one; the API is not called.
 */

const mockRequest = jest.fn<Promise<unknown>, [string, unknown?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: unknown) => mockRequest(path, opts) } };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  Redirect: () => null,
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));

let mockFeatures: FeaturesModule.Features = {};
jest.mock('@/lib/features', () => {
  const actual = jest.requireActual<typeof FeaturesModule>('@/lib/features');
  return { ...actual, useFeatureSnapshot: () => mockFeatures };
});

const ID = '00000000-0000-4000-8000-000000000991';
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

const tape = (mm: number) => measurement(mm, 'tape', { onSite: true });

function bedroom(): DesignScene {
  const s = createBlankScene({
    name: 'Our bedroom',
    roomType: 'bedroom',
    width: tape(3_600),
    depth: tape(4_200),
    ceilingHeight: tape(2_900),
  });
  s.objects = [objectFromLibrary('bed-queen-panel', 'bed-1', 1_800, 2_100)];
  return s;
}

function project(scene: DesignScene): DesignProject {
  return {
    id: ID,
    title: 'Our bedroom',
    room_type: 'bedroom',
    visibility: 'private',
    version: 1,
    scene,
    validation: validateScene(scene),
    attribution: null,
    created_at: '2026-11-16T08:00:00.000Z',
    updated_at: '2026-11-16T08:00:00.000Z',
  };
}

beforeEach(() => {
  mockRequest.mockReset();
  mockRequest.mockRejectedValue(new Error('no network in this test'));
  mockFeatures = {};
});

describe('the resize handle maths (D-EC-1211)', () => {
  const box = { x_mm: 1_000, y_mm: 1_000, rotation_deg: 0, width_mm: 800, depth_mm: 600 };

  it('sits at the front-right corner, turned with the piece', () => {
    expect(handlePoint(box)).toEqual({ x: 1_400, y: 1_300 });
    const turned = handlePoint({ ...box, rotation_deg: 90 });
    expect(turned.x).toBeCloseTo(700);
    expect(turned.y).toBeCloseTo(1_400);
  });

  it('grows evenly about the centre, snapped to 10 mm, never under 100 mm', () => {
    expect(resizeFromHandle(box, { x: 1_503, y: 1_352 })).toEqual({
      width_mm: 1_010,
      depth_mm: 700,
    });
    expect(resizeFromHandle(box, { x: 1_010, y: 1_010 })).toEqual({
      width_mm: 100,
      depth_mm: 100,
    });
    // Turned a quarter: dragging along the sheet's y changes the piece's width.
    expect(resizeFromHandle({ ...box, rotation_deg: 90 }, { x: 700, y: 1_500 })).toEqual({
      width_mm: 1_000,
      depth_mm: 600,
    });
  });
});

describe('more options in the inspector (D-EC-1210)', () => {
  const bed = objectFromLibrary('bed-queen-panel', 'bed-1', 1_800, 2_100);

  it('hides the free angle until asked, then takes whole degrees and 15 degree turns', () => {
    const cmds: DesignCommand[] = [];
    wrap(<Inspector object={bed} onCommand={(c) => cmds.push(c)} />);
    expect(screen.queryByTestId('more-options-panel')).toBeNull();
    fireEvent.press(screen.getByText(DS.moreOptions));
    expect(screen.getByTestId('more-options-panel')).toBeTruthy();

    fireEvent.changeText(screen.getByTestId('angle-field'), '400');
    fireEvent(screen.getByTestId('angle-field'), 'submitEditing');
    expect(screen.getByText(DS.angleError)).toBeTruthy();
    expect(cmds).toEqual([]);

    fireEvent.changeText(screen.getByTestId('angle-field'), '30');
    fireEvent(screen.getByTestId('angle-field'), 'submitEditing');
    fireEvent.press(screen.getByText(DS.turnRight15));
    fireEvent.press(screen.getByText(DS.turnLeft15));
    expect(cmds).toEqual([
      { type: 'rotate', id: 'bed-1', rotation_deg: 30 },
      { type: 'rotate', id: 'bed-1', rotation_deg: bed.rotation_deg + 15 },
      { type: 'rotate', id: 'bed-1', rotation_deg: bed.rotation_deg - 15 },
    ]);
    fireEvent.press(screen.getByText(DS.fewerOptions));
    expect(screen.queryByTestId('more-options-panel')).toBeNull();
  });
});

describe('dragging the corner handle (D-EC-1211)', () => {
  const scene = upgradeScene(bedroom());
  const bed: SceneObject = scene.objects[0]!;
  // A 360 point wide view: 24 points of padding each side, the 3,600 mm room in 312 points.
  const k = 312 / 3_600;
  const px = (mm: { x: number; y: number }) => ({
    locationX: 24 + mm.x * k,
    locationY: 24 + mm.y * k,
  });

  function draw(onResize: jest.Mock, onMove: jest.Mock, selected: string | null = 'bed-1') {
    wrap(
      <PlanView
        scene={scene}
        report={null}
        selectedId={selected}
        onSelect={() => undefined}
        onMove={onMove}
        onResize={onResize}
      />,
    );
    fireEvent(screen.getByTestId('plan-view'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 420 } },
    });
  }

  it('shows a handle on the selected piece and resizes it on release', () => {
    const onResize = jest.fn();
    const onMove = jest.fn();
    draw(onResize, onMove);
    expect(screen.getByTestId('resize-handle')).toBeTruthy();
    const corner = handlePoint(bed);
    const view = screen.getByTestId('plan-view');
    fireEvent(view, 'responderGrant', { nativeEvent: px(corner) });
    fireEvent(view, 'responderMove', {
      nativeEvent: px({ x: corner.x + 200, y: corner.y + 100 }),
    });
    fireEvent(view, 'responderRelease', { nativeEvent: {} });
    const expected = resizeFromHandle(bed, { x: corner.x + 200, y: corner.y + 100 });
    expect(onResize).toHaveBeenCalledWith('bed-1', expected.width_mm, expected.depth_mm);
    expect(onMove).not.toHaveBeenCalled();
  });

  it('has no handle when nothing is selected', () => {
    draw(jest.fn(), jest.fn(), null);
    expect(screen.queryByTestId('resize-handle')).toBeNull();
  });
});

describe('walls and floor (D-EC-1212)', () => {
  it('offers finishes that suit each surface', () => {
    expect(surfaceFinishes('wall').map((m) => m.family)).not.toContain('fabric');
    expect(surfaceFinishes('floor').map((m) => m.family)).not.toContain('paint');
    expect(surfaceFinishes('wall').some((m) => m.id === 'paint-olive')).toBe(true);
  });

  it('sets the wall colour as one undo step, and a second tap clears it', async () => {
    wrap(<DesignEditor project={project(bedroom())} onSaved={() => undefined} />);
    await act(async () => {
      await Promise.resolve();
    });
    // A new room starts with warm ivory walls; the floor keeps whatever the room form set.
    expect(screen.getByTestId('wall-finish-label')).toHaveTextContent('Warm ivory paint');
    const floorBefore = String(screen.getByTestId('floor-finish-label').props.children);
    fireEvent.press(screen.getByTestId('wall-finish-paint-olive'));
    expect(screen.getByTestId('wall-finish-label')).toHaveTextContent('Restrained olive paint');
    fireEvent.press(screen.getByTestId('floor-finish-tile-terracotta'));
    expect(screen.getByTestId('floor-finish-label')).toHaveTextContent('Terracotta tile');
    fireEvent.press(screen.getByText(DS.undo));
    expect(screen.getByTestId('floor-finish-label')).toHaveTextContent(floorBefore);
    fireEvent.press(screen.getByTestId('wall-finish-paint-olive'));
    expect(screen.getByTestId('wall-finish-label')).toHaveTextContent(DS.finishDefault);
  });
});

describe('the 2D editor switch (D-EC-1214)', () => {
  it('off: the room opens to look at, with no editing tools and no save', () => {
    mockFeatures = { editor_2d: { state: 'off', missing: [] } };
    wrap(<DesignEditor project={project(bedroom())} onSaved={() => undefined} />);
    expect(screen.getByText(DS.viewOnly)).toBeTruthy();
    expect(screen.queryByText(DS.save)).toBeNull();
    expect(screen.queryByTestId('room-finishes')).toBeNull();
    expect(screen.queryByText(DS.selectSeveral)).toBeNull();
    fireEvent.press(screen.getAllByText('Queen bed, low panel headboard')[0]!);
    expect(screen.queryByTestId('inspector')).toBeNull();
  });

  it('on, or not answered by the server: editing as before', () => {
    mockFeatures = { editor_2d: { state: 'on', missing: [] } };
    wrap(<DesignEditor project={project(bedroom())} onSaved={() => undefined} />);
    expect(screen.queryByText(DS.viewOnly)).toBeNull();
    expect(screen.getByText(DS.save)).toBeTruthy();
    expect(screen.getByTestId('room-finishes')).toBeTruthy();
  });
});
