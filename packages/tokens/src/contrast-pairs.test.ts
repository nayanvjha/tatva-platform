import { describe, expect, it } from 'vitest';
import { FORBIDDEN, PAIRS, THRESHOLD } from './contrast-pairs';
import { contrastRatio, relativeLuminance, tokens } from './index';

// G-01 (04_DESIGN_SYSTEM.md section 4.5): one declared pair list for every theme. The pairs that
// lived in workspace-theme.test.ts moved here. Ratios use the WCAG 2.2 formula in contrast.ts.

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

const THEMES: Record<string, Map<string, string>> = {
  default: leaves(tokens.semantic as unknown as Tree),
  workspace: leaves(tokens.theme.workspace as unknown as Tree),
  dark: leaves(tokens.theme.dark as unknown as Tree),
};
const hex = (v: string | undefined) => (v && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined);
const round = (n: number) => Math.round(n * 100) / 100;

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

describe('declared pairs', () => {
  it('every semantic token appears in at least one pair (a new token must add its pairs)', () => {
    const used = new Set(PAIRS.flatMap((p) => [p.fg, p.bg]));
    const missing = [...THEMES.default!.keys()].filter((k) => !used.has(k));
    expect(missing).toEqual([]);
    for (const p of PAIRS) {
      expect(THEMES.default!.has(p.fg), p.fg).toBe(true);
      expect(THEMES.default!.has(p.bg), p.bg).toBe(true);
    }
  });

  it('every theme has the same semantic leaves (shape parity)', () => {
    const keys = [...THEMES.default!.keys()];
    expect([...THEMES.workspace!.keys()]).toEqual(keys);
    expect([...THEMES.dark!.keys()]).toEqual(keys);
  });

  it('exempt pairs say why', () => {
    for (const p of PAIRS.filter((x) => x.kind === 'disabled' || x.kind === 'decorative'))
      expect(p.why, `${p.fg} on ${p.bg}`).toBeTruthy();
  });

  for (const [theme, values] of Object.entries(THEMES)) {
    it(`${theme}: every pair meets its threshold`, () => {
      const rows: string[] = [];
      const failures: string[] = [];
      for (const p of PAIRS) {
        const fg = hex(values.get(p.fg));
        const bg = hex(values.get(p.bg));
        if (!fg || !bg) {
          // Only exempt pairs may hold a non-hex value (scrim, gradient).
          expect(['decorative', 'disabled'], `${theme} ${p.fg} on ${p.bg}`).toContain(p.kind);
          continue;
        }
        const r = round(contrastRatio(fg, bg));
        rows.push(`${theme} ${p.kind} ${p.fg} ${fg} on ${p.bg} ${bg} = ${r}`);
        if (r < THRESHOLD[p.kind])
          failures.push(`${p.fg} on ${p.bg} = ${r} (needs ${THRESHOLD[p.kind]})`);
      }
      process.stdout.write(`${rows.join('\n')}\n`);
      expect(failures).toEqual([]);
    });
  }

  it('forbidden pairs fail text contrast (gold-deep is never text on ivory)', () => {
    const c = tokens.color as Record<string, string>;
    for (const f of FORBIDDEN) {
      const r = round(contrastRatio(c[f.fg]!, c[f.bg]!));
      expect({ rule: f.rule, fails: r < THRESHOLD.text }).toEqual({ rule: f.rule, fails: true });
    }
    expect(round(contrastRatio(c['gold-deep']!, c['chalk-1']!))).toBe(3.63);
  });

  it('keeps the gold rule: gold reads on forest; no theme uses gold as text on a light ground', () => {
    const c = tokens.color as Record<string, string>;
    expect(round(contrastRatio(c.gold!, c.forest!))).toBe(5.67);
    for (const theme of ['default', 'workspace'] as const)
      for (const [path, value] of THEMES[theme]!)
        if (path.startsWith('text.')) expect({ path, value }).not.toEqual({ path, value: c.gold });
  });

  it('recomputes the palette ratios quoted in 04_DESIGN_SYSTEM.md', () => {
    const c = tokens.color as Record<string, string>;
    const expected: [string, string, number][] = [
      ['forest', 'chalk-1', 11.77],
      ['forest', 'brand-soft', 10.26],
      ['ws-green', 'ws-ivory', 10.56],
      ['ws-gold', 'ws-green', 5.67],
      ['white', 'ws-gold', 2.24],
      ['ws-gold', 'ws-ivory', 1.86],
      ['ws-gold-deep', 'ws-ivory', 3.26],
      ['ws-ink-2', 'ws-ivory', 5.63],
      ['ink-3', 'ws-ivory', 4.68],
      ['ws-ivory', 'ws-green-hover', 8.65],
      ['ws-ivory-2', 'ws-green', 9.53],
    ];
    for (const [fg, bg, want] of expected)
      expect({ pair: `${fg} on ${bg}`, r: round(contrastRatio(c[fg]!, c[bg]!)) }).toEqual({
        pair: `${fg} on ${bg}`,
        r: want,
      });
  });
});
