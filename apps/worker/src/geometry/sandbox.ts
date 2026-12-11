import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

/**
 * AHS-P02.4: the subprocess sandbox (AHS research doc 27 section 4, measured in AHS-P01.2 and on
 * 11 Dec 2026 for Manifold in Node). Layers, outermost first:
 *
 * - The worker image already runs as `USER node` (never root).
 * - `spawn(bin, argv, { shell: false, env: {}, cwd: jobDir, detached: true })`: no shell, no
 *   environment (no key can reach the child), argv fixed by the caller's code, its own process
 *   group so the wall clock kills the child and anything it started.
 * - On Linux, `prlimit`: CPU seconds, data segment (memory), file size, open files, no core.
 *   Doc 27 asks for `RLIMIT_AS`; measured on 11 Dec 2026 in `node:22.22.0-bookworm-slim`, Node
 *   cannot start WebAssembly under `--as=1 GiB` (V8 reserves guard regions of several GiB), so
 *   the memory cap is `RLIMIT_DATA`. Measured in the built worker image (arm64): a 2 GiB
 *   allocation fails under the 256 MB cap, a CPU loop is killed at 1 s, a 3 MB write fails under
 *   a 1 MB file cap, and the 100-cut plate runs (peak RSS about 87 MB). `RLIMIT_NPROC` is not set
 *   (it counts the whole uid, AHS-P01.2).
 * - Outputs are read by the caller only after exit 0 (a size kill leaves a truncated file).
 * - When the child exits, its process group is killed too, so nothing it started outlives it
 *   (AHS-P10.4).
 *
 * macOS has no `prlimit`; there the wall clock and the child's own `--max-old-space-size` are the
 * limits. That is a development machine only: staging and production run the Linux image.
 */

export interface SandboxLimits {
  wall_ms: number;
  cpu_s: number;
  mem_mb: number;
  file_mb: number;
  nofile?: number;
}

export interface SandboxRun {
  bin: string;
  argv: readonly string[];
  cwd: string;
  limits: SandboxLimits;
  signal?: AbortSignal;
  /** Test hook: refuse to run without `prlimit` even where it is missing (default false). */
  requireRlimits?: boolean;
}

export interface SandboxResult {
  exit_code: number | null;
  signal: NodeJS.Signals | null;
  /** Why the parent stopped it, if it did. */
  killed: 'wall' | 'abort' | null;
  /** At most `STDOUT_CAP` bytes. */
  stdout: string;
  /** At most `STDERR_CAP` bytes; never shown to a member (doc 27 section 7). */
  stderr: string;
  wall_ms: number;
  /** Whether `prlimit` limits were applied. */
  rlimits: boolean;
}

export const STDOUT_CAP = 4_096;
export const STDERR_CAP = 2_048;
const PRLIMIT_PATHS = ['/usr/bin/prlimit', '/bin/prlimit'];

let prlimitPath: string | null | undefined;
/** The `prlimit` binary on Linux, or null (macOS, or an image without util-linux). */
export function prlimitBin(): string | null {
  if (prlimitPath === undefined)
    prlimitPath =
      process.platform === 'linux' ? (PRLIMIT_PATHS.find((p) => existsSync(p)) ?? null) : null;
  return prlimitPath;
}

/** The `prlimit` options for these limits (Linux). */
export function rlimitArgs(l: SandboxLimits): string[] {
  const mb = 1024 * 1024;
  return [
    `--cpu=${l.cpu_s}`,
    `--data=${l.mem_mb * mb}`,
    `--fsize=${l.file_mb * mb}`,
    `--nofile=${l.nofile ?? 64}`,
    '--core=0',
  ];
}

function capped(cap: number) {
  let text = '';
  return {
    push(chunk: Buffer) {
      if (text.length < cap) text += chunk.toString('utf8').slice(0, cap - text.length);
    },
    get text() {
      return text;
    },
  };
}

/** Runs one child in the sandbox and resolves when it has exited (it never rejects on exit). */
export function runSandboxed(run: SandboxRun): Promise<SandboxResult> {
  const pl = prlimitBin();
  if (!pl && run.requireRlimits) return Promise.reject(new Error('prlimit is not available'));
  const [bin, argv] = pl
    ? [pl, [...rlimitArgs(run.limits), '--', run.bin, ...run.argv]]
    : [run.bin, [...run.argv]];
  const t0 = performance.now();
  return new Promise((resolve, reject) => {
    const out = capped(STDOUT_CAP);
    const err = capped(STDERR_CAP);
    let killed: SandboxResult['killed'] = null;
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(bin, argv, {
        shell: false,
        env: {},
        cwd: run.cwd,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (e) {
      reject(e instanceof Error ? e : new Error('spawn failed'));
      return;
    }
    const killGroup = (why: 'wall' | 'abort') => {
      if (killed) return;
      killed = why;
      try {
        // The negative pid is the process group: the child and anything it started.
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
    };
    const timer = setTimeout(() => killGroup('wall'), run.limits.wall_ms);
    const onAbort = () => killGroup('abort');
    if (run.signal?.aborted) onAbort();
    else run.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout?.on('data', (c: Buffer) => out.push(c));
    child.stderr?.on('data', (c: Buffer) => err.push(c));
    child.once('error', (e) => {
      clearTimeout(timer);
      run.signal?.removeEventListener('abort', onAbort);
      reject(e);
    });
    // AHS-P10.4: when the child itself exits, anything it left behind in its process group goes
    // too (a background process that let go of the pipes would otherwise outlive the job and
    // could still touch the job directory while the parent reads the outputs).
    child.once('exit', () => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // No one left in the group.
      }
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      run.signal?.removeEventListener('abort', onAbort);
      resolve({
        exit_code: code,
        signal,
        killed,
        stdout: out.text,
        stderr: err.text,
        wall_ms: performance.now() - t0,
        rlimits: pl !== null,
      });
    });
  });
}
