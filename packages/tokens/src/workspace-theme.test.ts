import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { contrastRatio, relativeLuminance, tokens } from './index';

// AI Redesign workspace theme (D-ARD-03, prompt 02). Every ratio below is computed with the
// WCAG 2.2 formula in contrast.ts; the numbers in the prompt are expectations, not truth.

const root = join(__dirname, '..');
const cssFile = join(root, 'css/tatva-workspace.css');
const ws = tokens.theme.workspace;
const c = tokens.color;

type Tree = { [key: string]: string | Tree };

function leaves(node: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(node)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out.set(path, value);
    else for (const [p, v] of leaves(value, path)) out.set(p, v);
  }
  return out;
}

const semanticLeaves = leaves(tokens.semantic);
const workspaceLeaves = leaves(ws);

const AA_TEXT = 4.5;
const NON_TEXT = 3;
const round = (n: number) => Math.round(n * 100) / 100;

const printed: { pair: string; fg: string; bg: string; ratio: number; need: string }[] = [];
function ratio(pair: string, fg: string, bg: string, need: string): number {
  const r = round(contrastRatio(fg, bg));
  printed.push({ pair, fg, bg, ratio: r, need });
  return r;
}

describe('contrast functions (WCAG 2.2)', () => {
  it('match the reference end points', () => {
    expect(relativeLuminance('#FFFFFF')).toBeCloseTo(1, 6);
    expect(relativeLuminance('#000000')).toBe(0);
    expect(round(contrastRatio('#000000', '#FFFFFF'))).toBe(21);
    expect(contrastRatio('#FFF', '#FFFFFF')).toBe(1);
    expect(contrastRatio('#1A3830', '#F0EAD6')).toBe(contrastRatio('#F0EAD6', '#1A3830'));
    expect(() => relativeLuminance('rgba(0,0,0,1)')).toThrow();
  });
});

describe('workspace theme', () => {
  afterEach(() => {
    if (printed.length) {
      // Printed so the report and 05-DESIGN-SYSTEM.md copy the computed table, not a typed one.
      process.stdout.write(
        `${printed.map((p) => `${p.pair}: ${p.fg} on ${p.bg} = ${p.ratio} (${p.need})`).join('\n')}\n`,
      );
      printed.length = 0;
    }
  });

  it('has exactly the same leaf paths as semantic (shape parity)', () => {
    expect([...workspaceLeaves.keys()]).toEqual([...semanticLeaves.keys()]);
    expect(workspaceLeaves.size).toBeGreaterThan(50);
  });

  it('text pairs pass AA 4.5:1 on page, subtle and card grounds', () => {
    const grounds = {
      'bg.page': ws.bg.page,
      'bg.subtle': ws.bg.subtle,
      'surface.card': ws.surface.card,
    };
    const texts: Record<string, string> = {
      'text.primary': ws.text.primary,
      'text.secondary': ws.text.secondary,
      'text.tertiary': ws.text.tertiary,
      'text.link': ws.text.link,
    };
    for (const [tone, value] of Object.entries(ws.status))
      texts[`status.${tone}.text`] = value.text;
    expect(Object.keys(texts)).toHaveLength(9);
    for (const [textName, fg] of Object.entries(texts)) {
      for (const [groundName, bg] of Object.entries(grounds)) {
        const r = ratio(`${textName} on ${groundName}`, fg, bg, 'AA 4.5');
        expect({ pair: `${textName} on ${groundName}`, pass: r >= AA_TEXT }).toEqual({
          pair: `${textName} on ${groundName}`,
          pass: true,
        });
      }
    }
    for (const [bgName, bg] of [
      ['action.primary.bg', ws.action.primary.bg],
      ['action.primary.bg-hover', ws.action.primary['bg-hover']],
    ] as const) {
      const r = ratio(`text.on-action on ${bgName}`, ws.text['on-action'], bg, 'AA 4.5');
      expect(r).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });

  it('non-text UI passes 3:1 on the page ground', () => {
    for (const [name, fg] of [
      ['border.selected', ws.border.selected],
      ['border.control', ws.border.control],
      ['focus.ring', ws.focus.ring],
    ] as const) {
      expect(ratio(`${name} on bg.page`, fg, ws.bg.page, 'non-text 3')).toBeGreaterThanOrEqual(
        NON_TEXT,
      );
    }
  });

  it('keeps the gold rule: gold reads on green, never as text on a light ground', () => {
    expect(
      ratio('ws-gold on ws-green', c['ws-gold'], c['ws-green'], 'AA 4.5'),
    ).toBeGreaterThanOrEqual(AA_TEXT);
    // Forbidden pairs, computed to show why.
    expect(ratio('white on ws-gold (forbidden)', c.white, c['ws-gold'], 'forbidden')).toBeLessThan(
      AA_TEXT,
    );
    expect(
      ratio('ws-gold on ws-ivory (forbidden)', c['ws-gold'], c['ws-ivory'], 'forbidden'),
    ).toBeLessThan(NON_TEXT);
    const light = [ws.bg.page, ws.bg.subtle, ws.bg.sunken, ws.surface.card, ws.surface.raised];
    for (const bg of light) expect(relativeLuminance(bg)).toBeGreaterThan(0.5);
    for (const [path, value] of workspaceLeaves) {
      if (path.startsWith('text.'))
        expect({ path, value }).not.toEqual({ path, value: c['ws-gold'] });
    }
  });

  it('computes the expected palette ratios (values from the prompt, recomputed here)', () => {
    const expected: [string, string, string, number][] = [
      ['ws-green on ws-ivory', c['ws-green'], c['ws-ivory'], 10.56],
      ['ws-ivory on ws-green', c['ws-ivory'], c['ws-green'], 10.56],
      ['ws-gold on ws-green', c['ws-gold'], c['ws-green'], 5.67],
      ['white on ws-gold (forbidden)', c.white, c['ws-gold'], 2.24],
      ['ws-gold on ws-ivory (forbidden)', c['ws-gold'], c['ws-ivory'], 1.86],
      ['ws-gold-deep on ws-ivory', c['ws-gold-deep'], c['ws-ivory'], 3.26],
      ['ws-ink-2 on ws-ivory', c['ws-ink-2'], c['ws-ivory'], 5.63],
      ['ink-3 on ws-ivory', c['ink-3'], c['ws-ivory'], 4.68],
      ['ws-ivory on ws-green-hover', c['ws-ivory'], c['ws-green-hover'], 8.65],
      ['ws-ivory-2 on ws-green', c['ws-ivory-2'], c['ws-green'], 9.53],
    ];
    for (const [pair, fg, bg, want] of expected) {
      expect({ pair, ratio: ratio(pair, fg, bg, 'palette') }).toEqual({ pair, ratio: want });
    }
  });

  it('generates a scoped CSS file with one declaration per semantic leaf', () => {
    expect(() =>
      execFileSync('node', [join(root, 'scripts/generate.mjs'), '--check'], { stdio: 'pipe' }),
    ).not.toThrow();
    const css = readFileSync(cssFile, 'utf8');
    const blocks = [...css.matchAll(/^([^\s/*][^{]*)\{/gm)].map((m) => m[1]!.trim());
    expect(blocks).toEqual(['[data-tatva-theme="workspace"]']);
    expect(css).toContain('color-scheme: light;');
    const declared = [...css.matchAll(/--tv-([a-z0-9-]+):\s*([^;]+);/g)];
    expect(declared).toHaveLength(semanticLeaves.size);
    const expectedNames = [...semanticLeaves.keys()].map((p) => p.replace(/\./g, '-'));
    expect(declared.map((m) => m[1])).toEqual(expectedNames);
    expect(new Map(declared.map((m) => [m[1], m[2]]))).toEqual(
      new Map([...workspaceLeaves].map(([p, v]) => [p.replace(/\./g, '-'), v])),
    );
  });

  it('--check fails when the generated CSS is edited by hand', () => {
    // Work on a copy so parallel test files never see the edited file.
    const tmp = mkdtempSync(join(tmpdir(), 'tatva-tokens-'));
    try {
      for (const rel of ['scripts', 'src', 'css']) mkdirSync(join(tmp, rel));
      for (const rel of [
        'scripts/generate.mjs',
        'src/tatva-tokens.json',
        'src/generated.ts',
        'css/tatva-workspace.css',
      ])
        copyFileSync(join(root, rel), join(tmp, rel));
      const check = () =>
        execFileSync('node', [join(tmp, 'scripts/generate.mjs'), '--check'], { stdio: 'pipe' });
      expect(check).not.toThrow();
      const copy = join(tmp, 'css/tatva-workspace.css');
      writeFileSync(copy, readFileSync(copy, 'utf8').replace('#F0EAD6', '#FFFFFF'));
      expect(check).toThrow();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
