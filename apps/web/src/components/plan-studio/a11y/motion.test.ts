import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { prefersReducedMotion, REDUCED_MOTION_QUERY } from './motion';

// Vitest runs from apps/web.
const dir = resolve(process.cwd(), 'src/components/plan-studio');
const g = globalThis as unknown as { window?: unknown };

afterEach(() => {
  delete g.window;
});

describe('reduce motion (DS-030)', () => {
  it('the studio styles turn transitions and animations off under prefers-reduced-motion', () => {
    const css = readFileSync(resolve(dir, 'studio.module.css'), 'utf8');
    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(block.length).toBeGreaterThan(0);
    expect(block).toMatch(/transition: none;/);
    expect(block).toMatch(/animation: none;/);
  });

  it('the 3D view reads the setting and steps instead of gliding', () => {
    const src = readFileSync(resolve(dir, 'View3D.tsx'), 'utf8');
    expect(src).toContain('prefersReducedMotion()');
    expect(src).toContain('WALK_STEP_M');
  });

  it('reads the media query, and falls back to motion as today when it cannot', () => {
    g.window = { matchMedia: (q: string) => ({ matches: q === REDUCED_MOTION_QUERY }) };
    expect(prefersReducedMotion()).toBe(true);
    g.window = { matchMedia: () => ({ matches: false }) };
    expect(prefersReducedMotion()).toBe(false);
    g.window = {
      matchMedia: () => {
        throw new Error('blocked');
      },
    };
    expect(prefersReducedMotion()).toBe(false);
    delete g.window;
    expect(prefersReducedMotion()).toBe(false);
  });
});
