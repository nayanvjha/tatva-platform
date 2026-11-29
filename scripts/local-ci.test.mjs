// Tests for scripts/local-ci.mjs (W0.01). Pure functions only; nothing is run.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  CANVAS_SPECS,
  STEPS,
  lockHolder,
  parseArgs,
  planSteps,
  playwrightSummary,
  stalePathLines,
} from './local-ci.mjs';

const runIds = (opts) =>
  planSteps(opts)
    .filter((s) => s.run)
    .map((s) => s.id);

describe('local CI runner', () => {
  it('mirrors the ci.yml check job in order', () => {
    assert.deepEqual(runIds(parseArgs([])), [
      'gitleaks',
      'actionlint',
      'format',
      'build',
      'lint',
      'test',
      'openapi',
      'scripts',
    ]);
  });
  it('adds the optional stages only when asked', () => {
    assert.ok(runIds(parseArgs(['--ai-eval'])).includes('ai-eval'));
    assert.ok(runIds(parseArgs(['--web-e2e'])).includes('web-e2e'));
    assert.deepEqual(runIds(parseArgs(['--full'])).slice(-5), [
      'ai-eval',
      'web-e2e',
      'canvas-e2e',
      'real-api-e2e',
      'images',
    ]);
    // W0.07: the canvas and real-API stages come with --web-e2e and not without it.
    assert.deepEqual(
      runIds(parseArgs(['--web-e2e'])).filter((id) => id.endsWith('-e2e')),
      ['web-e2e', 'canvas-e2e', 'real-api-e2e'],
    );
    assert.ok(!runIds(parseArgs([])).includes('real-api-e2e'));
    const skipped = planSteps(parseArgs([])).find((s) => s.id === 'web-e2e');
    assert.equal(skipped.run, false);
    assert.match(skipped.reason, /--web-e2e/);
  });
  it('resumes from a step without repeating earlier ones', () => {
    assert.deepEqual(runIds(parseArgs(['--from', 'lint'])), ['lint', 'test', 'openapi', 'scripts']);
  });
  it('runs a single step with --only', () => {
    assert.deepEqual(runIds(parseArgs(['--only', 'format'])), ['format']);
  });
  it('refuses unknown flags, unknown steps and --from with --only', () => {
    assert.throws(() => parseArgs(['--fast']), /unknown flag/);
    assert.throws(() => parseArgs(['--from', 'deploy']), /needs one of/);
    assert.throws(() => parseArgs(['--from', 'lint', '--only', 'test']), /not both/);
  });
  it('gives every step a unique id', () => {
    assert.equal(new Set(STEPS.map((s) => s.id)).size, STEPS.length);
  });
  it('finds a stale Crucial drive path but ignores comments', () => {
    const conf =
      "#unix_socket_directories = '/Volumes/Crucial/x'\nport = 5433\nunix_socket_directories = '/Volumes/Crucial/Tatva/tatva-platform/.local/pg16'\n";
    const hits = stalePathLines(conf);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].line, 3);
    assert.deepEqual(stalePathLines("unix_socket_directories = '/Volumes/WD GREEN/x'"), []);
  });
  it('treats a lock as held only while its process lives', () => {
    const dir = mkdtempSync(join(tmpdir(), 'local-ci-'));
    const lock = join(dir, 'ci.lock');
    assert.equal(lockHolder(lock), null);
    writeFileSync(lock, JSON.stringify({ pid: 4242, started: '2026-11-29T00:00:00Z' }));
    assert.equal(lockHolder(lock, () => true).pid, 4242);
    assert.equal(
      lockHolder(lock, () => false),
      null,
    );
    writeFileSync(lock, 'not json');
    assert.equal(
      lockHolder(lock, () => true),
      null,
    );
  });
  it('runs the four canvas specs with CANVAS_E2E=on and the real-API flows with their stack', () => {
    const canvas = STEPS.find((st) => st.id === 'canvas-e2e');
    assert.equal(canvas.env.CANVAS_E2E, 'on');
    for (const spec of CANVAS_SPECS) assert.ok(canvas.cmd.includes(spec), spec);
    assert.equal(CANVAS_SPECS.length, 4);
    const real = STEPS.find((st) => st.id === 'real-api-e2e');
    assert.equal(real.env.REAL_API_E2E, 'on');
    assert.equal(real.services, true);
    assert.match(real.cmd, /--project=real-api /);
  });
  it('counts skipped Playwright tests apart from passes, with their reason', () => {
    const t = (status, projectName, annotations = []) => ({ status, projectName, annotations });
    const s = playwrightSummary({
      suites: [
        {
          file: 'canvas.spec.ts',
          specs: [
            { title: 'draws', file: 'canvas.spec.ts', tests: [t('expected', 'desktop')] },
            {
              title: 'perf',
              file: 'canvas.spec.ts',
              tests: [t('skipped', 'mobile', [{ type: 'skip', description: 'one run' }])],
            },
          ],
          suites: [
            {
              file: 'canvas.spec.ts',
              specs: [
                { title: 'share', file: 'canvas.spec.ts', tests: [t('unexpected', 'desktop')] },
              ],
            },
          ],
        },
      ],
    });
    assert.equal(s.ran, 2);
    assert.equal(s.passed, 1);
    assert.equal(s.failed, 1);
    assert.deepEqual(s.skipped, [{ title: 'canvas.spec.ts > perf [mobile]', reason: 'one run' }]);
    assert.deepEqual(s.files['canvas.spec.ts'], { ran: 2, skipped: 1 });
  });
});
