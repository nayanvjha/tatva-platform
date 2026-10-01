import { createServer } from 'node:http';
import pinoHttp, { type Options } from 'pino-http';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Env } from '../../config/env';
import { loggerParams, serializeError } from './logger';

describe('serializeError', () => {
  it('drops query, parameters and detail from database errors', () => {
    const err = Object.assign(new Error('duplicate key'), {
      code: '23505',
      constraint_name: 'users_phone_uq',
      query: 'INSERT INTO users (phone) VALUES ($1)',
      parameters: ['+919812345670'],
      detail: 'Key (phone)=(+919812345670) already exists.',
    });
    const out = serializeError(err);
    expect(out).toMatchObject({ type: 'Error', code: '23505', constraint: 'users_phone_uq' });
    expect(JSON.stringify(out)).not.toContain('9812345670');
    expect(out).not.toHaveProperty('query');
  });
});

describe('request logs (08 §1.17 P-3)', () => {
  it('record the route template, method and status only: no query, headers, body or token', async () => {
    const lines: string[] = [];
    const stream = { write: (line: string) => lines.push(line) };
    const params = loggerParams({ LOG_LEVEL: 'info', RELEASE: 'test', APP_ENV: 'test' } as Env)
      .pinoHttp as Options;
    const log = pinoHttp({ ...params, transport: undefined }, stream);
    const server = createServer((req, res) => {
      Object.assign(req, { id: 'req-1', routeTemplate: '/api/v1/me/consents' });
      log(req, res);
      res.statusCode = 401;
      res.end('{}');
    });
    await request(server)
      .post('/api/v1/me/consents?phone=9876543210&q=private+search')
      .set('Authorization', 'Bearer test-only-bearer-token-value')
      .set('Cookie', '__Host-tatva_admin=test-only-cookie')
      .send({ otp_code: '123456', name: 'Asha Rao' })
      .expect(401);

    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(entry).toMatchObject({
      route: '/api/v1/me/consents',
      req: { id: 'req-1', method: 'POST' },
      res: { status: 401 },
    });
    expect(Object.keys(entry.req as object).sort()).toEqual(['id', 'method']);
    for (const secret of [
      '9876543210',
      'private',
      'test-only-bearer',
      'test-only-cookie',
      '123456',
      'Asha',
    ])
      expect(lines[0]).not.toContain(secret);
  });
});
