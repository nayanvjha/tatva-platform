// Registry and pipeline tests (G-02 prompt section 10).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadRegistry, outputs } from './build.mjs';
import { checkDrawing, securityProblems } from './svg-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const icons = loadRegistry();
const ROOT_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" stroke-linejoin="miter" stroke-miterlimit="4">';

describe('icons.json', () => {
  it('has unique kebab-case names', () => {
    const names = icons.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).toMatch(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
  });

  it('maps every replaced Lucide name to exactly one Tatva name', () => {
    const seen = new Map();
    for (const e of icons)
      for (const l of e.replacesLucide) {
        expect(seen.get(l), `${l} is replaced by ${seen.get(l)} and ${e.name}`).toBeUndefined();
        seen.set(l, e.name);
      }
    // The audit's 198 glyph names plus Grid3x3 (found at migration) are all covered.
    expect(seen.size).toBe(199);
  });

  it('merges the six duplicate meanings into one name each (section 11)', () => {
    const owner = (l) => icons.find((e) => e.replacesLucide.includes(l))?.name;
    expect([owner('CheckCircle2'), owner('CircleCheck')]).toEqual([
      'status-success',
      'status-success',
    ]);
    expect([owner('AlertCircle'), owner('CircleAlert')]).toEqual([
      'status-attention',
      'status-attention',
    ]);
    expect([owner('Image'), owner('ImageIcon')]).toEqual(['image', 'image']);
    expect([owner('MoreHorizontal'), owner('Ellipsis')]).toEqual(['more', 'more']);
    expect(owner('ChevronLeft')).toBe('back');
    expect(icons.find((e) => e.name === 'back').alsoFromLucide).toContain('ArrowLeft');
    expect([owner('Sparkles'), owner('WandSparkles'), owner('Wand')]).toEqual(['ai', 'ai', 'ai']);
  });

  it('keeps look-alike meanings apart (verified and protected, discover and compass)', () => {
    const names = new Set(icons.map((e) => e.name));
    for (const n of ['verified', 'protected', 'discover', 'compass', 'back', 'arrow-left'])
      expect(names.has(n)).toBe(true);
  });

  it('gives every name a passing drawing or a legacy glyph (never a blank icon)', async () => {
    const { drawn } = await outputs();
    for (const e of icons) expect(drawn.has(e.name) || Boolean(e.legacy), e.name).toBe(true);
    // The first wave named in the prompt (task 8) is drawn.
    for (const n of [
      'home',
      'discover',
      'studio',
      'messages',
      'account',
      'notifications',
      'save',
      'back',
      'more',
      'close',
      'add',
      'search',
      'status-success',
      'status-attention',
      'status-warning',
      'status-danger',
      'status-info',
    ])
      expect(drawn.has(n), n).toBe(true);
  });
});

describe('grid checklist', () => {
  const ok = `${ROOT_SVG}<path d="M3.75 12.25 H20.25"/></svg>`;
  it('passes a clean drawing', () => {
    expect(checkDrawing(ok, { size: 24, variant: 'outline' })).toEqual([]);
  });
  it('fails round caps, a wrong stroke, transforms and three decimals', () => {
    const bad = ok
      .replace('square', 'round')
      .replace('"1.5"', '"2"')
      .replace('<path', '<path transform="rotate(45)"')
      .replace('3.75', '3.755');
    const p = checkDrawing(bad, { size: 24, variant: 'outline' }).join(' ');
    expect(p).toMatch(/stroke-linecap/);
    expect(p).toMatch(/stroke-width/);
    expect(p).toMatch(/transform/);
    expect(p).toMatch(/two decimals/);
  });
  it('fails geometry outside the live area, fills on an outline, text and masks', () => {
    const p = checkDrawing(
      `${ROOT_SVG}<path d="M0.5 12.25 H20.25" fill="currentColor"/><text>a</text><mask/></svg>`,
      { size: 24, variant: 'outline' },
    ).join(' ');
    expect(p).toMatch(/live area/);
    expect(p).toMatch(/no fill/);
    expect(p).toMatch(/<text>/);
    expect(p).toMatch(/<mask>/);
  });
  it('fails unsnapped straight strokes', () => {
    expect(
      checkDrawing(`${ROOT_SVG}<path d="M3.75 12 H20.25"/></svg>`, {
        size: 24,
        variant: 'outline',
      }).join(' '),
    ).toMatch(/pixel-snapped/);
  });
  it('rejects scripts, event handlers and external references', () => {
    expect(securityProblems('<svg><script>x</script></svg>')).toHaveLength(1);
    expect(securityProblems('<svg onload="x"></svg>')).toHaveLength(1);
    expect(securityProblems('<svg><use href="http://x/y.svg#a"/></svg>').length).toBeGreaterThan(0);
  });
});

describe('build --check', () => {
  it('passes on the committed output and fails on a hand edit', () => {
    // Inside the package so svgo and prettier resolve from the workspace node_modules.
    const tmp = fs.mkdtempSync(path.join(ROOT, '.check-'));
    try {
      for (const f of [
        'icons.json',
        'svgo.config.mjs',
        'scripts',
        'svg',
        'src',
        'brand',
        'package.json',
      ])
        fs.cpSync(path.join(ROOT, f), path.join(tmp, f), { recursive: true });
      const run = () =>
        execFileSync('node', [path.join(tmp, 'scripts/build.mjs'), '--check'], {
          cwd: tmp,
          stdio: 'pipe',
        });
      expect(run).not.toThrow();
      const f = path.join(tmp, 'src/web/glyphs/home.tsx');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('M3.75', 'M3.5'));
      expect(run).toThrow(/stale or were edited by hand/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
