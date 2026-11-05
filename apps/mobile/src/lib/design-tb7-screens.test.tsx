import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { DesignScene } from '@tatva/contracts';
import {
  createBlankScene,
  measurement,
  objectFromLibrary,
  proposeBenchOptions,
} from '@tatva/design';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BenchSizer } from '@/components/design/BenchSizer';
import { Inspector } from '@/components/design/Inspector';
import { RoomForm } from '@/components/design/RoomForm';
import { DesignEditor } from '@/components/design/DesignEditor';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';

/**
 * Design studio slice (26-AI-DESIGN-PLATFORM doc 07 §3): the idea entry, a new project, the room
 * form with measurement states, adapt and pick, the editor (select, resize in feet, undo, save,
 * conflict) and the shared view. The API is mocked by path; the engine is the real one.
 */

type Opts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});

const mockPush = jest.fn<void, unknown[]>();
const mockReplace = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => ({
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    replace: (...a: unknown[]) => mockReplace(...a),
    back: jest.fn(),
    canGoBack: () => true,
  },
  Redirect: () => null,
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));

const ID = '00000000-0000-4000-8000-000000000901';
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

// TB7.3: "Size a bench" (D-TB-46, D-TB-47), the span line on a material change (D-TB-49) and the
// scale reference for a photo estimate (D-TB-51). The engine is the real one.

function living(): DesignScene {
  const m = (mm: number) => measurement(mm, 'tape', { onSite: true });
  return createBlankScene({
    name: 'Living',
    roomType: 'living',
    width: m(4_200),
    depth: m(5_500),
    ceilingHeight: m(2_900),
  });
}

beforeEach(() => {
  mockRequest.mockReset();
});

describe('DS-04 Size a bench', () => {
  it('waits for a save, then lists the three options and places one', async () => {
    const proposal = proposeBenchOptions(living(), { wall: 'west', users: 2 });
    mockRequest.mockImplementation((path) =>
      path.endsWith('/bench-options') ? Promise.resolve(proposal) : Promise.reject(new Error(path)),
    );
    const onPlace = jest.fn();
    const view = wrap(<BenchSizer projectId={ID} dirty onPlace={onPlace} />);
    expect(
      screen.getByText('Save your changes first: sizes come from the last saved plan.'),
    ).toBeTruthy();
    view.unmount();
    wrap(<BenchSizer projectId={ID} dirty={false} onPlace={onPlace} />);
    fireEvent.press(screen.getByText('Left'));
    fireEvent.press(screen.getByText('Show bench sizes'));
    await flush();
    expect(mockRequest.mock.calls[0]![1]?.body).toEqual({ wall: 'west', users: 2 });
    expect(screen.getByTestId('bench-option-A')).toBeTruthy();
    expect(screen.getByTestId('bench-option-C')).toBeTruthy();
    fireEvent.press(screen.getAllByText('Place this bench')[0]!);
    expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ category: 'bench' }));
  });

  it('an option that does not fit says by how much and cannot be placed (TC-04)', async () => {
    const scene = living();
    const tv = objectFromLibrary('tv-unit-1800', 'tv-1', 4_200 - 200, 850 + 900);
    scene.objects.push({ ...tv, rotation_deg: 90 });
    const proposal = proposeBenchOptions(scene, {
      wall: 'east',
      users: 2,
      segment: { from_mm: 0, to_mm: 850 },
    });
    mockRequest.mockImplementation(() => Promise.resolve(proposal));
    wrap(<BenchSizer projectId={ID} dirty={false} onPlace={jest.fn()} />);
    fireEvent.press(screen.getByText('Show bench sizes'));
    await flush();
    expect(screen.getByTestId('bench-miss-A')).toHaveTextContent(
      'Does not fit: 64 mm too long for the clear run.',
    );
    expect(screen.getByTestId('bench-miss-B')).toHaveTextContent(/369 mm too long/);
  });
});

describe('the span line on a material change (AC-16)', () => {
  it('shows before and after when a bench changes from oak to a veneered board', () => {
    const bench = objectFromLibrary('bench-4ft-rounded', 'bench-1', 1_000, 500);
    const onCommand = jest.fn();
    wrap(<Inspector object={bench} onCommand={onCommand} />);
    fireEvent.press(screen.getByTestId('finish-ash-veneer'));
    expect(onCommand).toHaveBeenCalledWith({
      type: 'set_material',
      id: 'bench-1',
      material_id: 'ash-veneer',
    });
    expect(screen.getByTestId('bench-span-change')).toHaveTextContent(
      /Span check: was 25 mm solid wood top.*now 18 mm plywood top.*A screening check/,
    );
  });
});

describe('DS-02 scale reference (AC-18, TC-14)', () => {
  it('a photo estimate asks for one taped wall; given, the width is confirmed and the rest stays estimated', () => {
    const onSave = jest.fn();
    wrap(<RoomForm name="Living" roomType="living" scene={null} saving={false} onSave={onSave} />);
    expect(screen.queryByTestId('scale-reference')).toBeNull();
    fireEvent.press(screen.getByText('I am estimating (from a photo or memory)'));
    expect(screen.getByText('Measure one wall with a tape')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('room-width'), '4200');
    fireEvent.changeText(screen.getByTestId('room-depth'), '5500');
    fireEvent.changeText(screen.getByTestId('room-height'), '2900');
    fireEvent.changeText(screen.getByLabelText("Door: distance from the wall's start"), '300');
    fireEvent.changeText(screen.getByLabelText('Door width'), '900');
    fireEvent.changeText(screen.getByTestId('window-offset'), '1000');
    fireEvent.changeText(screen.getByTestId('window-width'), '1500');
    fireEvent.changeText(screen.getByTestId('window-sill'), '900');
    fireEvent.changeText(screen.getByTestId('room-scale'), '4150');
    fireEvent.press(screen.getByText('Save room'));
    const saved = onSave.mock.calls[0]![0] as DesignScene;
    expect(saved.room.width).toMatchObject({
      value_mm: 4_150,
      source: 'tape',
      state: 'site_verified',
    });
    expect(saved.room.depth.state).toBe('estimated');
  });
});
