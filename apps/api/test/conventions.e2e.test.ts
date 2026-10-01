import { ErrorEnvelope } from '@tatva/contracts';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VALKEY } from '../src/infra/infra.module';
import { AdminTestController, ConventionsTestController } from './fixtures';
import { createHarness, type Harness } from './harness';

let h: Harness;
beforeAll(async () => {
  h = await createHarness({
    controllers: [ConventionsTestController, AdminTestController],
    valkeyDb: 11,
  });
});
afterAll(async () => {
  await h?.close();
});
const server = () => h.app.getHttpServer();

describe('validation (08 §1.10)', () => {
  it('accepts a valid body and normalises strings (NFC, trim, control characters)', async () => {
    const res = await request(server())
      .post('/api/v1/test/echo')
      .send({ name: '  Café\u0007 ', count: 2 })
      .expect(200);
    expect(res.body).toEqual({ name: 'Café', count: 2 });
  });

  it('rejects with rule names only and never echoes the submitted value', async () => {
    const res = await request(server())
      .post('/api/v1/test/echo')
      .send({ name: 'x', secret_field: '+919812345670' })
      .expect(400);
    const body = ErrorEnvelope.parse(res.body);
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(body.error.details.fields).toEqual(
      expect.arrayContaining([
        { path: 'name', rule: 'too_small' },
        { path: '(root)', rule: 'unrecognized_keys' },
      ]),
    );
    expect(JSON.stringify(res.body)).not.toContain('9812345670');
  });

  it('answers MALFORMED_JSON for unparseable JSON', async () => {
    const res = await request(server())
      .post('/api/v1/test/echo')
      .set('Content-Type', 'application/json')
      .send('{"name":')
      .expect(400);
    expect(res.body.error.code).toBe('MALFORMED_JSON');
  });

  it('answers 415 for a non-JSON body', async () => {
    const res = await request(server())
      .post('/api/v1/test/echo')
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send('name=abc')
      .expect(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('answers 413 above 64 KB', async () => {
    const res = await request(server())
      .post('/api/v1/test/echo')
      .send({ name: 'x'.repeat(70 * 1024) })
      .expect(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('access control (08 §1.5, §1.6)', () => {
  it('fails closed with 500 when a route declares no access policy', async () => {
    const res = await request(server()).get('/api/v1/test/no-policy').expect(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(res.body).not.toHaveProperty('reachable');
  });

  it('answers 401 UNAUTHENTICATED on session routes (sessions arrive in P3)', async () => {
    const res = await request(server()).get('/api/v1/test/private').expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('answers 401 on staff routes without a staff session', async () => {
    const res = await request(server()).get('/api/v1/admin/test/ping').expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('errors', () => {
  it('hides internal and database details behind INTERNAL_ERROR', async () => {
    const res = await request(server()).get('/api/v1/test/boom').expect(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('users_phone_uq');
    expect(text).not.toContain('9812345670');
    expect(res.body.error.request_id).toBe(res.headers['x-request-id']);
  });
});

describe('rate limits (08 §1.13)', () => {
  it('answers 429 RATE_LIMITED with Retry-After once the bucket is empty', async () => {
    await request(server()).get('/api/v1/test/limited').expect(200);
    await request(server()).get('/api/v1/test/limited').expect(200);
    const res = await request(server()).get('/api/v1/test/limited').expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(res.body.error.details.retry_after_s).toBe(Number(res.headers['retry-after']));
  });

  it('applies the default public bucket (L-30) from settings', async () => {
    await h.db.sql`
      UPDATE settings SET value = jsonb_set(value, '{public_default_per_ip_min}', '1') WHERE key = 'limits.rate'`;
    await request(server()).get('/api/v1/test/ping').expect(200);
    const res = await request(server()).get('/api/v1/test/ping').expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    await h.db.sql`
      UPDATE settings SET value = jsonb_set(value, '{public_default_per_ip_min}', '120') WHERE key = 'limits.rate'`;
    await h.valkey.flushdb();
  });

  it('fails open when Valkey is unreachable', async () => {
    const valkey = h.app.get<Redis>(VALKEY);
    valkey.disconnect();
    await request(server()).get('/api/v1/test/ping').expect(200);
    await valkey.connect();
  });
});
