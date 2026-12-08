import { readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { AppStatus, ServerVersion, ErrorEnvelope, HealthReady } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';

/** The newest migration file, so the expectation moves with every later migration. */
function newestMigration(): { version: string; name: string } {
  const files = readdirSync(join(__dirname, '../../../packages/db/migrations'))
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort();
  const m = /^(\d{4})_([a-z0-9_]+)\.sql$/.exec(files[files.length - 1] ?? '');
  if (!m) throw new Error('no migrations found');
  return { version: m[1]!, name: m[2]! };
}

let h: Harness;
// MVP-T11: a known commit for GET /version; Railway's own variable must lose to it.
const COMMIT = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
beforeAll(async () => {
  process.env.GIT_COMMIT_SHA = COMMIT;
  process.env.RAILWAY_GIT_COMMIT_SHA = 'ffffffffffffffffffffffffffffffffffffffff';
  h = await createHarness({ valkeyDb: 10 });
});
afterAll(async () => {
  await h?.close();
});

const server = () => h.app.getHttpServer();

describe('test harness', () => {
  it('serves from one listener on 127.0.0.1 that another local process cannot share (D-P8-132)', async () => {
    const before = server().address();
    expect(before).toMatchObject({ address: '127.0.0.1', family: 'IPv4' });
    // supertest reuses a listening server instead of opening a new port per request.
    await request(server()).get('/api/v1/health').expect(200);
    expect(server().address()).toEqual(before);
    const other = createServer();
    const err = await new Promise<NodeJS.ErrnoException>((resolve) => {
      other.once('error', resolve);
      other.listen((before as AddressInfo).port, '127.0.0.1');
    });
    expect(err.code).toBe('EADDRINUSE');
  });
});

describe('GET /api/v1/health', () => {
  it('answers ok with a generated request id and no-store', async () => {
    const res = await request(server()).get('/api/v1/health').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('keeps a valid inbound X-Request-Id and replaces an invalid one', async () => {
    const id = '3f8e8a4e-2b1c-4d8e-9a57-0f6c2d1b7e10';
    const kept = await request(server()).get('/api/v1/health').set('X-Request-Id', id);
    expect(kept.headers['x-request-id']).toBe(id);
    const replaced = await request(server()).get('/api/v1/health').set('X-Request-Id', '<script>');
    expect(replaced.headers['x-request-id']).not.toBe('<script>');
    expect(replaced.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sets security headers and hides the framework', async () => {
    const res = await request(server()).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('GET /api/v1/health/ready', () => {
  it('reports database and Valkey up', async () => {
    const res = await request(server()).get('/api/v1/health/ready').expect(200);
    expect(HealthReady.parse(res.body)).toEqual({
      status: 'ready',
      checks: { database: 'up', valkey: 'up' },
    });
  });
});

describe('GET /api/v1/app/status', () => {
  it('matches the AppStatus contract and is cacheable for 30 s', async () => {
    const res = await request(server()).get('/api/v1/app/status').expect(200);
    const body = AppStatus.parse(res.body);
    expect(body.maintenance.enabled).toBe(false);
    expect(Math.abs(Date.parse(body.server_time) - Date.now())).toBeLessThan(5_000);
    expect(res.headers['cache-control']).toBe('public, max-age=30');
    // No version gate is seeded (MVP-D-118): every platform is null until ops sets one.
    expect(body.min_supported_version).toEqual({ android: null, ios: null });
    expect(body.latest_version).toEqual({ android: null, ios: null });
  });
});

describe('GET /api/v1/version (MVP-T11)', () => {
  it('shows the commit and the newest applied migration, signed out, cacheable for 30 s', async () => {
    const res = await request(server()).get('/api/v1/version').expect(200);
    const body = ServerVersion.parse(res.body);
    expect(body.commit).toBe(COMMIT);
    expect(body.migration).toEqual(newestMigration());
    expect(body.migration!.version >= '0126').toBe(true);
    expect(res.headers['cache-control']).toBe('public, max-age=30');
  });

  it('answers only the two fields and no environment value', async () => {
    const res = await request(server()).get('/api/v1/version').expect(200);
    expect(Object.keys(res.body).sort()).toEqual(['commit', 'migration']);
    expect(JSON.stringify(res.body)).not.toContain('ffffffff');
  });

  it('refuses a write to the route', async () => {
    const res = await request(server()).post('/api/v1/version').send({}).expect(405);
    expect(ErrorEnvelope.parse(res.body).error.code).toBe('METHOD_NOT_ALLOWED');
    expect(res.headers.allow).toBe('GET');
  });
});

describe('unknown routes', () => {
  it('answer 404 NOT_FOUND in the error envelope, with the request id', async () => {
    const res = await request(server()).get('/api/v1/nope').expect(404);
    const body = ErrorEnvelope.parse(res.body);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.request_id).toBe(res.headers['x-request-id']);
  });

  it('answer 405 METHOD_NOT_ALLOWED on a known path with the wrong method', async () => {
    const res = await request(server()).delete('/api/v1/app/status').expect(405);
    expect(res.body.error.code).toBe('METHOD_NOT_ALLOWED');
    expect(res.headers.allow).toBe('GET');
  });
});
