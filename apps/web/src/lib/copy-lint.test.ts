import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * EC-021 (D-EC-2103, spec 12.13.4): one copy lint over every screen's source, web and phone, and the
 * shared copy in contracts and design. Before this, the check lived in a few files each (Help, the
 * feature status page, Plan Studio words). Tests are skipped: they hold the banned words on
 * purpose, to assert their absence. "100%" is checked on the rendered pages instead
 * (e2e/ec-public.spec.ts), since style values use it.
 */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const DIRS = ['apps/web/src', 'apps/mobile/src', 'packages/contracts/src', 'packages/design/src'];
const BANNED: [string, RegExp][] = [
  ['em dash', /\u2014/],
  ['"Vastu compliant"', /vastu[\s-]+compliant/i],
  ['"guaranteed"', /\bguaranteed\b/i],
];

/**
 * Files that hold the words as data, never as copy: the banned-word lists the guards check against,
 * and the title of a cited source (a rule's locator, shown to staff only as a citation).
 */
const ALLOW = new Set([
  'packages/contracts/src/plan-ai.ts',
  'packages/design/src/guard.ts',
  'packages/design/src/plan/india/vastu.ts',
  'packages/design/src/plan/vastu/rules/candidate.ts',
]);

function* sources(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* sources(p);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.(ts|tsx)$/.test(e.name)) yield p;
  }
}

describe('copy lint (spec 12.13.4)', () => {
  it('no source file outside tests holds an em dash, "Vastu compliant" or "guaranteed"', () => {
    const found: string[] = [];
    let files = 0;
    for (const d of DIRS) {
      for (const file of sources(join(ROOT, d))) {
        files += 1;
        if (ALLOW.has(relative(ROOT, file))) continue;
        const text = readFileSync(file, 'utf8');
        for (const [name, re] of BANNED) {
          if (re.test(text)) found.push(`${relative(ROOT, file)}: ${name}`);
        }
      }
    }
    expect(files).toBeGreaterThan(500);
    expect(found).toEqual([]);
  });
});
