import { createHash } from 'node:crypto';
import { constants, existsSync, realpathSync } from 'node:fs';
import { lstat, mkdtemp, open, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type {
  GeometryErrorCode,
  GeometryExecutor,
  GeometryJobInput,
  GeometryResult,
} from '@tatva/contracts';
import { InspectionReport } from '@tatva/contracts';
import {
  GlbRefused,
  MANIFOLD_CAPABILITIES,
  MANIFOLD_EXECUTOR_VERSION,
  MANIFOLD_WASM_SHA256,
  StepTooLarge,
  stepDraftFromGlb,
} from '@tatva/design';
import { runSandboxed, type SandboxResult } from '../sandbox';

/**
 * AHS-P02.4: the `manifold` executor (D-AHS-02, D-AHS-09). It writes the compiled program into a
 * fresh temp directory, runs `child/manifold-child` in the sandbox with the worker's own Node,
 * reads the outputs back only after a clean exit, and removes the directory whatever happens.
 *
 * The child runs from `dist/geometry/child/manifold-child.mjs` in the built worker; when the
 * worker itself runs from source (tests), the `.mts` source is run with Node's type stripping.
 */
export const MAX_INSPECTION_BYTES = 1024 * 1024;
const CHILD = 'manifold-child';

/** Child exit codes (see `child/manifold-child.mts`). */
const EXIT_LIMIT = 3;

export interface ManifoldExecutorOptions {
  /** Node binary for the child (default: the worker's own). */
  nodeBin?: string;
  /** Parent folder of the per-job temp directories (default: the OS temp folder). */
  tmpRoot?: string;
}

function childFile(): { file: string; strip: boolean } {
  const built = join(__dirname, '..', 'child', `${CHILD}.mjs`);
  if (existsSync(built)) return { file: realpathSync(built), strip: false };
  return { file: realpathSync(join(__dirname, '..', 'child', `${CHILD}.mts`)), strip: true };
}

/** The installed manifold-3d package folder (read-only to the child). */
export function manifoldDir(): string {
  return realpathSync(dirname(createRequire(__filename).resolve('manifold-3d/manifold.js')));
}

let wasmOk: Promise<boolean> | undefined;
/** Whether the installed `manifold.wasm` is the pinned build (checked once per process). */
export function manifoldWasmVerified(): Promise<boolean> {
  wasmOk ??= readFile(join(manifoldDir(), 'manifold.wasm')).then(
    (b) => createHash('sha256').update(b).digest('hex') === MANIFOLD_WASM_SHA256,
    () => false,
  );
  return wasmOk;
}

/** The child's argv: fixed by this code; the only number in it comes from the validated limits. */
export function childArgv(dir: string, job: Pick<GeometryJobInput, 'limits'>): string[] {
  const { file, strip } = childFile();
  return [
    `--max-old-space-size=${Math.max(32, Math.floor(job.limits.mem_mb / 2))}`,
    '--permission',
    `--allow-fs-read=${file}`,
    `--allow-fs-read=${manifoldDir()}`,
    `--allow-fs-read=${dir}`,
    `--allow-fs-write=${dir}`,
    '--disallow-code-generation-from-strings',
    '--no-addons',
    ...(strip ? ['--experimental-strip-types', '--no-warnings'] : []),
    file,
    `--max-faces=${job.limits.max_faces_per_part}`,
  ];
}

const SIGNAL_CODE: Partial<Record<NodeJS.Signals, GeometryErrorCode>> = {
  // CPU seconds passed (RLIMIT_CPU).
  SIGXCPU: 'TIMED_OUT',
  // File size passed (RLIMIT_FSIZE).
  SIGXFSZ: 'LIMIT_EXCEEDED',
  // V8 aborts when the data limit stops an allocation it cannot fail softly.
  SIGABRT: 'LIMIT_EXCEEDED',
  SIGTRAP: 'LIMIT_EXCEEDED',
  // Not ours (ours is `killed`): the kernel's out-of-memory killer.
  SIGKILL: 'LIMIT_EXCEEDED',
};

/** The error code for a finished child, or null when it succeeded. */
export function exitCode(r: SandboxResult): GeometryErrorCode | null {
  if (r.killed === 'abort') return 'CANCELLED';
  if (r.killed === 'wall') return 'TIMED_OUT';
  if (r.signal) return SIGNAL_CODE[r.signal] ?? 'GEOMETRY_FAILED';
  if (r.exit_code === 0) return null;
  if (r.exit_code === EXIT_LIMIT) return 'LIMIT_EXCEEDED';
  return 'GEOMETRY_FAILED';
}

function parseMetrics(stdout: string): { cpu_ms: number | null; peak_rss_kb: number | null } {
  const line = stdout.trim().split('\n').at(-1) ?? '';
  try {
    const m = JSON.parse(line) as { cpu_ms?: unknown; peak_rss_kb?: unknown };
    const ok = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : null);
    return { cpu_ms: ok(m.cpu_ms), peak_rss_kb: ok(m.peak_rss_kb) };
  } catch {
    return { cpu_ms: null, peak_rss_kb: null };
  }
}

/**
 * Reads a fixed output name, refusing anything larger than `max` bytes before reading it. The name
 * must be a plain file with one link: a symbolic link or a hard link to a file outside the job
 * directory is refused, never followed (AHS-P10.4 hardening: the child cannot make links under the
 * permission model, so this only matters if the engine itself were compromised).
 */
export async function readCapped(
  path: string,
  max: number,
): Promise<Buffer | 'too_big' | 'missing'> {
  const l = await lstat(path).catch(() => null);
  if (!l?.isFile() || l.nlink !== 1) return 'missing';
  const fh = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
  if (!fh) return 'missing';
  try {
    const s = await fh.stat();
    if (!s.isFile() || s.nlink !== 1 || s.ino !== l.ino) return 'missing';
    if (s.size > max) return 'too_big';
    return await fh.readFile();
  } finally {
    await fh.close();
  }
}

/** No clock in an executor output: the same program gives the same STEP bytes. */
export const STEP_TIMESTAMP = '1970-01-01T00:00:00';

export function createManifoldExecutor(opts: ManifoldExecutorOptions = {}): GeometryExecutor {
  const version = MANIFOLD_EXECUTOR_VERSION;
  const failed = (
    error_code: GeometryErrorCode,
    error_message: string,
    extra: Partial<GeometryResult> = {},
  ): GeometryResult => ({
    ok: false,
    exit_code: null,
    error_code,
    error_message,
    outputs: {},
    inspection: null,
    metrics: { wall_ms: 0, cpu_ms: null, peak_rss_kb: null },
    ...extra,
  });
  return {
    id: 'manifold',
    version,
    capabilities: MANIFOLD_CAPABILITIES,
    async health() {
      return { ok: await manifoldWasmVerified() };
    },
    async evaluate(job: GeometryJobInput, signal?: AbortSignal): Promise<GeometryResult> {
      if (signal?.aborted) return failed('CANCELLED', 'cancelled before start');
      if (job.want.png)
        return failed('GEOMETRY_FAILED', 'manifold writes no PNG (capabilities.png is false)');
      if (job.want.step && !MANIFOLD_CAPABILITIES.step)
        return failed(
          'GEOMETRY_FAILED',
          'STEP is not offered (capabilities.step is false, D-AHS-02)',
        );
      if (!(await manifoldWasmVerified()))
        return failed('INTERNAL', 'manifold.wasm is not the pinned build');
      // The real path: the permission model compares real paths (macOS /var is /private/var).
      const dir = await realpath(await mkdtemp(join(opts.tmpRoot ?? tmpdir(), 'geom-')));
      try {
        await writeFile(join(dir, 'program.json'), job.program, { mode: 0o600 });
        await writeFile(join(dir, 'names.json'), JSON.stringify(job.name_map), { mode: 0o600 });
        const r = await runSandboxed({
          bin: opts.nodeBin ?? process.execPath,
          argv: childArgv(dir, job),
          cwd: dir,
          limits: job.limits,
          // AHS-P10.4: on Linux (staging, production, CI) never run without the rlimits.
          requireRlimits: process.platform === 'linux',
          ...(signal ? { signal } : {}),
        });
        const code = exitCode(r);
        const metrics = { wall_ms: r.wall_ms, ...parseMetrics(r.stdout) };
        if (code)
          return failed(code, r.stderr.split('\n')[0]!.slice(0, 200) || 'the child failed', {
            exit_code: r.exit_code,
            metrics: { wall_ms: r.wall_ms, cpu_ms: null, peak_rss_kb: null },
          });
        const glb = await readCapped(join(dir, 'model.glb'), job.limits.file_mb * 1024 * 1024);
        const insp = await readCapped(join(dir, 'inspection.json'), MAX_INSPECTION_BYTES);
        if (glb === 'too_big' || insp === 'too_big')
          return failed('LIMIT_EXCEEDED', 'an output is over its size cap', { exit_code: 0 });
        if (glb === 'missing' || insp === 'missing')
          return failed('GEOMETRY_FAILED', 'an output is missing', { exit_code: 0 });
        let raw: unknown;
        try {
          raw = JSON.parse(insp.toString('utf8'));
        } catch {
          return failed('GEOMETRY_FAILED', 'the inspection report is not JSON', { exit_code: 0 });
        }
        const report = InspectionReport.safeParse({
          executor_id: 'manifold',
          executor_version: version,
          ...(typeof raw === 'object' && raw !== null ? raw : {}),
        });
        if (!report.success)
          return failed('GEOMETRY_FAILED', 'the inspection report does not parse', {
            exit_code: 0,
          });
        // AHS-P03.5: the STEP draft is written from this run's own GLB (one faceted solid per
        // part), never by the engine. The export job writes its file with the export's names.
        let step: Uint8Array | undefined;
        if (job.want.step) {
          try {
            step = stepDraftFromGlb(new Uint8Array(glb), {
              fileName: 'model.step',
              timestamp: STEP_TIMESTAMP,
              productName: 'piece',
              partIds: Object.keys(job.name_map),
              maxBytes: job.limits.file_mb * 1024 * 1024,
            });
          } catch (err) {
            if (err instanceof StepTooLarge)
              return failed('LIMIT_EXCEEDED', 'an output is over its size cap', { exit_code: 0 });
            if (err instanceof GlbRefused)
              return failed('GEOMETRY_FAILED', 'the STEP draft could not be written', {
                exit_code: 0,
              });
            throw err;
          }
        }
        return {
          ok: true,
          exit_code: 0,
          error_code: null,
          outputs: { glb: new Uint8Array(glb), ...(step ? { step } : {}) },
          inspection: report.data,
          metrics,
        };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
