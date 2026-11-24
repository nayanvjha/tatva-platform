import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tokens } from './index';

// AI Redesign workspace theme (D-ARD-03, prompt 02): shape and generation. Its contrast pairs moved
// to contrast-pairs.test.ts in G-01 (one declared list for every theme).

const root = join(__dirname, '..');
const cssFile = join(root, 'css/tatva-workspace.css');
const ws = tokens.theme.workspace;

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

describe('workspace theme', () => {
  it('has exactly the same leaf paths as semantic (shape parity)', () => {
    expect([...workspaceLeaves.keys()]).toEqual([...semanticLeaves.keys()]);
    expect(workspaceLeaves.size).toBeGreaterThan(50);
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
        'css/tatva-tokens.css',
        'css/tatva-workspace.css',
        'css/tatva-dark.css',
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
