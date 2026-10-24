import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AppStatus, ErrorEnvelope, HealthReady } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';

let h: Harness;
beforeAll(async () => {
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
