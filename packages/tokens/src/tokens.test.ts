import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emToPx, tokens } from './index';

const root = join(__dirname, '..');

describe('design tokens', () => {
  it('generated.ts matches tatva-tokens.json (no hand edits, no stale output)', () => {
    expect(() =>
      execFileSync('node', [join(root, 'scripts/generate.mjs'), '--check'], { stdio: 'pipe' }),
    ).not.toThrow();
  });

  it('the reference CSS primitive colours equal the JSON colours (web and native cannot drift)', () => {
    const css = readFileSync(join(root, 'css/tatva-tokens.css'), 'utf8');
    const cssColours = new Map(
      [...css.matchAll(/--tv-color-([a-z0-9-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1], m[2]]),
    );
    const jsonColours = Object.entries(tokens.color).filter(([, v]) => v.startsWith('#'));
    expect(jsonColours.length).toBeGreaterThan(30);
    for (const [name, hex] of jsonColours) {
      expect({ name, hex: cssColours.get(name)?.toUpperCase() }).toEqual({
        name,
        hex: hex.toUpperCase(),
      });
    }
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
