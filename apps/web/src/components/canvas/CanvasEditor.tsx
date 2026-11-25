'use client';

import { scene } from '@tatva/core';
import { ErrorEnvelope, type CanvasOp } from '@tatva/contracts';
import { Icon } from '@tatva/icons/web';
import type { IconName } from '@tatva/icons';
import type Konva from 'konva';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fileSrc } from '@/components/wall-studio/paths';
import { importInto, readDocument, sendOps, uploadCanvasAsset } from './canvas-client';
import {
  beginSave,
  change,
  conflicted,
  fromServer,
  keepMine,
  keepTheirs,
  redoStep,
  retryDelay,
  SAVE_DEBOUNCE_MS,
  SAVE_WORDS,
  saveFailed,
  saved,
  undoStep,
  type DocState,
} from './doc-state';
import { clampZoom, commandFor, SHORTCUT_ROWS, type CanvasCommand, type CanvasTool } from './keyboard';
import styles from './canvas.module.css';

/**
 * G-13 (09_CANVAS sections 3 to 7): the Creative Canvas editor on the web. Konva draws the scene
 * (imperative stage; `react-konva` needs a newer React than the app's); the model is `@tatva/core`
 * `scene`. Tools on the rail with tooltips, the keyboard map with menu equivalents, a context menu,
 * an outline for keyboard and screen-reader users, snapping guides, undo and redo, and saving as op
 * batches about 1 s after the last change. Viewport culling: only images on screen load the display
 * picture; the rest load the thumbnail. AI pictures keep a "Made with AI" badge.
 */
const TOOLS: { tool: CanvasTool; label: string; icon: IconName; key: string }[] = [
  { tool: 'select', label: 'Select', icon: 'select', key: 'V' },
  { tool: 'hand', label: 'Hand (pan)', icon: 'hand', key: 'H' },
  { tool: 'frame', label: 'Frame', icon: 'frame', key: 'F' },
  { tool: 'text', label: 'Text', icon: 'text', key: 'T' },
  { tool: 'sticky', label: 'Sticky note', icon: 'sticky', key: 'N' },
  { tool: 'rectangle', label: 'Rectangle', icon: 'shape', key: 'R' },
  { tool: 'ellipse', label: 'Ellipse', icon: 'shape', key: 'O' },
  { tool: 'line', label: 'Line', icon: 'connector', key: 'L' },
  { tool: 'arrow', label: 'Arrow', icon: 'connector', key: 'Shift+L' },
];

const COLOUR_VAR = {
  ink: '--tv-text-primary',
  muted: '--tv-text-secondary',
  accent: '--tv-color-brand',
  sage: '--tv-color-forest-hover',
  clay: '--tv-color-gold-deep',
  sand: '--tv-color-chalk-2',
  sky: '--tv-color-dark-info',
  rose: '--tv-color-err-soft',
  white: '--tv-surface-card',
  inverse: '--tv-surface-inverse',
  onInverse: '--tv-text-on-inverse',
} as const satisfies Record<string, string>;
/** A design token's current value (light or dark theme), read from the page. */
const tok = (name: string) => (typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue(name).trim());
/** A canvas colour name (props) resolved through the token map; `fallback` is another colour name. */
const colour = (name: unknown, fallback: keyof typeof COLOUR_VAR) => {
  if (name === 'none') return 'transparent';
  const key = (typeof name === 'string' && name in COLOUR_VAR ? name : fallback) as keyof typeof COLOUR_VAR;
  return tok(COLOUR_VAR[key]) || 'transparent';
};
/** Type sizes from the tokens, in pixels. */
const typePx = (name: string, fallback: string) => parseFloat(tok(name) || tok(fallback)) || parseFloat(tok('--tv-type-body-size')) || 0;
const TYPE = { caption: '--tv-type-caption-size', body: '--tv-type-body-size', title: '--tv-type-title-2-size' };

const DEFAULT_SIZE: Record<string, [number, number]> = { frame: [800, 600], text: [240, 40], sticky: [200, 200], rectangle: [200, 140], ellipse: [200, 140], line: [200, 0], arrow: [200, 0] };
const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

type Menu = { x: number; y: number; ids: string[] } | null;

export function CanvasEditor({ id }: { id: string }) {
  const host = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<Konva.Stage | null>(null);
  const layerRef = useRef<Konva.Layer | null>(null);
  const trRef = useRef<Konva.Transformer | null>(null);
  const guidesRef = useRef<Konva.Layer | null>(null);
  const konva = useRef<typeof Konva | null>(null);
  const images = useRef(new Map<string, HTMLImageElement>());
  const [doc, setDoc] = useState<DocState | null>(null);
  const docRef = useRef<DocState | null>(null);
  const [meta, setMeta] = useState<{ title: string; role: string; project_id: string | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const [tool, setTool] = useState<CanvasTool>('select');
  const [selected, setSelected] = useState<string[]>([]);
  const [zoom, setZoom] = useState(1);
  const [grid, setGrid] = useState(false);
  const [snapOn, setSnapOn] = useState(true);
  const [sheet, setSheet] = useState(false);
  const [menu, setMenu] = useState<Menu>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [announce, setAnnounce] = useState('');
  const space = useRef(false);

  const update = useCallback((fn: (s: DocState) => DocState) => {
    const cur = docRef.current;
    if (!cur) return;
    const next = fn(cur);
    docRef.current = next;
    setDoc(next);
  }, []);
  const apply = useCallback((ops: scene.SceneOp[]) => update((s) => change(s, ops)), [update]);

  // Load.
  useEffect(() => {
    let live = true;
    void readDocument(id).then((r) => {
      if (!live) return;
      if (!r.ok) return setFailed(true);
      const s = fromServer(r.data.document.version, r.data.elements);
      docRef.current = s;
      setDoc(s);
      setMeta({ title: r.data.document.title, role: r.data.document.role, project_id: r.data.document.project_id });
    });
    return () => {
      live = false;
    };
  }, [id]);

  const canEdit = meta?.role === 'owner' || meta?.role === 'editor';

  // Save loop: about 1 s after the last change; retries 2 s, 5 s, 15 s; a conflict waits for the dialog.
  useEffect(() => {
    if (!doc || !doc.pending.length || doc.sending.length || doc.status === 'conflict' || doc.status === 'offline') return;
    const wait = retryDelay(doc) ?? SAVE_DEBOUNCE_MS;
    const t = setTimeout(() => {
      const cur = docRef.current;
      if (!cur) return;
      const { state, batch } = beginSave(cur);
      if (!batch) return;
      docRef.current = state;
      setDoc(state);
      void sendOps(id, batch.base_version, batch.ops).then((r) => {
        if (r.ok) return update((s) => saved(s, r.data.version));
        if (r.status === 409 && r.code === 'CANVAS_VERSION_CONFLICT') {
          const d = r.details as { version: number; conflicts: { id: string; field: string }[]; elements: never[] };
          return update((s) => conflicted(s, d));
        }
        update(saveFailed);
      });
    }, wait);
    return () => clearTimeout(t);
  }, [doc, id, update]);

  // Konva stage.
  useEffect(() => {
    let destroyed = false;
    void import('konva').then((mod) => {
      if (destroyed || !host.current) return;
      const K = mod.default;
      konva.current = K;
      const stage = new K.Stage({ container: host.current, width: host.current.clientWidth, height: host.current.clientHeight });
      const layer = new K.Layer();
      const guides = new K.Layer({ listening: false });
      const tr = new K.Transformer({ rotationSnaps: [0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180, 195, 210, 225, 240, 255, 270, 285, 300, 315, 330, 345], keepRatio: false });
      layer.add(tr);
      stage.add(layer);
      stage.add(guides);
      stageRef.current = stage;
      layerRef.current = layer;
      trRef.current = tr;
      guidesRef.current = guides;
      const resize = () => host.current && stage.size({ width: host.current.clientWidth, height: host.current.clientHeight });
      window.addEventListener('resize', resize);
      setZoom(stage.scaleX());
    });
    return () => {
      destroyed = true;
      stageRef.current?.destroy();
    };
  }, []);

  const viewport = useCallback((): scene.Rect => {
    const st = stageRef.current;
    if (!st) return { x: 0, y: 0, w: 1e6, h: 1e6 };
    const s = st.scaleX();
    return { x: -st.x() / s, y: -st.y() / s, w: st.width() / s, h: st.height() / s };
  }, []);

  // Draw the scene (rebuilds the nodes on every model change; pan and zoom only move the stage).
  useEffect(() => {
    const K = konva.current;
    const layer = layerRef.current;
    const tr = trRef.current;
    if (!K || !layer || !tr || !doc) return;
    for (const n of layer.getChildren((c) => c !== tr)) n.destroy();
    const visible = scene.visibleIds(doc.scene, viewport());
    const nodes = new Map<string, Konva.Group>();
    for (const e of scene.drawOrder(doc.scene)) {
      const parent = e.parent_id ? nodes.get(e.parent_id) : undefined;
      const g = new K.Group({ id: e.id, x: e.x, y: e.y, rotation: e.rotation, draggable: canEdit && !e.locked && tool === 'select' && !e.parent_id });
      if (e.type === 'frame' && e.props.clip !== false) g.clipFunc((ctx) => ctx.rect(0, 0, e.w, e.h));
      const p = e.props;
      if (e.type === 'frame') {
        g.add(new K.Rect({ width: e.w, height: e.h, fill: colour(p.fill, 'white'), stroke: colour('muted', 'muted'), strokeWidth: 1 }));
        g.add(new K.Text({ text: typeof p.name === 'string' ? p.name : 'Frame', y: -18, fontSize: typePx(TYPE.caption, TYPE.body), fill: colour('muted', 'muted') }));
      } else if (e.type === 'shape') {
        const common = { fill: colour(p.fill, 'sage'), stroke: colour(p.stroke, 'ink'), strokeWidth: Number(p.stroke_width ?? 1) };
        g.add(p.shape === 'ellipse' ? new K.Ellipse({ x: e.w / 2, y: e.h / 2, radiusX: e.w / 2, radiusY: e.h / 2, ...common }) : new K.Rect({ width: e.w, height: e.h, ...common }));
      } else if (e.type === 'line') {
        const pts = (p.points as number[]) ?? [0, 0, e.w, e.h];
        const cfg = { points: pts, stroke: colour(p.stroke, 'ink'), strokeWidth: Number(p.stroke_width ?? 2), hitStrokeWidth: 12 };
        g.add(p.arrow ? new K.Arrow({ ...cfg, fill: cfg.stroke }) : new K.Line(cfg));
      } else if (e.type === 'sticky') {
        g.add(new K.Rect({ width: e.w, height: e.h, fill: colour(p.colour ?? 'sand', 'sand'), shadowBlur: 4, shadowOpacity: 0.15 }));
        g.add(new K.Text({ text: typeof p.text === 'string' ? p.text : '', width: e.w - 16, x: 8, y: 8, fontSize: typePx(TYPE.body, TYPE.body), fill: colour('ink', 'ink') }));
      } else if (e.type === 'text') {
        g.add(new K.Text({ text: typeof p.text === 'string' ? p.text : '', width: e.w, fontSize: p.size === 'l' ? typePx(TYPE.title, TYPE.body) : p.size === 's' ? typePx(TYPE.caption, TYPE.body) : typePx(TYPE.body, TYPE.body), align: p.align === 'right' ? 'right' : p.align === 'centre' || p.align === 'center' ? 'center' : 'left', fill: colour(p.colour, 'ink') }));
      } else if (e.type === 'image' || e.type === 'product') {
        const fid = typeof p.file_id === 'string' ? p.file_id : null;
        g.add(new K.Rect({ width: e.w, height: e.h, fill: colour('sand', 'sand') }));
        if (fid) {
          const variant = visible.has(e.id) ? 'display' : 'thumb';
          const key = `${fid}:${variant}`;
          let img = images.current.get(key);
          if (!img) {
            img = new window.Image();
            img.onload = () => layer.batchDraw();
            img.src = fileSrc(fid, variant);
            images.current.set(key, img);
          }
          g.add(new K.Image({ image: img, width: e.w, height: e.h }));
        }
        if (p.made_with_ai) {
          const tag = new K.Label({ x: 8, y: 8 });
          tag.add(new K.Tag({ fill: colour('inverse', 'inverse'), cornerRadius: 4 }));
          tag.add(new K.Text({ text: 'Made with AI', fontSize: typePx(TYPE.caption, TYPE.body), padding: parseFloat(tok('--tv-space-4')) || 0, fill: colour('onInverse', 'onInverse') }));
          g.add(tag);
        }
      }
      g.setAttr('width', e.w);
      g.setAttr('height', e.h);
      (parent ?? layer).add(g);
      nodes.set(e.id, g);
      g.on('dragmove', () => {
        const guides = guidesRef.current;
        if (!guides || !snapOn) return;
        guides.destroyChildren();
        const others = [...doc.scene.values()].filter((o) => o.id !== e.id && !o.parent_id).map((o) => ({ x: o.x, y: o.y, w: o.w, h: o.h }));
        const s = scene.snap({ x: g.x(), y: g.y(), w: e.w, h: e.h }, others, { zoom: stageRef.current?.scaleX() ?? 1, grid: grid ? 20 : null });
        g.position({ x: g.x() + s.dx, y: g.y() + s.dy });
        for (const gl of s.guides)
          guides.add(new K.Line({ points: gl.axis === 'x' ? [gl.at, -1e5, gl.at, 1e5] : [-1e5, gl.at, 1e5, gl.at], stroke: colour('accent', 'accent'), strokeWidth: 1 / (stageRef.current?.scaleX() ?? 1) }));
        guides.batchDraw();
      });
      g.on('dragend', () => {
        guidesRef.current?.destroyChildren();
        apply([{ op: 'update', id: e.id, fields: { x: Math.round(g.x()), y: Math.round(g.y()) } }]);
      });
      g.on('transformend', () => {
        const sx = g.scaleX();
        const sy = g.scaleY();
        g.scale({ x: 1, y: 1 });
        apply([{ op: 'update', id: e.id, fields: { x: Math.round(g.x()), y: Math.round(g.y()), w: Math.max(1, Math.round(e.w * sx)), h: Math.max(1, Math.round(e.h * sy)), rotation: Math.round(g.rotation()) } }]);
      });
      g.on('dblclick dbltap', () => {
        if (canEdit && (e.type === 'text' || e.type === 'sticky')) setEditing({ id: e.id, text: typeof p.text === 'string' ? p.text : '' });
      });
    }
    const chosen = selected.map((s) => nodes.get(s)).filter((n): n is Konva.Group => !!n);
    tr.nodes(canEdit ? chosen.filter((n) => !doc.scene.get(n.id())?.locked) : []);
    tr.keepRatio(chosen.some((n) => ['image', 'product'].includes(doc.scene.get(n.id())?.type ?? '')));
    tr.moveToTop();
    layer.batchDraw();
  }, [doc, selected, canEdit, tool, snapOn, grid, apply, viewport]);

  // Stage pointer: create with a tool, select by click, pan with the hand or Space, zoom with Mod+wheel.
  useEffect(() => {
    const st = stageRef.current;
    if (!st || !doc) return;
    st.draggable(tool === 'hand' || space.current);
    const pointer = () => {
      const pos = st.getRelativePointerPosition() ?? { x: 0, y: 0 };
      return { x: Math.round(pos.x), y: Math.round(pos.y) };
    };
    st.off('click tap');
    st.on('click tap', (ev) => {
      // A right click also ends in a click event; the context menu handles it.
      if ((ev.evt as MouseEvent).button === 2) return;
      setMenu(null);
      if (!canEdit && tool !== 'select' && tool !== 'hand') return;
      if (tool === 'select') {
        const target = ev.target === st ? null : ev.target.findAncestor((n: Konva.Node) => !!n.id() && docRef.current?.scene.has(n.id()), true);
        const hit = target ? scene.selectable(docRef.current!.scene, target.id()) : null;
        const shift = (ev.evt as MouseEvent).shiftKey;
        setSelected((cur) => (hit ? (shift ? (cur.includes(hit) ? cur.filter((x) => x !== hit) : [...cur, hit]) : [hit]) : []));
        if (hit) {
          const el = docRef.current!.scene.get(hit)!;
          setAnnounce(`${el.type}${el.props.made_with_ai ? ', made with AI' : ''}, at ${Math.round(el.x)}, ${Math.round(el.y)}`);
        }
        return;
      }
      if (tool === 'hand') return;
      const at = pointer();
      const [w, h] = DEFAULT_SIZE[tool] ?? [200, 140];
      const top = scene.childrenOf(docRef.current!.scene, null).at(-1)?.z ?? 0;
      const newId = crypto.randomUUID();
      const base = { id: newId, parent_id: null, z: top + 1, x: at.x, y: at.y, w, h, rotation: 0, locked: false };
      const element =
        tool === 'frame'
          ? { ...base, type: 'frame' as const, props: { name: 'Frame', clip: true, fill: 'white' } }
          : tool === 'text'
            ? { ...base, type: 'text' as const, props: { text: 'Text', size: 'm', colour: 'ink' } }
            : tool === 'sticky'
              ? { ...base, type: 'sticky' as const, props: { text: '', colour: 'sand' } }
              : tool === 'line' || tool === 'arrow'
                ? { ...base, type: 'line' as const, props: { points: [0, 0, w, 0], arrow: tool === 'arrow', stroke: 'ink', stroke_width: 2 } }
                : { ...base, type: 'shape' as const, props: { shape: tool === 'ellipse' ? 'ellipse' : 'rectangle', fill: 'sage', stroke: 'none' } };
      apply([{ op: 'create', element }]);
      setSelected([newId]);
      setTool('select');
      if (tool === 'text' || tool === 'sticky') setEditing({ id: newId, text: element.props.text as string });
    });
    st.off('wheel');
    st.on('wheel', (ev) => {
      ev.evt.preventDefault();
      if (ev.evt.ctrlKey || ev.evt.metaKey) {
        const old = st.scaleX();
        const p = st.getPointerPosition() ?? { x: 0, y: 0 };
        const next = clampZoom(old * (ev.evt.deltaY > 0 ? 0.9 : 1.1));
        const anchor = { x: (p.x - st.x()) / old, y: (p.y - st.y()) / old };
        st.scale({ x: next, y: next });
        st.position({ x: p.x - anchor.x * next, y: p.y - anchor.y * next });
        setZoom(next);
      } else st.position({ x: st.x() - ev.evt.deltaX, y: st.y() - ev.evt.deltaY });
      st.batchDraw();
    });
    st.off('contextmenu');
    st.on('contextmenu', (ev) => {
      ev.evt.preventDefault();
      const target = ev.target === st ? null : ev.target.findAncestor((n: Konva.Node) => !!n.id() && docRef.current?.scene.has(n.id()), true);
      const hit = target ? scene.selectable(docRef.current!.scene, target.id()) : null;
      const ids = hit ? (selected.includes(hit) ? selected : [hit]) : [];
      if (hit && !selected.includes(hit)) setSelected([hit]);
      const box = host.current?.getBoundingClientRect();
      setMenu({ x: ev.evt.clientX - (box?.left ?? 0), y: ev.evt.clientY - (box?.top ?? 0), ids });
    });
  }, [doc, tool, canEdit, apply, selected]);

  const zoomTo = useCallback((to: 'in' | 'out' | 'fit' | 'selection' | '100') => {
    const st = stageRef.current;
    const d = docRef.current;
    if (!st || !d) return;
    if (to === 'in' || to === 'out') {
      const next = clampZoom(st.scaleX() * (to === 'in' ? 1.25 : 0.8));
      st.scale({ x: next, y: next });
      setZoom(next);
    } else if (to === '100') {
      st.scale({ x: 1, y: 1 });
      setZoom(1);
    } else {
      const ids = to === 'selection' && selected.length ? selected : [...d.scene.keys()];
      const r = scene.unionRect(ids.map((x) => scene.absoluteRect(d.scene, x)).filter((x): x is scene.Rect => !!x));
      if (!r) return;
      const next = clampZoom(Math.min(st.width() / (r.w + 80), st.height() / (r.h + 80)));
      st.scale({ x: next, y: next });
      st.position({ x: -r.x * next + 40, y: -r.y * next + 40 });
      setZoom(next);
    }
    st.batchDraw();
  }, [selected]);

  const run = useCallback(
    async (c: CanvasCommand) => {
      const d = docRef.current;
      if (!d) return;
      const sel = selected.filter((s) => d.scene.has(s));
      const write = canEdit;
      switch (c.kind) {
        case 'tool':
          return setTool(c.tool);
        case 'undo':
          return write && update(undoStep);
        case 'redo':
          return write && update(redoStep);
        case 'copy':
        case 'cut': {
          if (!sel.length) return;
          const data = scene.copyToClipboard(d.scene, sel);
          await navigator.clipboard?.writeText(JSON.stringify(data)).catch(() => undefined);
          if (c.kind === 'cut' && write) apply(sel.map((s) => ({ op: 'delete', id: s })));
          return;
        }
        case 'paste': {
          if (!write) return;
          const txt = await navigator.clipboard?.readText().catch(() => '');
          let data: unknown = null;
          try {
            data = JSON.parse(txt ?? '');
          } catch {
            return;
          }
          if (!scene.isClipboardData(data)) return;
          const top = scene.childrenOf(d.scene, null).at(-1)?.z ?? 0;
          const ops = scene.pasteOps(data, () => crypto.randomUUID(), 16, top);
          apply(ops);
          return setSelected(ops.filter((o) => o.op === 'create' && !o.element.parent_id).map((o) => (o as { element: { id: string } }).element.id));
        }
        case 'duplicate': {
          if (!write || !sel.length) return;
          const top = scene.childrenOf(d.scene, null).at(-1)?.z ?? 0;
          const ops = scene.pasteOps(scene.copyToClipboard(d.scene, sel), () => crypto.randomUUID(), 16, top);
          apply(ops);
          return setSelected(ops.filter((o) => o.op === 'create' && !o.element.parent_id).map((o) => (o as { element: { id: string } }).element.id));
        }
        case 'delete':
          if (!write || !sel.length) return;
          apply(sel.filter((s) => !d.scene.get(s)?.locked).map((s) => ({ op: 'delete', id: s })));
          return setSelected([]);
        case 'group': {
          if (!write || sel.length < 2) return;
          const rects = sel.map((s) => scene.absoluteRect(d.scene, s)!);
          const b = scene.unionRect(rects)!;
          const gid = crypto.randomUUID();
          const top = scene.childrenOf(d.scene, null).at(-1)?.z ?? 0;
          apply([
            { op: 'create', element: { id: gid, type: 'group', parent_id: null, z: top + 1, x: b.x, y: b.y, w: b.w, h: b.h, rotation: 0, props: {}, locked: false } },
            ...sel.map((s, i) => ({ op: 'update' as const, id: s, fields: { parent_id: gid, x: rects[i]!.x - b.x, y: rects[i]!.y - b.y } })),
          ]);
          return setSelected([gid]);
        }
        case 'ungroup': {
          if (!write) return;
          const groups = sel.filter((s) => d.scene.get(s)?.type === 'group');
          const ops: scene.SceneOp[] = [];
          for (const g of groups) {
            const gr = d.scene.get(g)!;
            for (const ch of scene.childrenOf(d.scene, g)) ops.push({ op: 'update', id: ch.id, fields: { parent_id: gr.parent_id, x: ch.x + gr.x, y: ch.y + gr.y } });
            ops.push({ op: 'delete', id: g });
          }
          return apply(ops);
        }
        case 'arrange':
          if (!write) return;
          return apply(sel.map((s) => ({ s, z: scene.zFor(d.scene, s, c.move) })).filter((x) => x.z !== null).map((x) => ({ op: 'reorder', id: x.s, z: x.z! })));
        case 'lock':
          if (!write) return;
          return apply(sel.map((s) => ({ op: 'update', id: s, fields: { locked: !d.scene.get(s)!.locked } })));
        case 'zoom':
          return zoomTo(c.to);
        case 'select_all':
          return setSelected(scene.childrenOf(d.scene, null).map((e) => e.id));
        case 'nudge':
          if (!write) return;
          return apply(sel.filter((s) => !d.scene.get(s)?.locked).map((s) => ({ op: 'update', id: s, fields: { x: d.scene.get(s)!.x + c.dx, y: d.scene.get(s)!.y + c.dy } })));
        case 'grid':
          return setGrid((g) => !g);
        case 'snap':
          return setSnapOn((v) => !v);
        case 'shortcuts':
          return setSheet(true);
        case 'escape':
          setMenu(null);
          setEditing(null);
          setTool('select');
          return setSelected([]);
      }
    },
    [selected, canEdit, update, apply, zoomTo],
  );

  const onKey = (e: React.KeyboardEvent) => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (e.key === ' ' && !typing) {
      space.current = true;
      stageRef.current?.draggable(true);
    }
    const c = commandFor(e, { mac: isMac(), typing });
    if (!c) return;
    e.preventDefault();
    void run(c);
  };
  const onKeyUp = (e: React.KeyboardEvent) => {
    if (e.key === ' ') {
      space.current = false;
      stageRef.current?.draggable(tool === 'hand');
    }
  };

  // Drop or paste pictures: uploaded as `canvas_asset`, then placed by the server.
  const placeFiles = async (files: File[], at: { x: number; y: number }) => {
    for (const f of files.filter((x) => x.type.startsWith('image/'))) {
      const fileId = await uploadCanvasAsset(f);
      if (!fileId) {
        setAnnounce(`${f.name} could not be added. Try again.`);
        continue;
      }
      const r = await importInto(id, { source: 'file', file_id: fileId, x: at.x, y: at.y });
      if (r.ok) {
        const created = r.data.elements;
        update((s) => {
          const next = new Map(s.scene);
          for (const e of created) {
            const { file_id: _f, ...rest } = e;
            next.set(e.id, rest);
          }
          return { ...s, scene: next, version: Math.max(s.version, r.data.version) };
        });
      }
    }
  };

  if (failed)
    return (
      <div className={styles.state} role="alert">
        <p>This canvas is not available. It may have been deleted, or you may no longer have access.</p>
        <Link href="/canvas">All canvases</Link>
      </div>
    );

  const outline = doc ? scene.drawOrder(doc.scene) : [];
  return (
    <div className={styles.editor}>
      <header className={styles.topBar}>
        <Link href="/canvas" className={styles.back}>
          <Icon name="chevron-left" size={16} /> All canvases
        </Link>
        <h1 className={styles.title}>{meta?.title ?? 'Canvas'}</h1>
        <div className={styles.topActions} role="toolbar" aria-label="Edit">
          <button type="button" className={styles.iconButton} onClick={() => void run({ kind: 'undo' })} disabled={!canEdit || !doc?.history.past.length} title="Undo (Mod+Z)" aria-label="Undo">
            <Icon name="undo" size={16} />
          </button>
          <button type="button" className={styles.iconButton} onClick={() => void run({ kind: 'redo' })} disabled={!canEdit || !doc?.history.future.length} title="Redo (Mod+Shift+Z)" aria-label="Redo">
            <Icon name="redo" size={16} />
          </button>
          <button type="button" className={styles.iconButton} onClick={() => zoomTo('out')} aria-label="Zoom out">
            <Icon name="zoom-out" size={16} />
          </button>
          <span className={styles.zoom} aria-live="polite">{Math.round(zoom * 100)}%</span>
          <button type="button" className={styles.iconButton} onClick={() => zoomTo('in')} aria-label="Zoom in">
            <Icon name="zoom-in" size={16} />
          </button>
          <button type="button" className={styles.textButton} onClick={() => zoomTo('fit')}>Fit</button>
          <button type="button" className={styles.textButton} onClick={() => setSheet(true)} aria-haspopup="dialog">Shortcuts</button>
          <span className={styles.saveState} role="status">{doc ? SAVE_WORDS[doc.status] : 'Loading'}</span>
        </div>
      </header>
      <div className={styles.body}>
        <nav className={styles.rail} aria-label="Tools">
          {TOOLS.filter((t) => canEdit || t.tool === 'select' || t.tool === 'hand').map((t) => (
            <button key={t.tool} type="button" className={styles.toolButton} aria-pressed={tool === t.tool} title={`${t.label} (${t.key})`} aria-label={`${t.label} (${t.key})`} onClick={() => setTool(t.tool)} data-tool={t.tool}>
              <Icon name={t.icon} size={20} />
            </button>
          ))}
        </nav>
        <div
          className={styles.stage}
          tabIndex={0}
          role="application"
          aria-label="Canvas. Press question mark for keyboard shortcuts."
          aria-roledescription="canvas"
          onKeyDown={onKey}
          onKeyUp={onKeyUp}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const st = stageRef.current;
            const box = host.current?.getBoundingClientRect();
            const s = st?.scaleX() ?? 1;
            void placeFiles([...e.dataTransfer.files], { x: Math.round(((e.clientX - (box?.left ?? 0)) - (st?.x() ?? 0)) / s), y: Math.round(((e.clientY - (box?.top ?? 0)) - (st?.y() ?? 0)) / s) });
          }}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (files.length) void placeFiles(files, { x: 40, y: 40 });
          }}
          data-testid="canvas-stage"
        >
          <div ref={host} className={styles.konva} />
          {editing ? (
            <textarea
              className={styles.textEdit}
              aria-label="Edit text"
              autoFocus
              value={editing.text}
              onChange={(e) => setEditing({ ...editing, text: e.target.value })}
              onBlur={() => {
                apply([{ op: 'update', id: editing.id, fields: { props: { ...docRef.current!.scene.get(editing.id)!.props, text: editing.text.slice(0, 2000) } } }]);
                setEditing(null);
              }}
            />
          ) : null}
          {menu ? <ContextMenu menu={menu} canEdit={!!canEdit} onPick={(c) => { setMenu(null); void run(c); }} /> : null}
        </div>
        <aside className={styles.outline} aria-label="Outline">
          <h2 className={styles.panelTitle}>Outline</h2>
          {outline.length === 0 ? <p className={styles.muted}>Nothing here yet. Pick a tool and click the canvas, or drop a picture.</p> : null}
          <ul className={styles.outlineList}>
            {outline.map((e) => (
              <li key={e.id} style={{ paddingLeft: `${(scene.absoluteRect(doc!.scene, e.id) && e.parent_id ? 12 : 0)}px` }}>
                <button type="button" className={styles.outlineItem} aria-pressed={selected.includes(e.id)} onClick={() => setSelected([e.id])}>
                  {(typeof e.props.name === 'string' ? e.props.name : typeof e.props.text === 'string' ? e.props.text : e.type).slice(0, 40) || e.type}
                  {e.locked ? ' · locked' : ''}
                  {e.props.made_with_ai ? ' · Made with AI' : ''}
                </button>
              </li>
            ))}
          </ul>
        </aside>
      </div>
      <p className="visually-hidden" aria-live="polite">{announce}</p>
      {doc?.status === 'conflict' && doc.conflict ? (
        <div role="alertdialog" aria-modal="true" aria-labelledby="conflict-title" className={styles.dialog}>
          <h2 id="conflict-title">Someone else changed this at the same time</h2>
          <p>{doc.conflict.fields.length} change{doc.conflict.fields.length === 1 ? '' : 's'} clashed. Keep yours, or take theirs.</p>
          <div className={styles.dialogActions}>
            <button type="button" className={styles.textButton} onClick={() => update(keepTheirs)}>Keep theirs</button>
            <button type="button" className={styles.primary} onClick={() => update(keepMine)}>Keep mine</button>
          </div>
        </div>
      ) : null}
      {doc?.status === 'offline' ? (
        <div role="status" className={styles.banner}>
          Saved on this device. We could not reach Tatva.{' '}
          <button type="button" className={styles.textButton} onClick={() => update((s) => ({ ...s, retries: 0, status: 'unsaved' }))}>Retry</button>
        </div>
      ) : null}
      {sheet ? (
        <div role="dialog" aria-modal="true" aria-labelledby="sheet-title" className={styles.dialog} onKeyDown={(e) => e.key === 'Escape' && setSheet(false)}>
          <h2 id="sheet-title">Keyboard shortcuts</h2>
          <table className={styles.sheet}>
            <thead>
              <tr><th scope="col">Action</th><th scope="col">Keys</th><th scope="col">Without the keyboard</th></tr>
            </thead>
            <tbody>
              {SHORTCUT_ROWS.map((r) => (
                <tr key={r.action}><td>{r.action}</td><td>{r.keys.replaceAll('Mod', isMac() ? 'Cmd' : 'Ctrl')}</td><td>{r.other}</td></tr>
              ))}
            </tbody>
          </table>
          <button type="button" className={styles.primary} autoFocus onClick={() => setSheet(false)}>Close</button>
        </div>
      ) : null}
    </div>
  );
}

/** 09 section 5: the context menu by target; items for features not built yet are absent. */
export function menuItems(ids: string[], canEdit: boolean): { label: string; command: CanvasCommand }[] {
  if (!canEdit) return ids.length ? [{ label: 'Copy', command: { kind: 'copy' } }] : [{ label: 'Select all', command: { kind: 'select_all' } }, { label: 'Zoom to fit', command: { kind: 'zoom', to: 'fit' } }];
  if (!ids.length)
    return [
      { label: 'Paste', command: { kind: 'paste' } },
      { label: 'Select all', command: { kind: 'select_all' } },
      { label: 'Zoom to fit', command: { kind: 'zoom', to: 'fit' } },
    ];
  return [
    { label: 'Copy', command: { kind: 'copy' } },
    { label: 'Cut', command: { kind: 'cut' } },
    { label: 'Duplicate', command: { kind: 'duplicate' } },
    { label: 'Bring forward', command: { kind: 'arrange', move: 'forward' } },
    { label: 'Send backward', command: { kind: 'arrange', move: 'backward' } },
    { label: 'Bring to front', command: { kind: 'arrange', move: 'front' } },
    { label: 'Send to back', command: { kind: 'arrange', move: 'back' } },
    ...(ids.length > 1 ? [{ label: 'Group', command: { kind: 'group' } as CanvasCommand }] : [{ label: 'Ungroup', command: { kind: 'ungroup' } as CanvasCommand }]),
    { label: 'Lock or unlock', command: { kind: 'lock' } },
    { label: 'Delete', command: { kind: 'delete' } },
  ];
}

function ContextMenu({ menu, canEdit, onPick }: { menu: NonNullable<Menu>; canEdit: boolean; onPick: (c: CanvasCommand) => void }) {
  return (
    <ul role="menu" className={styles.menu} style={{ left: menu.x, top: menu.y }} aria-label="Canvas menu">
      {menuItems(menu.ids, canEdit).map((m) => (
        <li key={m.label} role="none">
          <button type="button" role="menuitem" className={styles.menuItem} onClick={() => onPick(m.command)}>
            {m.label}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Errors from the op route, for tests. */
export const conflictOf = (body: unknown) => ErrorEnvelope.safeParse(body);
export type { CanvasOp };
