// W0.07 (WP-06): the real API stack for the Playwright project `real-api` (REAL_API_E2E=on).
// playwright.config.ts starts it as a web server: `node --no-warnings e2e/real-api/stack.ts`.
//
// Creates a temporary database on the test cluster (migrated and seeded, the harness pattern in
// apps/api/test/harness.ts), turns on the switches the five flows need, then starts the built API
// (apps/api/dist/main.js) and the built worker (apps/worker/dist/main.js) against it, Valkey and
// the SeaweedFS stand-in. Test mode only: the dev SMS logger with the allow-listed test code, the
// fake Tatva AI adapter (no provider key is passed on), test-only S3 identities and fresh random
// keys. On SIGTERM or SIGINT it stops both and drops the database. It never falls back to the
// stub: if a service cannot be reached it exits at once, naming the address it tried (AC-05).
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface TempDb {
  url: string;
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
  drop(): Promise<void>;
}
interface RedisClient {
  connect(): Promise<void>;
  flushdb(): Promise<unknown>;
  quit(): Promise<unknown>;
}

function fail(message: string): never {
  process.stderr.write(`real-api stack: ${message}\n`);
  process.exit(1);
}

// Set by playwright.config.ts from e2e/real-api/stack-config.ts, the one place they are written.
const REAL_API = process.env.REAL_API ?? '';
const STACK_FILE = process.env.REAL_API_STACK_FILE ?? '';
const TEST_CODE = process.env.REAL_API_TEST_CODE ?? '';
const TEST_PHONES = (process.env.REAL_API_TEST_PHONES ?? '').split(',').filter(Boolean);
if (!REAL_API || !STACK_FILE || !TEST_CODE || !TEST_PHONES.length)
  fail('start it through Playwright (REAL_API_E2E=on), which sets its addresses');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const requireFrom = (pkg: string) => createRequire(join(root, pkg, 'package.json'));
const logDir = resolve(process.env.REAL_API_LOG_DIR ?? join(root, '.local/real-api'));
mkdirSync(logDir, { recursive: true });

const adminUrl =
  process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres@127.0.0.1:5433/postgres';
const valkeyBase = process.env.TEST_VALKEY_URL ?? 'redis://127.0.0.1:6380';
const s3 = process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9002';
// Logical database 15, flushed at start. The real-API run is opt-in and one heavy run at a time.
const valkeyUrl = `${valkeyBase}/15`;

/** Resolves when host:port accepts a TCP connection within 3 s, else exits naming the address. */
function reachable(name: string, url: string): Promise<void> {
  const u = new URL(url);
  const port = Number(u.port || (u.protocol === 'http:' ? 80 : 0));
  return new Promise((done) => {
    const socket = connect({ host: u.hostname, port, timeout: 3_000 });
    socket.once('connect', () => {
      socket.destroy();
      done();
    });
    const refuse = () => {
      socket.destroy();
      fail(`${name} is not reachable at ${u.host}. Run bash infra/local/up.sh`);
    };
    socket.once('timeout', refuse);
    socket.once('error', refuse);
  });
}

await reachable('Postgres', adminUrl);
await reachable('Valkey', valkeyBase);
await reachable('S3 stand-in (SeaweedFS)', s3);

let createTempDatabase: () => Promise<TempDb>;
try {
  ({ createTempDatabase } = requireFrom('packages/db')('@tatva/db/testing') as {
    createTempDatabase: () => Promise<TempDb>;
  });
} catch {
  fail('packages/db is not built. Run pnpm turbo run build --filter=@tatva/api...');
}
const db = await createTempDatabase();

// Switches the five flows need, on in this database only (TEST settings; the seed leaves them off).
for (const key of [
  'features.web_member_signin',
  'features.plan_studio',
  'features.plan_sheets',
  'features.project_record',
  'features.project_spine',
  'features.canvas_web',
  'features.canvas_sharing',
]) {
  await db.sql`INSERT INTO settings (key, value, description)
               VALUES (${key}, '{"enabled":true}'::jsonb, 'W0.07 real-api run')
               ON CONFLICT (key) DO UPDATE SET value = settings.value || '{"enabled":true}'::jsonb`;
}

const b64 = () => randomBytes(32).toString('base64');
const env: NodeJS.ProcessEnv = {
  ...process.env,
  APP_ENV: 'test',
  PORT: new URL(REAL_API).port,
  DATABASE_URL: db.url,
  VALKEY_URL: valkeyUrl,
  LOG_LEVEL: process.env.REAL_API_LOG_LEVEL ?? 'info',
  SETTINGS_CACHE_MS: '0',
  TRUST_PROXY_HOPS: '0',
  OTP_HMAC_KEY: randomBytes(32).toString('hex'),
  SMS_PROVIDER: 'dev_log',
  OTP_TEST_NUMBERS: TEST_PHONES.join(','),
  OTP_TEST_CODE: TEST_CODE,
  STAFF_SECRET_KEY: b64(),
  VERIFICATION_ENC_KEY: b64(),
  VERIFICATION_ENC_KEY_VERSION: '1',
  VERIFICATION_HMAC_KEY: b64(),
  DISCOVERY_CURSOR_KEY: b64(),
  WEB_FORWARD_SECRET: b64(),
  // The browser calls the API from the web test server's origin (cookie writes check it).
  PUBLIC_WEB_URL: 'http://localhost:3000',
  PUBLIC_ORIGINS: 'http://localhost:3000',
  ADMIN_ORIGINS: 'http://admin.localhost:3000',
  S3_ENDPOINT: s3,
  S3_PUBLIC_ENDPOINT: s3,
  S3_FORCE_PATH_STYLE: 'true',
  S3_PRIVATE_BUCKET: 'tatva-test-private',
  S3_MEDIA_BUCKET: 'tatva-test-media',
  S3_ACCESS_KEY_ID: 'tatva-local',
  S3_SECRET_ACCESS_KEY: 'test-only-s3-secret',
  // Worker: images are approved without a provider, push is recorded in memory.
  MODERATION_PROVIDER: 'dev_approve',
  PUSH_PROVIDER: 'fake',
};
// No provider key reaches the stack, whatever the shell holds: the fake adapter only.
for (const k of ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'OPENAI_API_KEY', 'FAL_KEY', 'SENTRY_DSN'])
  delete env[k];

// Flush this run's Valkey database (rate limits and queues from an earlier run).
const { Redis } = requireFrom('apps/api')('ioredis') as {
  Redis: new (url: string, o: object) => RedisClient;
};
const valkey = new Redis(valkeyUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
await valkey.connect();
await valkey.flushdb();
await valkey.quit();

const children: ChildProcess[] = [];
let stopping = false;

async function stop(code: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill('SIGTERM');
  await Promise.all(
    children.map(
      (c) =>
        new Promise<void>((done) => {
          if (c.exitCode !== null) return done();
          const t = setTimeout(() => {
            c.kill('SIGKILL');
            done();
          }, 5_000);
          c.once('exit', () => {
            clearTimeout(t);
            done();
          });
        }),
    ),
  );
  await db
    .drop()
    .catch((e: unknown) => process.stderr.write(`real-api stack: drop failed: ${String(e)}\n`));
  process.exit(code);
}

function start(name: string, cwd: string) {
  const logPath = join(logDir, `${name}.log`);
  const log = createWriteStream(logPath, { flags: 'w' });
  const child = spawn(process.execPath, ['dist/main.js'], {
    cwd: join(root, cwd),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  child.once('exit', (code, signal) => {
    if (stopping) return;
    process.stderr.write(
      `real-api stack: ${name} stopped (${code ?? signal}); log in ${logPath}\n`,
    );
    void stop(1);
  });
  children.push(child);
}

writeFileSync(
  STACK_FILE,
  JSON.stringify(
    {
      api: REAL_API,
      database_url: db.url,
      log_dir: logDir,
      postgres_module: requireFrom('packages/db').resolve('postgres'),
    },
    null,
    2,
  ),
);
process.on('SIGTERM', () => void stop(0));
process.on('SIGINT', () => void stop(0));
start('api', 'apps/api');
start('worker', 'apps/worker');
process.stdout.write(
  `real-api stack: API on ${REAL_API}, database ${new URL(db.url).pathname.slice(1)}, logs in ${logDir}\n`,
);
