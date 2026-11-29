/**
 * G-12 task 5: the mask layer's state, kept apart from the canvas so it is tested without a
 * browser. Tools: brush and eraser (size in display pixels), lasso and box. Strokes are kept in
 * shares of the image (0 to 1), so a mask drawn at display size rasterises at any size; G-11 scales
 * a mask drawn on a smaller copy. Undo and redo cover mask strokes only. Keyboard: B brush, E eraser,
 * L lasso, M box, [ and ] size, Cmd or Ctrl plus Z undo (plus Shift redo), Escape clears the stroke
 * in progress (a second Escape clears the selection).
 */
export type MaskToolName = 'brush' | 'eraser' | 'lasso' | 'box';

export interface Pt {
  x: number;
  y: number;
}

export type Stroke =
  | { tool: 'brush' | 'eraser'; size: number; points: Pt[] }
  | { tool: 'lasso'; points: Pt[] }
  | { tool: 'box'; from: Pt; to: Pt };

export interface MaskState {
  tool: MaskToolName;
  /** Brush and eraser diameter as a share of the image width. */
  size: number;
  strokes: Stroke[];
  redo: Stroke[];
  drawing: Stroke | null;
}

export const SIZE_MIN = 0.01;
export const SIZE_MAX = 0.2;
export const SIZE_STEP = 0.01;

export const initialMask = (): MaskState => ({
  tool: 'brush',
  size: 0.05,
  strokes: [],
  redo: [],
  drawing: null,
});

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const pt = (p: Pt): Pt => ({ x: clamp01(p.x), y: clamp01(p.y) });

export type MaskAction =
  | { type: 'tool'; tool: MaskToolName }
  | { type: 'size'; delta: number }
  | { type: 'down'; at: Pt }
  | { type: 'move'; at: Pt }
  | { type: 'up' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'escape' }
  | { type: 'clear' };

export function maskReducer(s: MaskState, a: MaskAction): MaskState {
  switch (a.type) {
    case 'tool':
      return { ...s, tool: a.tool, drawing: null };
    case 'size':
      return {
        ...s,
        size: Math.round(Math.min(SIZE_MAX, Math.max(SIZE_MIN, s.size + a.delta)) * 100) / 100,
      };
    case 'down': {
      const at = pt(a.at);
      const drawing: Stroke =
        s.tool === 'box'
          ? { tool: 'box', from: at, to: at }
          : s.tool === 'lasso'
            ? { tool: 'lasso', points: [at] }
            : { tool: s.tool, size: s.size, points: [at] };
      return { ...s, drawing };
    }
    case 'move': {
      if (!s.drawing) return s;
      const at = pt(a.at);
      if (s.drawing.tool === 'box') return { ...s, drawing: { ...s.drawing, to: at } };
      return { ...s, drawing: { ...s.drawing, points: [...s.drawing.points, at] } };
    }
    case 'up': {
      if (!s.drawing) return s;
      const d = s.drawing;
      const empty =
        d.tool === 'box'
          ? d.from.x === d.to.x || d.from.y === d.to.y
          : d.tool === 'lasso'
            ? d.points.length < 3
            : d.points.length === 0;
      if (empty) return { ...s, drawing: null };
      return { ...s, strokes: [...s.strokes, d], redo: [], drawing: null };
    }
    case 'undo': {
      const last = s.strokes.at(-1);
      if (!last) return s;
      return { ...s, strokes: s.strokes.slice(0, -1), redo: [last, ...s.redo] };
    }
    case 'redo': {
      const [first, ...rest] = s.redo;
      if (!first) return s;
      return { ...s, strokes: [...s.strokes, first], redo: rest };
    }
    case 'escape':
      return s.drawing ? { ...s, drawing: null } : { ...s, strokes: [], redo: [] };
    case 'clear':
      return { ...s, strokes: [], redo: [], drawing: null };
  }
}

/** The action for a key press, or null. */
export function keyAction(e: {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
}): MaskAction | null {
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'z') return { type: e.shiftKey ? 'redo' : 'undo' };
  if (mod) return null;
  if (k === 'b') return { type: 'tool', tool: 'brush' };
  if (k === 'e') return { type: 'tool', tool: 'eraser' };
  if (k === 'l') return { type: 'tool', tool: 'lasso' };
  if (k === 'm') return { type: 'tool', tool: 'box' };
  if (e.key === '[') return { type: 'size', delta: -SIZE_STEP };
  if (e.key === ']') return { type: 'size', delta: SIZE_STEP };
  if (e.key === 'Escape') return { type: 'escape' };
  return null;
}

function inPolygon(x: number, y: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Rasterises the strokes to a single-channel mask (255 = change, 0 = keep) at `w` x `h`, the
 * stored `ai_mask` convention. Brush paints discs along the path, eraser clears them, lasso and box
 * fill; strokes apply in order.
 */
export function rasterise(strokes: readonly Stroke[], w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const disc = (cx: number, cy: number, r: number, v: number) => {
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(w - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(h - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) out[y * w + x] = v;
  };
  for (const s of strokes) {
    if (s.tool === 'box') {
      const x0 = Math.round(Math.min(s.from.x, s.to.x) * w);
      const x1 = Math.round(Math.max(s.from.x, s.to.x) * w);
      const y0 = Math.round(Math.min(s.from.y, s.to.y) * h);
      const y1 = Math.round(Math.max(s.from.y, s.to.y) * h);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out[y * w + x] = 255;
    } else if (s.tool === 'lasso') {
      const poly = s.points.map((p) => ({ x: p.x * w, y: p.y * h }));
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) if (inPolygon(x + 0.5, y + 0.5, poly)) out[y * w + x] = 255;
    } else {
      const v = s.tool === 'brush' ? 255 : 0;
      const r = Math.max(0.5, (s.size * w) / 2);
      for (let i = 0; i < s.points.length; i++) {
        const p = s.points[i]!;
        const q = s.points[i - 1] ?? p;
        const steps = Math.max(
          1,
          Math.ceil(Math.hypot((p.x - q.x) * w, (p.y - q.y) * h) / Math.max(1, r / 2)),
        );
        for (let k = 0; k <= steps; k++)
          disc((q.x + ((p.x - q.x) * k) / steps) * w, (q.y + ((p.y - q.y) * k) / steps) * h, r, v);
      }
    }
  }
  return out;
}

/** Whether the mask would be refused (G-11: MASK_EMPTY, MASK_FULL), so Run can stay off. */
export function maskCoverage(mask: Uint8Array): 'empty' | 'full' | 'ok' {
  let n = 0;
  for (const v of mask) if (v) n += 1;
  return n === 0 ? 'empty' : n === mask.length ? 'full' : 'ok';
}
