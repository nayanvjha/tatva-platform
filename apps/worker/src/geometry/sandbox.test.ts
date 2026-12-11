import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_EXECUTOR_LIMITS } from '@tatva/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { childArgv, manifoldDir } from './executor/manifold';
import { prlimitBin, rlimitArgs, runSandboxed, STDERR_CAP } from './sandbox';

/**
 * AHS-P02.4: the subprocess sandbox. The Linux-only cases (`prlimit`) run in CI and in the worker
 * image; on macOS they are skipped and the wall clock is the limit (development only).
 */
const node = process.execPath;
const dirs: string[] = [];
const jobDir = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'geom-test-')));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const LIMITS = { wall_ms: 5_000, cpu_s: 5, mem_mb: 256, file_mb: 1 };
const linux = prlimitBin() !== null;
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('sandbox (doc 27 section 4)', () => {
  it('gives the child an empty environment', async () => {
    process.env.TATVA_SANDBOX_PROBE = 'secret-looking';
    const r = await runSandboxed({
      bin: node,
      argv: ['-e', 'process.stdout.write(JSON.stringify(process.env))'],
      cwd: jobDir(),
      limits: LIMITS,
    });
    delete process.env.TATVA_SANDBOX_PROBE;
    expect(r.exit_code).toBe(0);
    const env = JSON.parse(r.stdout) as Record<string, string>;
    // macOS adds its own text-encoding variable to every process; nothing of the parent's arrives.
    expect(Object.keys(env).filter((k) => k !== '__CF_USER_TEXT_ENCODING')).toEqual([]);
  });

  it('passes argv as data, never through a shell', async () => {
    const dir = jobDir();
    const r = await runSandboxed({
      bin: node,
      argv: ['-e', 'process.stdout.write(process.argv[1])', '$(touch pwned); echo hi'],
      cwd: dir,
      limits: LIMITS,
    });
    expect(r.stdout).toBe('$(touch pwned); echo hi');
    expect(existsSync(join(dir, 'pwned'))).toBe(false);
  });

  it('kills a stalled child and everything it started at the wall clock', async () => {
    const t0 = performance.now();
    const r = await runSandboxed({
      bin: node,
      argv: [
        '-e',
        `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
         process.stdout.write(String(c.pid) + '\\n'); setInterval(() => {}, 1000);`,
      ],
      cwd: jobDir(),
      limits: { ...LIMITS, wall_ms: 400 },
    });
    expect(r.killed).toBe('wall');
    expect(r.signal).toBe('SIGKILL');
    expect(performance.now() - t0).toBeLessThan(3_000);
    const grandchild = Number(r.stdout.trim());
    expect(grandchild).toBeGreaterThan(0);
    await new Promise((ok) => setTimeout(ok, 200));
    expect(alive(grandchild)).toBe(false);
  });

  it('stops the child when the job is cancelled', async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 150);
    const r = await runSandboxed({
      bin: node,
      argv: ['-e', 'setInterval(() => {}, 1000)'],
      cwd: jobDir(),
      limits: LIMITS,
      signal: ac.signal,
    });
    expect(r.killed).toBe('abort');
  });

  it('keeps at most 2 KB of stderr', async () => {
    const r = await runSandboxed({
      bin: node,
      argv: ['-e', "process.stderr.write('x'.repeat(10000))"],
      cwd: jobDir(),
      limits: LIMITS,
    });
    expect(r.stderr.length).toBe(STDERR_CAP);
  });

  it('writes the prlimit options from the limits', () => {
    expect(rlimitArgs({ wall_ms: 2_000, cpu_s: 5, mem_mb: 256, file_mb: 64 })).toEqual([
      '--cpu=5',
      `--data=${256 * 1024 * 1024}`,
      `--fsize=${64 * 1024 * 1024}`,
      '--nofile=64',
      '--core=0',
    ]);
  });
});

describe('the child flags: Node permission model', () => {
  // The executor's own flags, with a probe script in place of the runner.
  const probe = (dir: string, code: string) => {
    const file = join(dir, 'probe.mjs');
    writeFileSync(file, code);
    const argv = childArgv(dir, { limits: DEFAULT_EXECUTOR_LIMITS }).filter(
      (a) =>
        a.startsWith('--') &&
        !a.startsWith('--max-faces') &&
        a !== '--experimental-strip-types' &&
        a !== '--no-warnings',
    );
    return runSandboxed({ bin: node, argv: [...argv, file], cwd: dir, limits: LIMITS });
  };

  it('cannot write outside its job directory', async () => {
    const dir = jobDir();
    const outside = join(jobDir(), 'outside.txt');
    const r = await probe(
      dir,
      `import { writeFileSync } from 'node:fs';
       try { writeFileSync(${JSON.stringify(outside)}, 'x'); console.log('wrote'); }
       catch (e) { console.log(e.code); }
       writeFileSync(${JSON.stringify(join(dir, 'inside.txt'))}, 'x'); console.log('inside');`,
    );
    expect(r.stdout.trim().split('\n')).toEqual(['ERR_ACCESS_DENIED', 'inside']);
    expect(existsSync(outside)).toBe(false);
  });

  it('cannot read the worker files, start a process or run code from strings', async () => {
    const r = await probe(
      jobDir(),
      `import { readFileSync } from 'node:fs';
       const out = [];
       try { readFileSync(${JSON.stringify(join(__dirname, 'sandbox.ts'))}); out.push('read'); } catch (e) { out.push(e.code); }
       try { (await import('node:child_process')).execSync('true'); out.push('spawned'); } catch (e) { out.push(e.code); }
       try { eval('1 + 1'); out.push('eval'); } catch (e) { out.push(e.name); }
       console.log(out.join(','));`,
    );
    expect(r.stdout.trim()).toBe('ERR_ACCESS_DENIED,ERR_ACCESS_DENIED,EvalError');
  });

  it('has no network code to run: the runner and the engine import only fs, path, url, module', () => {
    const child = readFileSync(join(__dirname, 'child', 'manifold-child.mts'), 'utf8');
    const imports = [...child.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]).sort();
    expect(imports).toEqual(['manifold-3d', 'manifold-3d', 'node:fs', 'node:path']);
    expect(child).not.toMatch(/\brequire\(|import\(/);
    const engine = readFileSync(join(manifoldDir(), 'manifold.js'), 'utf8');
    const used = new Set(
      [...engine.matchAll(/(?:require|import)\("(node:[a-z_]+|[a-z_]+)"\)/g)].map((m) => m[1]),
    );
    expect([...used].sort()).toEqual(['node:fs', 'node:module', 'node:path', 'node:url']);
  });
});

describe.runIf(linux)('rlimits (Linux, prlimit)', () => {
  it('refuses a 2 GiB allocation under the memory limit', async () => {
    const r = await runSandboxed({
      bin: node,
      argv: ['-e', "const b = Buffer.alloc(2 * 1024 ** 3, 1); console.log('allocated', b.length)"],
      cwd: jobDir(),
      limits: { ...LIMITS, mem_mb: 256 },
      requireRlimits: true,
    });
    expect(r.rlimits).toBe(true);
    expect(r.stdout).not.toContain('allocated');
    expect(r.exit_code === 0 && r.signal === null).toBe(false);
  });

  it('stops a busy child at the CPU limit', async () => {
    const r = await runSandboxed({
      bin: node,
      argv: ['-e', 'for (;;) {}'],
      cwd: jobDir(),
      limits: { ...LIMITS, cpu_s: 1, wall_ms: 10_000 },
      requireRlimits: true,
    });
    expect(r.killed).toBeNull();
    expect(['SIGXCPU', 'SIGKILL']).toContain(r.signal);
  });

  it('stops a child writing past the file size limit', async () => {
    const dir = jobDir();
    const r = await runSandboxed({
      bin: node,
      argv: ['-e', "require('node:fs').writeFileSync('big.bin', Buffer.alloc(3 * 1024 * 1024))"],
      cwd: dir,
      limits: { ...LIMITS, file_mb: 1 },
      requireRlimits: true,
    });
    expect(r.exit_code === 0 && r.signal === null).toBe(false);
  });
});
