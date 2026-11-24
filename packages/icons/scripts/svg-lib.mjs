// Shared by build.mjs, check.mjs and sheet.mjs (G-02). Parses the small SVG subset the Tatva
// drawings use and runs the automated part of the grid checklist
// (docs/design-system/ICON_SPECIFICATION.md section 10, items 1 to 5, plus the straight-stroke
// half of item 7). Plain Node, no dependencies.

/** Section 4: canvas, padding and stroke per optical size. */
export const SIZES = {
  16: { padding: 1, stroke: 1.25 },
  20: { padding: 2, stroke: 1.5 },
  24: { padding: 2, stroke: 1.5 },
  32: { padding: 2, stroke: 2 },
};

const ALLOWED_TAGS = new Set(['svg', 'path', 'rect']);
const BANNED_ATTRS = ['width', 'height', 'style', 'class', 'id', 'transform'];
const EPS = 0.011;

/** Security gate (prompt section 8): no script, no event handlers, no external references. */
export function securityProblems(text) {
  const out = [];
  if (/<script/i.test(text)) out.push('contains <script>');
  if (/\son[a-z]+\s*=/i.test(text)) out.push('contains an on* event attribute');
  if (/(xlink:)?href\s*=/i.test(text)) out.push('contains an href reference');
  if (/url\(/i.test(text)) out.push('contains a url() reference');
  if (/<!ENTITY|<!DOCTYPE/i.test(text)) out.push('contains a DOCTYPE or entity');
  if (/data:/i.test(text)) out.push('contains a data: URI');
  return out;
}

/** Parse a flat SVG (root plus self-closing children, as the drawings and SVGO output are). */
export function parseSvg(text) {
  const src = text
    .replace(/<\?xml[^>]*>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  const tags = [...src.matchAll(/<\s*(\/?)([a-zA-Z:]+)([^>]*?)(\/?)\s*>/g)];
  const elements = [];
  let root = null;
  for (const m of tags) {
    const [, closing, tag, rawAttrs] = m;
    if (closing) continue;
    const attrs = {};
    for (const a of rawAttrs.matchAll(/([a-zA-Z:-]+)\s*=\s*"([^"]*)"/g)) attrs[a[1]] = a[2];
    const el = { tag, attrs };
    if (tag === 'svg' && !root) root = el;
    else elements.push(el);
  }
  const textContent = src.replace(/<[^>]*>/g, '').trim();
  return { root, elements, textContent };
}

// ---- path data -------------------------------------------------------------------------------

function tokenize(d) {
  const re = /([MmLlHhVvZzAaCcSsQqTt])|(-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/g;
  const out = [];
  for (const m of d.matchAll(re)) out.push(m[1] ? m[1] : Number(m[2]));
  return out;
}

/** Numbers written in the path data, as text, for the two-decimal rule. */
export function pathNumbers(d) {
  return [...d.matchAll(/-?(?:\d+\.?\d*|\.\d+)/g)].map((m) => m[0]);
}

function arcPoints(x1, y1, rx, ry, phi, large, sweep, x2, y2) {
  // SVG arc to centre parameterisation (W3C SVG 1.1 F.6.5), sampled every 5 degrees.
  const rad = (phi * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  let r1 = Math.abs(rx);
  let r2 = Math.abs(ry);
  const lambda = (x1p * x1p) / (r1 * r1) + (y1p * y1p) / (r2 * r2);
  if (lambda > 1) {
    r1 *= Math.sqrt(lambda);
    r2 *= Math.sqrt(lambda);
  }
  const num = r1 * r1 * r2 * r2 - r1 * r1 * y1p * y1p - r2 * r2 * x1p * x1p;
  const den = r1 * r1 * y1p * y1p + r2 * r2 * x1p * x1p;
  let co = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) co = -co;
  const cxp = (co * r1 * y1p) / r2;
  const cyp = (-co * r2 * x1p) / r1;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1p - cxp) / r1, (y1p - cyp) / r2);
  let dt = ang((x1p - cxp) / r1, (y1p - cyp) / r2, (-x1p - cxp) / r1, (-y1p - cyp) / r2);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const steps = Math.max(2, Math.ceil(Math.abs(dt) / (Math.PI / 36)));
  const pts = [];
  for (let i = 1; i <= steps; i++) {
    const t = t1 + (dt * i) / steps;
    const ex = r1 * Math.cos(t);
    const ey = r2 * Math.sin(t);
    pts.push([cos * ex - sin * ey + cx, sin * ex + cos * ey + cy]);
  }
  return pts;
}

/**
 * Flatten path data into subpaths. Each subpath is a list of points; `corner` marks a vertex
 * where two straight segments meet (miter joins are tested there); `straight` lists the axis
 * aligned straight segments for the pixel-snapping test.
 */
export function flattenPath(d) {
  const t = tokenize(d);
  const subpaths = [];
  let cur = null;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let cmd = '';
  let i = 0;
  const num = () => {
    const v = t[i++];
    if (typeof v !== 'number') throw new Error(`path data: expected a number in "${d}"`);
    return v;
  };
  const lineTo = (nx, ny) => {
    cur.points.push({ x: nx, y: ny, kind: 'line' });
    x = nx;
    y = ny;
  };
  while (i < t.length) {
    if (typeof t[i] === 'string') cmd = t[i++];
    const rel = cmd === cmd.toLowerCase();
    switch (cmd.toUpperCase()) {
      case 'M': {
        const nx = num() + (rel ? x : 0);
        const ny = num() + (rel ? y : 0);
        cur = { points: [{ x: nx, y: ny, kind: 'move' }], closed: false };
        subpaths.push(cur);
        x = sx = nx;
        y = sy = ny;
        cmd = rel ? 'l' : 'L';
        break;
      }
      case 'L':
        lineTo(num() + (rel ? x : 0), num() + (rel ? y : 0));
        break;
      case 'H':
        lineTo(num() + (rel ? x : 0), y);
        break;
      case 'V':
        lineTo(x, num() + (rel ? y : 0));
        break;
      case 'Z':
        if (cur && (Math.abs(x - sx) > EPS || Math.abs(y - sy) > EPS)) lineTo(sx, sy);
        if (cur) cur.closed = true;
        x = sx;
        y = sy;
        break;
      case 'A': {
        const rx = num();
        const ry = num();
        const phi = num();
        const large = num();
        const sweep = num();
        const nx = num() + (rel ? x : 0);
        const ny = num() + (rel ? y : 0);
        for (const [px, py] of arcPoints(x, y, rx, ry, phi, large, sweep, nx, ny))
          cur.points.push({ x: px, y: py, kind: 'arc' });
        x = nx;
        y = ny;
        break;
      }
      default:
        throw new Error(
          `path data: command ${cmd} is not used by Tatva drawings (lines and true arcs only)`,
        );
    }
  }
  return subpaths;
}

// ---- checklist ---------------------------------------------------------------------------------

const decimals = (s) => (s.includes('.') ? s.split('.')[1].replace(/0+$/, '').length : 0);

/**
 * Run checklist items 1 to 5 (and the straight-stroke snapping half of item 7) on one drawing.
 * `size` is the optical size (16, 20, 24 or 32); `variant` is 'outline' or 'fill'; `outline`
 * is the parsed outline drawing when checking a filled variant (item 3, silhouette).
 * Returns a list of problems; empty means the drawing passes the automated lines.
 */
export function checkDrawing(text, { size, variant, outline }) {
  const problems = [...securityProblems(text)];
  const spec = SIZES[size];
  if (!spec) return [`size ${size} is not one of 16, 20, 24, 32`];
  const { root, elements, textContent } = parseSvg(text);
  if (!root) return ['no <svg> root'];
  const w = spec.stroke;
  const live = [spec.padding, size - spec.padding];

  // 1. viewBox and banned attributes.
  if (root.attrs.viewBox !== `0 0 ${size} ${size}`)
    problems.push(`1: viewBox must be "0 0 ${size} ${size}"`);
  // width and height are banned on the root (the Icon sets the size); a dot rect needs its own.
  for (const el of [root, ...elements])
    for (const a of BANNED_ATTRS)
      if (a in el.attrs && !(el.tag === 'rect' && (a === 'width' || a === 'height')))
        problems.push(`1: <${el.tag}> has a ${a} attribute`);

  // 2. stroke settings on the root, never overridden below.
  const want = {
    'stroke-width': String(w),
    'stroke-linecap': 'square',
    'stroke-linejoin': 'miter',
    'stroke-miterlimit': '4',
  };
  for (const [k, v] of Object.entries(want))
    if (root.attrs[k] !== v)
      problems.push(`2: root ${k} must be "${v}" (found "${root.attrs[k] ?? 'none'}")`);
  if (root.attrs.fill !== 'none') problems.push('2: root fill must be "none"');
  if (root.attrs.stroke !== 'currentColor') problems.push('2: root stroke must be currentColor');
  for (const el of elements)
    for (const k of Object.keys(want))
      if (k in el.attrs) problems.push(`2: <${el.tag}> overrides ${k}`);

  // 5. element types, text, decimals.
  for (const el of elements)
    if (!ALLOWED_TAGS.has(el.tag))
      problems.push(
        `5: <${el.tag}> is not allowed (paths and 2 by 2 dots only; no raster, text, clip paths or masks)`,
      );
  if (textContent) problems.push('5: has text content');
  for (const el of elements) {
    for (const [k, v] of Object.entries(el.attrs)) {
      const nums = k === 'd' ? pathNumbers(v) : /^-?[\d.]+$/.test(v) ? [v] : [];
      for (const n of nums)
        if (decimals(n) > 2) problems.push(`5: ${k} has more than two decimals (${n})`);
    }
  }

  // 3 and 4. fills, geometry.
  const inside = (v, lo, hi) => v >= lo - EPS && v <= hi + EPS;
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const grow = (px, py) => {
    box.x0 = Math.min(box.x0, px);
    box.y0 = Math.min(box.y0, py);
    box.x1 = Math.max(box.x1, px);
    box.y1 = Math.max(box.y1, py);
  };
  const fills = [];
  for (const el of elements) {
    const filled = el.attrs.fill && el.attrs.fill !== 'none';
    if (filled && el.attrs.fill !== 'currentColor')
      problems.push(`3: <${el.tag}> fill must be currentColor`);
    if (el.attrs.stroke && !['none', 'currentColor'].includes(el.attrs.stroke))
      problems.push(`2: <${el.tag}> stroke must be currentColor or none`);
    if (el.tag === 'rect') {
      const [rx, ry, rw, rh] = ['x', 'y', 'width', 'height'].map((k) => Number(el.attrs[k] ?? 0));
      if (!(
        filled &&
        el.attrs.stroke === 'none' &&
        rw === 2 * (size / 24) &&
        rh === 2 * (size / 24)
      ))
        problems.push('3: a rect is allowed only as a filled 2 by 2 dot square with no stroke');
      if (
        !inside(rx, ...live) ||
        !inside(rx + rw, ...live) ||
        !inside(ry, ...live) ||
        !inside(ry + rh, ...live)
      )
        problems.push(`4: dot at ${rx},${ry} leaves the live area`);
      grow(rx, ry);
      grow(rx + rw, ry + rh);
      continue;
    }
    if (el.tag !== 'path') continue;
    if (filled && variant === 'outline')
      problems.push('3: outline drawings have no fill except 2 by 2 dots');
    const stroked = el.attrs.stroke !== 'none';
    let subs;
    try {
      subs = flattenPath(el.attrs.d ?? '');
    } catch (e) {
      problems.push(`5: ${e.message}`);
      continue;
    }
    for (const sp of subs) {
      const pts = sp.points;
      for (const p of pts) {
        grow(p.x, p.y);
        if (
          stroked &&
          (!inside(p.x - w / 2, ...live) ||
            !inside(p.x + w / 2, ...live) ||
            !inside(p.y - w / 2, ...live) ||
            !inside(p.y + w / 2, ...live))
        )
          problems.push(`4: stroke at ${p.x.toFixed(2)},${p.y.toFixed(2)} leaves the live area`);
        if (filled) fills.push(p);
      }
      if (!stroked) continue;
      // Straight axis-aligned strokes: outer edge on a whole pixel at 1x (section 5.1 and 5.2).
      for (let k = 1; k < pts.length; k++) {
        const a = pts[k - 1];
        const b = pts[k];
        if (b.kind !== 'line') continue;
        // Section 5.1: the outer edge lands on a whole pixel, so the centre sits on .25 or .75
        // for a 1.5 stroke (either edge may be the outer one).
        const whole = (v) => Math.abs(v - Math.round(v)) < EPS;
        const snapped = (c) => whole(c - w / 2) || whole(c + w / 2);
        if (Math.abs(a.y - b.y) < EPS && Math.abs(a.x - b.x) > EPS && !snapped(a.y))
          problems.push(`7: horizontal stroke at y ${a.y} is not pixel-snapped`);
        if (Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) > EPS && !snapped(a.x))
          problems.push(`7: vertical stroke at x ${a.x} is not pixel-snapped`);
      }
      // Miter joins (limit 4): the tip must stay in the live area.
      const n = pts.length;
      const lineAt = (k) => pts[k] && pts[k].kind !== 'arc';
      for (let k = 0; k < n; k++) {
        let prev;
        let next;
        if (k > 0 && k < n - 1) {
          prev = pts[k - 1];
          next = pts[k + 1];
        } else if (sp.closed && (k === 0 || k === n - 1)) {
          prev = pts[n - 2];
          next = pts[1];
        } else continue;
        if (!lineAt(k) && pts[k].kind !== 'move') continue;
        if (pts[k + 1] && pts[k + 1].kind === 'arc') continue;
        const v = pts[k];
        const ax = prev.x - v.x;
        const ay = prev.y - v.y;
        const bx = next.x - v.x;
        const by = next.y - v.y;
        const la = Math.hypot(ax, ay);
        const lb = Math.hypot(bx, by);
        if (la < EPS || lb < EPS) continue;
        const cosT = (ax * bx + ay * by) / (la * lb);
        const theta = Math.acos(Math.max(-1, Math.min(1, cosT)));
        if (theta > Math.PI - 0.01) continue;
        const ratio = 1 / Math.sin(theta / 2);
        if (ratio > 4) continue; // bevelled by the limit
        let ox = -(ax / la + bx / lb);
        let oy = -(ay / la + by / lb);
        const lo = Math.hypot(ox, oy);
        ox /= lo;
        oy /= lo;
        const tx = v.x + (ox * w * ratio) / 2;
        const ty = v.y + (oy * w * ratio) / 2;
        if (!inside(tx, ...live) || !inside(ty, ...live))
          problems.push(
            `4: miter tip at ${v.x},${v.y} reaches ${tx.toFixed(2)},${ty.toFixed(2)}, outside the live area`,
          );
      }
      // Square caps on open ends: the cap may cross the padding but must stay on the canvas.
      if (!sp.closed && n > 1) {
        for (const [e, f] of [
          [pts[0], pts[1]],
          [pts[n - 1], pts[n - 2]],
        ]) {
          const dx = e.x - f.x;
          const dy = e.y - f.y;
          const l = Math.hypot(dx, dy) || 1;
          const ux = dx / l;
          const uy = dy / l;
          for (const s of [-1, 1]) {
            const cx = e.x + (ux * w) / 2 + (s * -uy * w) / 2;
            const cy = e.y + (uy * w) / 2 + (s * ux * w) / 2;
            if (!inside(cx, 0, size) || !inside(cy, 0, size))
              problems.push(`4: cap end at ${e.x},${e.y} leaves the canvas`);
          }
        }
      }
    }
  }
  if (variant === 'fill' && outline) {
    // 3. A filled variant fills only inside the outline's silhouette (bounding box test).
    const o = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const el of outline.elements) {
      if (el.tag !== 'path') continue;
      for (const sp of flattenPath(el.attrs.d ?? ''))
        for (const p of sp.points) {
          o.x0 = Math.min(o.x0, p.x);
          o.y0 = Math.min(o.y0, p.y);
          o.x1 = Math.max(o.x1, p.x);
          o.y1 = Math.max(o.y1, p.y);
        }
    }
    for (const p of fills)
      if (!inside(p.x, o.x0, o.x1) || !inside(p.y, o.y0, o.y1)) {
        problems.push(
          `3: fill at ${p.x.toFixed(2)},${p.y.toFixed(2)} leaves the outline silhouette`,
        );
        break;
      }
    if (!fills.length) problems.push('3: a .fill.svg must fill something');
  }
  return [...new Set(problems)];
}
