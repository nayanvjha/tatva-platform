import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * EC-014 (D-EC-1405, spec 12.7 item 1 and 12.13 item 4): no Plan Studio copy calls a plan approved,
 * certified or compliant, or promises a guarantee. "Approved" may appear only where the status
 * ladder or a named person's approval decides it: the ladder labels (`format.ts`) and the
 * execution approval screen, where both people approve by name (`review/ApprovalScreen.tsx`).
 * Comment lines are skipped; tests are not copy.
 */

const ROOT = __dirname;
// W1.09: the drawing issue stamps show a named person's recorded approval, never Tatva's own claim.
const APPROVED_ALLOWED = new Set([
  'format.ts',
  join('review', 'ApprovalScreen.tsx'),
  join('account', 'DrawingIssues.tsx'),
  // W3.02: the sample states name the homeowner's own recorded decision on a physical sample
  // ("Sample approved"), never Tatva's claim about the product; the panel also says on every
  // unapproved line that screen colour is not approval.
  join('account', 'SpecificationPanel.tsx'),
]);

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.|test-utils|test-fixtures/.test(name))
      out.push(p);
  }
  return out;
}

/** The non-comment lines of a file with their numbers. */
function copyLines(file: string): [number, string][] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((l, i) => [i + 1, l] as [number, string])
    .filter(([, l]) => !/^\s*(\/\/|\*|\/\*)/.test(l));
}

describe('Plan Studio copy: no approval claims (spec 12.7)', () => {
  const files = sources(ROOT);

  it('scans the whole Plan Studio', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('never says certified, compliant or guaranteed (except "never" or "not" before it)', () => {
    const bad: string[] = [];
    for (const f of files)
      for (const [n, l] of copyLines(f))
        for (const m of l.matchAll(/certified|compliant|guaranteed/gi)) {
          const before = l.slice(Math.max(0, m.index - 6), m.index).toLowerCase();
          if (!/(never|not) $/.test(before)) bad.push(`${relative(ROOT, f)}:${n}: ${l.trim()}`);
        }
    expect(bad).toEqual([]);
  });

  it('never says 100% except as a layout width', () => {
    const bad: string[] = [];
    for (const f of files)
      for (const [n, l] of copyLines(f))
        if (/100\s*%/.test(l) && !/width/i.test(l)) bad.push(`${relative(ROOT, f)}:${n}`);
    expect(bad).toEqual([]);
  });

  it('says "approved" only in the ladder labels and the named approval screen', () => {
    const bad: string[] = [];
    for (const f of files) {
      if (APPROVED_ALLOWED.has(relative(ROOT, f))) continue;
      for (const [n, l] of copyLines(f))
        if (/\bapproved\b/i.test(l)) bad.push(`${relative(ROOT, f)}:${n}: ${l.trim()}`);
    }
    expect(bad).toEqual([]);
  });
});
