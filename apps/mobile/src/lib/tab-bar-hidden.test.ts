import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The bar is hidden on every task (prompt 70.4, A1-PLAN T09). Expo Router draws the tab bar only
 * for routes inside `app/(tabs)`, so a task stays bar-free by living outside that group. This pins
 * the group to the six tab roots and checks that every TaskScreen and editor route sits outside it.
 */

const APP = join(__dirname, '..', 'app');

function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return routes(path);
    return name.endsWith('.tsx') && !name.endsWith('.test.tsx') ? [relative(APP, path)] : [];
  });
}

const all = routes(APP);

describe('tab bar hidden on tasks (70.4)', () => {
  it('keeps only the six tab roots in the (tabs) group', () => {
    expect(all.filter((r) => r.startsWith('(tabs)/')).sort()).toEqual([
      '(tabs)/_layout.tsx',
      '(tabs)/account.tsx',
      '(tabs)/canvas.tsx',
      '(tabs)/home.tsx',
      '(tabs)/index.tsx',
      '(tabs)/messages.tsx',
      '(tabs)/portfolio.tsx',
    ]);
  });

  it('puts the editors and Tatva AI tasks outside the tab group', () => {
    for (const task of [
      'boards/new.tsx',
      'boards/[id]/edit.tsx',
      'boards/[id]/share.tsx',
      'ai/index.tsx',
      'ai/history.tsx',
      'canvas/search.tsx',
    ])
      expect(all).toContain(task);
  });

  it('never uses a TaskScreen inside the tab group', () => {
    const inTabs = all.filter((r) => r.startsWith('(tabs)/'));
    for (const r of inTabs) expect(readFileSync(join(APP, r), 'utf8')).not.toMatch(/<TaskScreen\b/);
    const tasks = all.filter((r) => /<TaskScreen\b/.test(readFileSync(join(APP, r), 'utf8')));
    expect(tasks.length).toBeGreaterThan(0);
  });
});
