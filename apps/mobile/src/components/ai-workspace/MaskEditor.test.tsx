import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { WorkspaceSegment } from '@tatva/contracts';
import { useState } from 'react';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { wsId, wsSegment } from '@/lib/testing/workspace-fixtures';
import {
  BRUSH_SIZES,
  MAX_PARTS,
  canAdd,
  finishStroke,
  opsToSelection,
  segmentAt,
  selectionCoversNothing,
  toggleSegment,
  type BrushSize,
  type MaskOp,
} from './edit-model';
import {
  MaskEditor,
  fittedRect,
  stageToUnit,
  useMaskHistory,
  type MaskHistory,
  type MaskTool,
} from './MaskEditor';

// ARD 09 (prompt 09 I.7): the phone mask editor. The gesture handlers are driven through the
// react-native-gesture-handler jest utilities on a 400 x 300 stage, so a touch at (200, 150) is the
// middle of the picture. Every id and label below is a TEST FIXTURE.

jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));
jest.mock('@/components/ai/PrivateImage', () => ({
  PrivateImage: () => null,
}));

const RUN = wsId(230);
const seen = jest.fn<void, [MaskHistory]>();
const latestHistory = () => seen.mock.lastCall![0];

function Harness({ segments = [] }: { segments?: WorkspaceSegment[] }) {
  const history = useMaskHistory();
  seen(history);
  const [tool, setTool] = useState<MaskTool>('brush');
  const [brush, setBrush] = useState<BrushSize>('medium');
  return (
    <MaskEditor
      fileId={wsId(91)}
      label="Version 1"
      history={history}
      tool={tool}
      onTool={setTool}
      brush={brush}
      onBrush={setBrush}
      segments={segments}
      segmentRunId={segments.length ? RUN : null}
      onToggleSegment={(label) => history.set(toggleSegment(history.ops, RUN, label))}
    />
  );
}

const mount = (segments?: WorkspaceSegment[]) => {
  render(<Harness segments={segments} />);
  act(() => {
    fireEvent(screen.getByTestId('ws-mask-stage'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 300 } },
    });
  });
};

const drag = (id: string, points: [number, number][]) => {
  const [first, ...rest] = points;
  act(() => {
    fireGestureHandler(getByGestureTestId(id), [
      { state: State.BEGAN, x: first![0], y: first![1] },
      { state: State.ACTIVE, x: first![0], y: first![1] },
      ...rest.map(([x, y]) => ({ x, y })),
      { state: State.END, x: rest.at(-1)?.[0] ?? first![0], y: rest.at(-1)?.[1] ?? first![1] },
    ]);
  });
};

const tool = (id: MaskTool) => act(() => fireEvent.press(screen.getByTestId(`ws-mask-tool-${id}`)));

describe('MaskEditor gestures', () => {
  it('one finger paints a stroke in normalised picture coordinates', () => {
    mount();
    drag('ws-mask-paint', [
      [40, 30],
      [200, 150],
      [360, 270],
    ]);
    expect(latestHistory().ops).toEqual([
      {
        type: 'stroke',
        mode: 'paint',
        width: BRUSH_SIZES.medium,
        points: [
          [0.1, 0.1],
          [0.5, 0.5],
          [0.9, 0.9],
        ],
      },
    ]);
    expect(opsToSelection(latestHistory().ops)).toEqual({
      kind: 'brush',
      strokes: [
        {
          mode: 'paint',
          width: 0.08,
          points: [
            [0.1, 0.1],
            [0.5, 0.5],
            [0.9, 0.9],
          ],
        },
      ],
    });
    expect(screen.getByTestId('ws-mask-op-0')).toBeTruthy();
  });

  it('batches the points: one animation frame for many moves, cancelled when the stroke ends', () => {
    const raf = jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 7);
    const caf = jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => undefined);
    try {
      mount();
      const moves: [number, number][] = Array.from({ length: 30 }, (_, i) => [20 + i * 10, 150]);
      drag('ws-mask-paint', moves);
      expect(raf).toHaveBeenCalledTimes(1);
      expect(caf).toHaveBeenCalledWith(7);
      const op = latestHistory().ops[0] as Extract<MaskOp, { type: 'stroke' }>;
      expect(op.points).toHaveLength(30);
      // The stroke being drawn is gone once it is kept.
      expect(screen.queryByTestId('ws-mask-live')).toBeNull();
    } finally {
      raf.mockRestore();
      caf.mockRestore();
    }
  });

  it('a cancelled stroke (a second finger landed) is not kept', () => {
    const frames: FrameRequestCallback[] = [];
    const raf = jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    try {
      mount();
      // A two-finger pinch starting mid-stroke drops the stroke, so this one is never kept.
      act(() => {
        fireGestureHandler(getByGestureTestId('ws-mask-paint'), [
          { state: State.BEGAN, x: 100, y: 100 },
          { state: State.ACTIVE, x: 100, y: 100 },
          { x: 150, y: 120 },
          { state: State.CANCELLED, x: 150, y: 120 },
        ]);
      });
      expect(latestHistory().ops).toEqual([]);
      drag('ws-mask-paint', [
        [100, 100],
        [140, 100],
      ]);
      expect(latestHistory().ops).toHaveLength(1);
    } finally {
      raf.mockRestore();
    }
  });

  it('the eraser removes paint in order (one brush part, paint then erase)', () => {
    mount();
    drag('ws-mask-paint', [
      [40, 150],
      [360, 150],
    ]);
    tool('eraser');
    expect(screen.getByTestId('ws-mask-sizes')).toBeTruthy();
    act(() => fireEvent.press(screen.getByTestId('ws-mask-size-large')));
    drag('ws-mask-paint', [
      [180, 150],
      [220, 150],
    ]);
    const sel = opsToSelection(latestHistory().ops);
    expect(sel).toEqual({
      kind: 'brush',
      strokes: [
        expect.objectContaining({ mode: 'paint', width: BRUSH_SIZES.medium }),
        expect.objectContaining({ mode: 'erase', width: BRUSH_SIZES.large }),
      ],
    });
  });

  it('box draws a rectangle from the drag; with a stroke the selection is a composite', () => {
    mount();
    drag('ws-mask-paint', [
      [40, 30],
      [80, 30],
    ]);
    tool('box');
    expect(screen.queryByTestId('ws-mask-sizes')).toBeNull();
    drag('ws-mask-paint', [
      [300, 240],
      [100, 60],
    ]);
    expect(latestHistory().ops[1]).toEqual({ type: 'box', x: 0.25, y: 0.2, w: 0.5, h: 0.6 });
    const sel = opsToSelection(latestHistory().ops);
    expect(sel?.kind).toBe('composite');
    expect(sel?.kind === 'composite' && sel.parts.map((p) => p.kind)).toEqual(['brush', 'box']);
  });

  it('undo takes back the last step; clear is a step too', () => {
    mount();
    expect(
      (screen.getByTestId('ws-mask-undo').props as { accessibilityState: { disabled?: boolean } })
        .accessibilityState.disabled,
    ).toBe(true);
    drag('ws-mask-paint', [
      [40, 30],
      [80, 30],
    ]);
    drag('ws-mask-paint', [
      [40, 130],
      [80, 130],
    ]);
    expect(latestHistory().ops).toHaveLength(2);
    act(() => fireEvent.press(screen.getByTestId('ws-mask-undo')));
    expect(latestHistory().ops).toHaveLength(1);
    act(() => fireEvent.press(screen.getByTestId('ws-mask-clear')));
    expect(latestHistory().ops).toHaveLength(0);
    act(() => fireEvent.press(screen.getByTestId('ws-mask-undo')));
    expect(latestHistory().ops).toHaveLength(1);
  });

  it('the tap tool is hidden until objects are found', () => {
    mount();
    expect(screen.queryByTestId('ws-mask-tool-tap')).toBeNull();
  });

  it('tap to select: hit grid picks the object; a second tap drops it', () => {
    // 4 x 3 grid: the sofa is the bottom-left 2 x 2 cells, the window the top-right 2 cells.
    const sofa = wsSegment('sofa', { c0: 0, r0: 1, c1: 1, r1: 2 }, 1);
    const window = wsSegment('window', { c0: 2, r0: 0, c1: 3, r1: 0 }, 2);
    mount([sofa, window]);
    tool('tap');
    expect(screen.getByTestId('ws-mask-help')).toHaveTextContent('Tap an object to select it.');
    const tap = (x: number, y: number) =>
      act(() => {
        fireGestureHandler(getByGestureTestId('ws-mask-tap'), [
          { state: State.BEGAN, x, y },
          { state: State.ACTIVE, x, y },
          { state: State.END, x, y },
        ]);
      });
    tap(50, 250);
    expect(latestHistory().ops).toEqual([{ type: 'segment', runId: RUN, label: 'sofa' }]);
    expect(opsToSelection(latestHistory().ops)).toEqual({
      kind: 'segment',
      segment_run_id: RUN,
      label: 'sofa',
    });
    expect(screen.getByTestId('ws-mask-op-0')).toBeTruthy();
    tap(350, 40);
    expect(latestHistory().ops.map((o) => (o.type === 'segment' ? o.label : o.type))).toEqual([
      'sofa',
      'window',
    ]);
    tap(60, 200);
    expect(latestHistory().ops.map((o) => (o.type === 'segment' ? o.label : o.type))).toEqual([
      'window',
    ]);
    // Empty floor: nothing under the finger.
    tap(350, 250);
    expect(latestHistory().ops).toHaveLength(1);
  });

  it('two fingers pinch the picture; painting afterwards still lands on the picture point', () => {
    mount();
    act(() => {
      fireGestureHandler(getByGestureTestId('ws-mask-pinch'), [
        { state: State.BEGAN, scale: 1 },
        { state: State.ACTIVE, scale: 1 },
        { scale: 2 },
        { state: State.END, scale: 2 },
      ]);
    });
    const zoom = screen.getByTestId('ws-mask-zoom');
    const styles = [(zoom.props as { style: unknown }).style].flat(3) as object[];
    const flat = Object.assign({}, ...styles) as { transform: object[] };
    expect(flat.transform).toContainEqual({ scale: 2 });
    // At 2x about the centre, the stage point (100, 75) is the picture point (0.375, 0.375).
    drag('ws-mask-paint', [
      [100, 75],
      [300, 75],
    ]);
    const op = latestHistory().ops[0] as Extract<MaskOp, { type: 'stroke' }>;
    expect(op.points[0]).toEqual([0.375, 0.375]);
    expect(op.points[1]).toEqual([0.625, 0.375]);
  });
});

describe('mask geometry', () => {
  it('fits a picture inside the stage and maps touches through the zoom', () => {
    expect(fittedRect({ w: 400, h: 400 }, 4 / 3)).toEqual({ x: 0, y: 50, w: 400, h: 300 });
    expect(fittedRect({ w: 400, h: 300 }, 1)).toEqual({ x: 50, y: 0, w: 300, h: 300 });
    const rect = fittedRect({ w: 400, h: 400 }, 4 / 3);
    expect(stageToUnit(200, 200, { w: 400, h: 400 }, { scale: 1, x: 0, y: 0 }, rect)).toEqual([
      0.5, 0.5,
    ]);
    // Outside the picture is clamped to its edge.
    expect(stageToUnit(10, 10, { w: 400, h: 400 }, { scale: 1, x: 0, y: 0 }, rect)).toEqual([
      0.025, 0,
    ]);
  });

  it('keeps every stroke within 2 to 2000 points', () => {
    expect(finishStroke([[0.5, 0.5]])).toEqual([
      [0.5, 0.5],
      [0.5, 0.5],
    ]);
    const many = Array.from({ length: 4500 }, (_, i) => [i / 4500, 0.5] as const);
    const out = finishStroke(many);
    expect(out.length).toBeLessThanOrEqual(2000);
    expect(out.length).toBeGreaterThan(1000);
    expect(out[0]).toEqual(many[0]);
    expect(out.at(-1)).toEqual(many.at(-1));
  });

  it('never makes more than 20 parts', () => {
    let ops: MaskOp[] = [];
    for (let i = 0; i < 30; i++) {
      const op: MaskOp =
        i % 2
          ? { type: 'box', x: 0, y: 0, w: 0.1, h: 0.1 }
          : { type: 'segment', runId: RUN, label: `o${i}` };
      if (canAdd(ops, op)) ops = [...ops, op];
    }
    const sel = opsToSelection(ops);
    expect(sel?.kind === 'composite' && sel.parts.length).toBe(MAX_PARTS);
  });

  it('a selection painted and then all erased covers nothing', () => {
    const paint: MaskOp = {
      type: 'stroke',
      mode: 'paint',
      width: 0.04,
      points: [
        [0.2, 0.5],
        [0.8, 0.5],
      ],
    };
    const erase: MaskOp = { ...paint, mode: 'erase', width: 0.14 };
    expect(selectionCoversNothing([paint], 4 / 3, [])).toBe(false);
    expect(selectionCoversNothing([paint, erase], 4 / 3, [])).toBe(true);
    const sofa = wsSegment('sofa', { c0: 0, r0: 1, c1: 1, r1: 2 });
    expect(segmentAt([sofa], 0.1, 0.9)?.label).toBe('sofa');
    expect(
      selectionCoversNothing([{ type: 'segment', runId: RUN, label: 'sofa' }], 4 / 3, [sofa]),
    ).toBe(false);
  });
});
