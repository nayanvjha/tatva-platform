import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminTestController, ConventionsTestController } from './fixtures';
import { createHarness, type Harness } from './harness';

let h: Harness;
beforeAll(async () => {
  h = await createHarness({
    controllers: [ConventionsTestController, AdminTestController],
    valkeyDb: 12,
  });
});
afterAll(async () => {
  await h?.close();
});
const server = () => h.app.getHttpServer();

async function setMaintenance(value: object) {
  await h.db
    .sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb WHERE key = 'maintenance'`;
}

describe('maintenance mode (08 §1.15, A-23)', () => {
  it('blocks member routes with an honest 503 MAINTENANCE and Retry-After', async () => {
    const endsAt = new Date(Date.now() + 10 * 60_000).toISOString();
    await setMaintenance({
      enabled: true,
      message_key: 'maintenance.planned',
      starts_at: null,
      ends_at: endsAt,
    });

    const res = await request(server()).get('/api/v1/test/ping').expect(503);
    expect(res.body.error.code).toBe('MAINTENANCE');
    expect(res.body.error.details.ends_at).toBe(endsAt);
    const retry = Number(res.headers['retry-after']);
    expect(retry).toBeGreaterThan(500);
    expect(retry).toBeLessThanOrEqual(600);
  });

  it('keeps GET /app/status and the health probes available, reporting the window', async () => {
    const status = await request(server()).get('/api/v1/app/status').expect(200);
    expect(status.body.maintenance.enabled).toBe(true);
    expect(status.body.maintenance.message_key).toBe('maintenance.planned');
    await request(server()).get('/api/v1/health').expect(200);
  });

  it('does not affect the staff realm', async () => {
    const res = await request(server()).get('/api/v1/admin/test/ping');
    expect(res.status).toBe(401);
  });

  it('uses Retry-After 300 when no end time is set', async () => {
    await setMaintenance({ enabled: true, message_key: null, starts_at: null, ends_at: null });
    const res = await request(server()).get('/api/v1/test/ping').expect(503);
    expect(res.headers['retry-after']).toBe('300');
  });

  it('lifts as soon as the setting is switched off', async () => {
    await setMaintenance({ enabled: false, message_key: null, starts_at: null, ends_at: null });
    await request(server()).get('/api/v1/test/ping').expect(200);
  });
});
