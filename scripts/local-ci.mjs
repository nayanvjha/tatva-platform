#!/usr/bin/env node
// Local CI runner (W0.01, Scenario 2). Mirrors .github/workflows/ci.yml step for step, at
// concurrency 1, so the 8 GB Mac can stand in for hosted CI when GitHub Actions is unavailable.
//
//   bash scripts/local-ci.sh [--from <step>] [--only <step>] [--ai-eval] [--web-e2e] [--images]
//
// Each step ends PASS, FAIL, SKIPPED or NOT RUN (with a reason). A failing step is recorded and
// the run goes on, so one run shows the whole picture; the exit code is non-zero if any step
// failed. Reports go to .local/ci-reports/<timestamp>-<sha>/ (summary.md, summary.json, logs).
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  openSync,
  closeSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The canvas UI specs (G-13 to G-16), run by the canvas-e2e step. */
export const CANVAS_SPECS = [
  'e2e/canvas.spec.ts',
  'e2e/canvas-collab.spec.ts',
  'e2e/canvas-interior.spec.ts',
  'e2e/canvas-realtime.spec.ts',
];

/** The ci.yml jobs, in order. `group` decides which flag turns a step on. */
export const STEPS = [
  {
    id: 'gitleaks',
    group: 'base',
    name: 'secret scan',
    cmd: 'gitleaks git --config .gitleaks.toml --redact --no-banner .',
  },
  { id: 'actionlint', group: 'base', name: 'infrastructure (workflows)', cmd: 'actionlint' },
  { id: 'format', group: 'base', name: 'format:check', cmd: 'pnpm format:check' },
  {
    id: 'build',
    group: 'base',
    name: 'turbo run build',
    cmd: 'pnpm turbo run build --concurrency=1 --ui=stream --no-daemon',
  },
  // The API typecheck needs more than the default Node heap on this machine (ran out at the default).
  {
    id: 'lint',
    group: 'base',
    name: 'turbo run lint typecheck',
    cmd: 'pnpm turbo run lint typecheck --concurrency=1 --ui=stream --no-daemon --continue',
    env: { NODE_OPTIONS: '--max-old-space-size=4096' },
  },
  {
    id: 'test',
    group: 'base',
    name: 'turbo run test',
    cmd: 'pnpm turbo run test --concurrency=1 --ui=stream --no-daemon --continue',
    services: true,
  },
  {
    id: 'openapi',
    group: 'base',
    name: 'OpenAPI document is generated from the contracts',
    cmd: 'pnpm --filter @tatva/contracts openapi && git diff --exit-code packages/contracts/openapi',
  },
  { id: 'scripts', group: 'base', name: 'test:scripts', cmd: 'pnpm test:scripts' },
  {
    id: 'ai-eval',
    group: 'ai-eval',
    name: 'AI evaluation (fake adapter)',
    cmd: 'pnpm turbo run build --filter=@tatva/ai... --ui=stream --no-daemon && pnpm --filter @tatva/api exec vitest run test/ai/eval.test.ts test/ai/analysis-eval.test.ts && node scripts/ai-eval.mjs fake apps/api/test/ai/dev/manifest.json .local',
  },
  {
    id: 'web-e2e',
    group: 'web-e2e',
    name: 'web smoke (Playwright)',
    cmd: 'pnpm --filter @tatva/web e2e && PLAN_STUDIO_E2E=on PLAN_BEGINNER_E2E=on pnpm --filter @tatva/web exec playwright test --project=plan-beginner-desktop --project=plan-beginner-tablet --project=plan-beginner-phone',
    env: { CI: 'true' },
  },
  // W0.07: the four canvas specs, which skip unless CANVAS_E2E=on (the stub's in-memory canvas and
  // the realtime service on 4101). Needs @tatva/realtime built beside the web build.
  {
    id: 'canvas-e2e',
    group: 'web-e2e',
    name: 'canvas UI (Playwright, CANVAS_E2E=on)',
    cmd: `pnpm turbo run build --filter=@tatva/realtime --ui=stream --no-daemon && pnpm --filter @tatva/web exec playwright test ${CANVAS_SPECS.join(' ')} --project=desktop --reporter=list,json`,
    env: { CI: 'true', CANVAS_E2E: 'on' },
    playwright: true,
  },
  // W0.07: the five flows against the real API, worker and a temporary database (REAL_API_E2E=on).
  {
    id: 'real-api-e2e',
    group: 'web-e2e',
    name: 'real API flows (Playwright, REAL_API_E2E=on)',
    cmd: 'pnpm turbo run build --filter=@tatva/api --filter=@tatva/worker --ui=stream --no-daemon && pnpm --filter @tatva/web exec playwright test --project=real-api --project=real-api-phone --workers=1 --reporter=list,json',
    env: { CI: 'true', REAL_API_E2E: 'on' },
    services: true,
    playwright: true,
  },
  { id: 'images', group: 'images', name: 'images.yml', cmd: null },
];

export function parseArgs(argv) {
  const opts = { from: null, only: null, aiEval: false, webE2e: false, images: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--from' || a === '--only') {
      const v = argv[++i];
      if (!v || !STEPS.some((s) => s.id === v))
        throw new Error(`${a} needs one of: ${STEPS.map((s) => s.id).join(', ')}`);
      opts[a.slice(2)] = v;
    } else if (a === '--ai-eval') opts.aiEval = true;
    else if (a === '--web-e2e') opts.webE2e = true;
    else if (a === '--images') opts.images = true;
    else if (a === '--full') {
      opts.aiEval = true;
      opts.webE2e = true;
      opts.images = true;
    } else if (a === '-h' || a === '--help') opts.help = true;
    else throw new Error(`unknown flag ${a}`);
  }
  if (opts.from && opts.only) throw new Error('use --from or --only, not both');
  return opts;
}

/** The steps to run, with the reason a step is skipped. */
export function planSteps(opts) {
  const startAt = opts.from ? STEPS.findIndex((s) => s.id === opts.from) : 0;
  return STEPS.map((s, i) => {
    if (opts.only)
      return {
        ...s,
        run: s.id === opts.only,
        reason: s.id === opts.only ? null : 'not selected (--only)',
      };
    if (i < startAt) return { ...s, run: false, reason: `before --from ${opts.from}` };
    if (s.group === 'ai-eval' && !opts.aiEval)
      return { ...s, run: false, reason: 'optional stage; pass --ai-eval' };
    if (s.group === 'web-e2e' && !opts.webE2e)
      return { ...s, run: false, reason: 'optional stage; pass --web-e2e' };
    if (s.group === 'images' && !opts.images)
      return { ...s, run: false, reason: 'optional stage; pass --images (needs Docker)' };
    return { ...s, run: true, reason: null };
  });
}

/**
 * W0.07: what a Playwright JSON report says: counts, and every test that did not run with its
 * reason (the `test.skip` description), so a skipped spec is never counted as a pass.
 */
export function playwrightSummary(report) {
  const out = { ran: 0, passed: 0, failed: 0, flaky: 0, skipped: [], files: {} };
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const file = spec.file ?? suite.file ?? '';
        const f = (out.files[file] ??= { ran: 0, skipped: 0 });
        if (t.status === 'skipped') {
          const why = (t.annotations ?? []).find((a) => a.type === 'skip')?.description;
          out.skipped.push({
            title: `${file} > ${spec.title} [${t.projectName}]`,
            reason: why ?? 'no reason given',
          });
          f.skipped++;
          continue;
        }
        out.ran++;
        f.ran++;
        if (t.status === 'expected') out.passed++;
        else if (t.status === 'flaky') out.flaky++;
        else out.failed++;
      }
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites ?? []) walk(suite);
  return out;
}

/** Lines in a Postgres conf that still point at the old Crucial drive (moved 28 Nov 2026). */
export function stalePathLines(confText) {
  return confText
    .split('\n')
    .map((line, i) => ({ line: i + 1, text: line }))
    .filter((l) => !l.text.trimStart().startsWith('#') && l.text.includes('/Volumes/Crucial'));
}

/** A lock is held when its file names a live process. */
export function lockHolder(lockPath, isAlive = processAlive) {
  if (!existsSync(lockPath)) return null;
  try {
    const held = JSON.parse(readFileSync(lockPath, 'utf8'));
    return held.pid && isAlive(held.pid) ? held : null;
  } catch {
    return null;
  }
}

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const sh = (cmd, cwd) => spawnSync('bash', ['-c', cmd], { cwd, encoding: 'utf8' });

/** Services the tests need. Returns the first problem as a sentence, or null. */
export function servicesProblem(cwd) {
  if (sh('pg_isready -h 127.0.0.1 -p 5433', cwd).status !== 0)
    return 'Postgres on 127.0.0.1:5433 is not answering. Run bash infra/local/up.sh';
  if (sh('valkey-cli -p 6380 ping', cwd).stdout.trim() !== 'PONG')
    return 'Valkey on 127.0.0.1:6380 is not answering. Run bash infra/local/up.sh';
  const s3 = sh("curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:9002/", cwd).stdout.trim();
  if (!s3 || s3 === '000')
    return 'S3 stand-in (SeaweedFS) on 127.0.0.1:9002 is not answering. Run bash infra/local/up.sh';
  return null;
}

/** Run one command, killing it if it prints nothing for `quietMs` (a hang, not a slow test). */
function runStep(cmd, { cwd, env, logPath, quietMs }) {
  return new Promise((done) => {
    const fd = openSync(logPath, 'a');
    const child = spawn('bash', ['-c', cmd], {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['ignore', fd, fd],
      detached: true,
    });
    let lastSize = 0,
      lastChange = Date.now(),
      hung = false;
    const timer = setInterval(() => {
      const size = statSync(logPath).size;
      if (size !== lastSize) {
        lastSize = size;
        lastChange = Date.now();
        return;
      }
      if (Date.now() - lastChange > quietMs) {
        hung = true;
        try {
          process.kill(-child.pid, 'SIGTERM');
        } catch {
          /* gone */
        }
        setTimeout(() => {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            /* gone */
          }
        }, 5000);
      }
    }, 10_000);
    child.on('exit', (code, signal) => {
      clearInterval(timer);
      closeSync(fd);
      done({ code, signal, hung });
    });
  });
}

async function main() {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`local-ci: ${e.message}`);
    process.exit(2);
  }
  if (opts.help) {
    console.log(
      readFileSync(fileURLToPath(import.meta.url), 'utf8')
        .split('\n')
        .slice(1, 10)
        .join('\n'),
    );
    return;
  }

  // Preflight: stale drive paths, another run, then services.
  const conf = join(root, '.local/pg16/postgresql.conf');
  if (existsSync(conf)) {
    const stale = stalePathLines(readFileSync(conf, 'utf8'));
    if (stale.length) {
      console.error(
        `local-ci: BLOCKED: stale /Volumes/Crucial path in ${conf}:${stale[0].line}: ${stale[0].text.trim()}`,
      );
      process.exit(3);
    }
  }
  mkdirSync(join(root, '.local'), { recursive: true });
  const lockPath = join(root, '.local/ci.lock');
  const holder = lockHolder(lockPath);
  if (holder) {
    console.error(
      `local-ci: BLOCKED: another local-ci run (pid ${holder.pid}) has held the lock since ${holder.started}`,
    );
    process.exit(4);
  }
  const check = sh(
    "pgrep -f 'turbo run lint typecheck test --concurrency=4' || true",
    root,
  ).stdout.trim();
  if (check) {
    console.error(
      'local-ci: BLOCKED: a `pnpm check` run is in progress (one heavy run at a time on this Mac)',
    );
    process.exit(4);
  }
  const steps = planSteps(opts);
  if (steps.some((s) => s.run && s.services)) {
    const problem = servicesProblem(root);
    if (problem) {
      console.error(`local-ci: BLOCKED: ${problem}`);
      process.exit(5);
    }
  }
  writeFileSync(lockPath, JSON.stringify({ pid: process.pid, started: new Date().toISOString() }));
  const release = () => {
    try {
      rmSync(lockPath);
    } catch {
      /* already gone */
    }
  };
  process.on('exit', release);
  process.on('SIGINT', () => process.exit(130));

  const sha = sh('git rev-parse --short HEAD', root).stdout.trim();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = join(root, '.local/ci-reports', `${stamp}-${sha}`);
  mkdirSync(dir, { recursive: true });
  const meta = {
    sha,
    branch: sh('git rev-parse --abbrev-ref HEAD', root).stdout.trim(),
    dirty: sh('git status --porcelain', root).stdout.trim() !== '',
    node: process.version,
    pnpm: sh('pnpm --version', root).stdout.trim(),
    gitleaks: sh('gitleaks version', root).stdout.trim(),
    actionlint: sh('actionlint -version | head -1', root).stdout.trim(),
    started: new Date().toISOString(),
    flags: process.argv.slice(2),
  };
  const env = {
    TEST_DATABASE_ADMIN_URL:
      process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres@127.0.0.1:5433/postgres',
    TEST_VALKEY_URL: process.env.TEST_VALKEY_URL ?? 'redis://127.0.0.1:6380',
    EXPO_PUBLIC_API_BASE_URL: 'http://127.0.0.1:4000/api/v1',
    CI: 'true',
  };
  const results = [];
  const total = steps.filter((s) => s.run).length;
  let n = 0;
  for (const s of steps) {
    const logPath = join(
      dir,
      `${String(STEPS.findIndex((x) => x.id === s.id) + 1).padStart(2, '0')}-${s.id}.log`,
    );
    if (!s.run) {
      results.push({
        id: s.id,
        name: s.name,
        status: s.group === 'base' ? 'SKIPPED' : 'NOT RUN',
        reason: s.reason,
      });
      continue;
    }
    if (s.id === 'images') {
      const docker = sh('docker info >/dev/null 2>&1 && echo up', root).stdout.trim();
      results.push({
        id: s.id,
        name: s.name,
        status: 'NOT RUN',
        reason: docker
          ? 'images.yml is a Docker build; run it on hosted CI'
          : 'Docker daemon not running',
      });
      continue;
    }
    if (s.services) {
      const problem = servicesProblem(root);
      if (problem) {
        results.push({ id: s.id, name: s.name, status: 'FAIL', reason: problem });
        continue;
      }
    }
    n++;
    console.log(`local-ci: step ${n} of ${total}: ${s.name} ...`);
    writeFileSync(logPath, `$ ${s.cmd}\n`);
    const t0 = Date.now();
    const pwJson = join(dir, `${s.id}-playwright.json`);
    const pwEnv = s.playwright
      ? { PLAYWRIGHT_JSON_OUTPUT_NAME: pwJson, REAL_API_LOG_DIR: join(dir, s.id) }
      : {};
    const r = await runStep(s.cmd, {
      cwd: root,
      env: { ...env, ...(s.env ?? {}), ...pwEnv },
      logPath,
      quietMs: 15 * 60_000,
    });
    const secs = Math.round((Date.now() - t0) / 1000);
    const status = r.code === 0 ? 'PASS' : 'FAIL';
    const reason = r.hung
      ? 'no output for 15 minutes; stopped as a hang'
      : r.code === 0
        ? null
        : `exit ${r.code ?? r.signal}`;
    const tests =
      s.playwright && existsSync(pwJson)
        ? playwrightSummary(JSON.parse(readFileSync(pwJson, 'utf8')))
        : undefined;
    results.push({ id: s.id, name: s.name, status, reason, seconds: secs, log: logPath, tests });
    console.log(`local-ci: ${status} ${s.name} (${secs} s)${reason ? ` ${reason}` : ''}`);
  }
  meta.finished = new Date().toISOString();
  const failed = results.some((r) => r.status === 'FAIL');
  const full = opts.aiEval && opts.webE2e;
  writeFileSync(join(dir, 'summary.json'), JSON.stringify({ ...meta, full, results }, null, 2));
  const md = [
    `# Local CI report ${stamp}`,
    '',
    `- Commit: ${meta.sha} on ${meta.branch}${meta.dirty ? ' (uncommitted changes present)' : ''}`,
    `- Tools: node ${meta.node}, pnpm ${meta.pnpm}, gitleaks ${meta.gitleaks}, ${meta.actionlint}`,
    `- Started ${meta.started}, finished ${meta.finished}`,
    `- Coverage: ${full ? 'full (all five ci.yml jobs)' : 'partial (pass --ai-eval and --web-e2e for all five ci.yml jobs)'}`,
    `- Result: ${failed ? 'FAIL' : 'PASS'}`,
    '',
    '| Step | Status | Time | Reason or log |',
    '|---|---|---|---|',
    ...results.map(
      (r) =>
        `| ${r.name} | ${r.status} | ${r.seconds != null ? `${r.seconds} s` : ''} | ${r.reason ?? ''}${r.log ? ` ${r.log}` : ''} |`,
    ),
    ...results
      .filter((r) => r.tests)
      .flatMap((r) => [
        '',
        `## ${r.name}: ${r.tests.ran} run (${r.tests.passed} passed, ${r.tests.failed} failed, ${r.tests.flaky} flaky), ${r.tests.skipped.length} skipped`,
        '',
        ...Object.entries(r.tests.files).map(
          ([file, c]) => `- ${file}: ${c.ran} run, ${c.skipped} skipped`,
        ),
        ...(r.tests.skipped.length
          ? [
              '',
              'Skipped, with the reason:',
              ...r.tests.skipped.map((t) => `- ${t.title}: ${t.reason}`),
            ]
          : []),
      ]),
  ].join('\n');
  writeFileSync(join(dir, 'summary.md'), md + '\n');
  console.log(`\n${md}\n\nlocal-ci: report in ${dir}`);
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
