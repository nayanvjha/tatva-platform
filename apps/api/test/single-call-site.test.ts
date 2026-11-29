import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * W0.05 Part B (AD-S2-09, one Tatva AI call path): `callCapability()` in
 * `src/modules/ai/call-capability.ts` is the only place in the API that calls an adapter resolved
 * from `ai.routes`. This test reads every source file and fails, naming the file and line, when
 * another one calls an operation on a resolved route's `primary` or `fallback` adapter.
 * Reading `.features` (what an adapter can do) is not a call and stays allowed.
 */

const SRC = join(__dirname, '..', 'src');
const HELPER = 'modules/ai/call-capability.ts';

/**
 * Named exceptions, each with its reason. Pricing only, never a provider call.
 * gateway.service.ts `reserve()`: the image estimate J-30 runs are reserved with in `createRun`
 * (ARD 03C). The image runs go through the worker's J-30 ladder, not callCapability; W0.02 Part 5
 * owns that function.
 */
const ALLOWED: readonly { file: string; match: RegExp }[] = [
  { file: 'modules/ai/gateway.service.ts', match: /\.primary\s*\.\s*estimate\(\s*'editImage'/ },
  // W0.02 (A19): the price of a text or reading run before it is queued; a pure estimate, no call.
  { file: 'modules/ai/gateway.service.ts', match: /\.primary\s*\.\s*estimate\(\s*op,\s*req\)/ },
];

const OPS = 'generateText|analyseImage|editImage|segment|generateImage|upscale|estimate|health';
const CALL = new RegExp(`\\.(primary|fallback)\\s*\\??\\.\\s*(${OPS})\\s*\\(`, 'g');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

export function offenders(files: { file: string; text: string }[]): string[] {
  const found: string[] = [];
  for (const { file, text } of files) {
    if (file === HELPER) continue;
    for (const m of text.matchAll(CALL)) {
      const tail = text.slice(m.index, m.index + 200);
      if (ALLOWED.some((a) => a.file === file && a.match.test(tail))) continue;
      const line = text.slice(0, m.index).split('\n').length;
      found.push(`${file}:${line}`);
    }
  }
  return found;
}

describe('one Tatva AI call path (W0.05, AD-S2-09)', () => {
  it('no source file outside call-capability.ts calls a resolved adapter', () => {
    const files = sourceFiles(SRC).map((path) => ({
      file: relative(SRC, path).split('\\').join('/'),
      text: readFileSync(path, 'utf8'),
    }));
    expect(files.length).toBeGreaterThan(100);
    expect(offenders(files)).toEqual([]);
  });

  it('names a new file that calls resolved.primary (AC-08)', () => {
    const planted = [
      {
        file: 'modules/new/new-path.ts',
        text: 'const x = 1;\nconst res = await resolved.primary.generateText(req);\n',
      },
      { file: 'modules/new/split.ts', text: 'await resolved.fallback\n  ?.analyseImage(req);\n' },
      { file: HELPER, text: 'await resolved.primary.generateText(req);' },
      { file: 'modules/new/features.ts', text: 'return resolved.primary.features.seed;' },
    ];
    expect(offenders(planted)).toEqual(['modules/new/new-path.ts:2', 'modules/new/split.ts:1']);
  });
});
