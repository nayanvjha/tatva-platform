import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emToPx, tokens } from './index';

const root = join(__dirname, '..');
const OUTPUTS = [
  'src/generated.ts',
  'css/tatva-tokens.css',
  'css/tatva-workspace.css',
  'css/tatva-dark.css',
];

/** Copies the generator and its outputs, so a hand edit never touches the real files. */
function withCopy(fn: (tmp: string, check: () => void) => void) {
  const tmp = mkdtempSync(join(tmpdir(), 'tatva-tokens-'));
  try {
    for (const rel of ['scripts', 'src', 'css']) mkdirSync(join(tmp, rel));
    for (const rel of ['scripts/generate.mjs', 'src/tatva-tokens.json', ...OUTPUTS])
      copyFileSync(join(root, rel), join(tmp, rel));
    fn(tmp, () => {
      execFileSync('node', [join(tmp, 'scripts/generate.mjs'), '--check'], { stdio: 'pipe' });
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

describe('design tokens', () => {
  it('every output matches tatva-tokens.json (no hand edits, no stale output)', () => {
    expect(() =>
      execFileSync('node', [join(root, 'scripts/generate.mjs'), '--check'], { stdio: 'pipe' }),
    ).not.toThrow();
  });

  it('tatva-tokens.css is generated: --check fails on a hand edit (G-01, TD-46)', () => {
    withCopy((tmp, check) => {
      expect(check).not.toThrow();
      const css = join(tmp, 'css/tatva-tokens.css');
      writeFileSync(css, readFileSync(css, 'utf8').replace('#F9F6EE', '#FFFFFF'));
      expect(check).toThrow();
    });
  });

  it('the main CSS primitive colours equal the JSON colours (web and native cannot drift)', () => {
    const css = readFileSync(join(root, 'css/tatva-tokens.css'), 'utf8');
    const declared = new Map(
      [...css.matchAll(/--tv-color-([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]!.trim()]),
    );
    const resolveCss = (v: string): string => {
      const alias = /^var\(--tv-color-([a-z0-9-]+)\)$/.exec(v);
      return alias ? resolveCss(declared.get(alias[1])!) : v;
    };
    const jsonColours = Object.entries(tokens.color).filter(([, v]) => v.startsWith('#'));
    expect(jsonColours.length).toBeGreaterThan(30);
    for (const [name, hex] of jsonColours)
      expect({ name, hex: resolveCss(declared.get(name) ?? '').toUpperCase() }).toEqual({
        name,
        hex: hex.toUpperCase(),
      });
  });

  it('keeps every --tv-* name shipped before G-01', () => {
    const css = readFileSync(join(root, 'css/tatva-tokens.css'), 'utf8');
    for (const name of [
      '--tv-color-ws-green',
      '--tv-bg-page',
      '--tv-action-primary-bg',
      '--tv-type-title-1-size',
      '--tv-radius-ctl',
      '--tv-radius-field',
      '--tv-layout-gutter',
      '--tv-layout-nav-height',
      '--tv-button-height-md',
      '--tv-otp-cell-width',
      '--tv-border-width-focus',
      '--tv-motion-easing-enter',
      '--tv-shadow-lift',
      '--tv-z-toast',
    ])
      expect(css, name).toContain(`${name}:`);
  });

  it('adds the G-01 grid, ratio, display, motion and radius tokens', () => {
    expect(tokens.layout.columns).toEqual({ compact: 4, md: 8, lg: 12, xl: 12, '2xl': 12 });
    expect(tokens.layout.margin).toEqual({ compact: 16, md: 32, lg: 40, xl: 64, '2xl': 80 });
    expect(tokens.layout['column-gap']).toEqual({ compact: 16, md: 24, lg: 24, xl: 32, '2xl': 32 });
    expect(tokens.breakpoint['2xl']).toBe(1536);
    expect(tokens.ratio).toEqual({
      portrait: '4 / 5',
      landscape: '3 / 2',
      wide: '16 / 9',
      square: '1 / 1',
      panorama: '21 / 9',
    });
    expect(tokens.type.desktop['display-xl'].fontSize).toBe(72);
    expect(tokens.type.desktop['display-l'].fontSize).toBe(56);
    expect(tokens.type.mobile['pull-quote'].fontSize).toBe(22);
    expect(tokens.type.mobile.credit.fontSize).toBe(13);
    expect(tokens.space['160']).toBe(160);
    expect(tokens.motion.duration.canvas).toBe(0);
    expect(tokens.motion.easing.exit).toEqual([0.4, 0, 1, 1]);
  });

  it('D-G-11 and D-G-12 decided (section 8.1): kit roles switched, shipped names unchanged', () => {
    expect(tokens.semantic.action.primary.bg).toBe(tokens.color.brand);
    expect(tokens.semantic.action.forest.bg).toBe(tokens.color.forest);
    expect(tokens.semantic.action.forest['bg-pressed']).toBe(tokens.color.forest);
    expect(tokens.radius.control).toBe(4);
    expect(tokens.radius.float).toBe(8);
    expect(tokens.radius.ctl).toBe(9999);
    expect(tokens.radius.none).toBe(0);
    expect(tokens.layout.gutter.compact).toBe(20);
  });

  it('dark set ships off: only :root[data-theme="dark"] or the guarded media block apply it', () => {
    const css = readFileSync(join(root, 'css/tatva-dark.css'), 'utf8');
    const selectors = [...css.matchAll(/^[ \t]*([^\s/*@][^{\n]*)\{/gm)].map((m) => m[1]!.trim());
    expect(selectors).toEqual([':root[data-theme="dark"]', ':root:not([data-theme="light"])']);
    expect(css).toContain('@media (prefers-color-scheme: dark)');
    expect(css).not.toMatch(/filter:|invert\(|brightness\(/);
  });

  it('resolves semantic aliases to primitives', () => {
    expect(tokens.semantic.action.primary.bg).toBe(tokens.color.brand);
    expect(tokens.semantic.text.primary).toBe(tokens.color['ink-1']);
    expect(tokens.type.mobile.body.fontSize).toBe(15);
  });

  it('converts em letter-spacing to points', () => {
    expect(emToPx('-0.02em', 32)).toBe(-0.64);
    expect(emToPx('0em', 15)).toBe(0);
    expect(() => emToPx('2px', 10)).toThrow();
  });
});
