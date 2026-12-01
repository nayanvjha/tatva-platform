import { randomUUID } from 'node:crypto';
import { DiscoveryService, Reflector } from '@nestjs/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RouteCatalogue } from '../src/common/access/route-catalogue';
import {
  RATE_LIMIT_KEY,
  SKIP_RATE_LIMIT_KEY,
  type RateLimitPolicy,
} from '../src/common/rate-limit/rate-limit.decorator';
import { errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { LIFTED_BUCKETS, trackCKit } from './track-c-kit';

/**
 * Rate-limit coverage for Track C (TC14.4 item 5, D-TC-109). Walks the real RouteCatalogue for the
 * Track C prefixes and prints each route with its explicit bucket or the default the global guard
 * gives it (L-29 signed in, L-30 public). Fails when a write route has neither an explicit bucket nor
 * an accepted default listed below with its reason, and when an explicit bucket names a
 * `limits.rate` key the settings do not hold (the guard would then fall back silently). Then, for
 * every explicit member-keyed Track C bucket whose limit was not already proved elsewhere, the call
 * at limit plus one answers 429 RATE_LIMITED with Retry-After.
 */

const TRACK_C = [
  '/api/v1/studio',
  '/api/v1/canvas',
  '/api/v1/ideas',
  '/api/v1/boards',
  '/api/v1/shared-boards',
  '/api/v1/community',
  '/api/v1/me/interests',
  '/api/v1/me/canvas-preferences',
  '/api/v1/me/homeowner-profile',
  '/api/v1/admin/studio',
  // ARD 03C: the AI Redesign workspace (L-40 reads, L-41 writes, per-IP public data reads).
  '/api/v1/workspace',
  // G-04: the public AI limits read for the pricing page (`app.limits`, 60 per minute per address).
  '/api/v1/app/limits',
  // G-05: the collections reads and the node tree (per-address buckets).
  '/api/v1/collections',
  '/api/v1/taxonomy/nodes',
  // G-06: the staff Collections workspace (staff writes keep the guard's default, as admin/studio).
  '/api/v1/admin/collections',
  '/api/v1/admin/taxonomy/nodes',
  // G-10: the project spine (home-project routes keep the L-PLAN bucket) and the member's lists.
  '/api/v1/home-projects',
  '/api/v1/me/projects',
  '/api/v1/me/library',
  '/api/v1/me/project-invites',
  // G-11: the image engine routes (strict, fail-closed buckets on every spend route).
  '/api/v1/ai/images',
];

/** Write routes that keep the guard's default on purpose (D-TC-109), each with its reason. */
const ACCEPTED_DEFAULTS: Record<string, string> = {
  'DELETE /api/v1/boards/:id/exports/:exportId':
    'the phone deletes its own finished PDF after sharing (D-A4-13); L-29 300 per minute per member',
  'PUT /api/v1/me/interests': 'a settings page saved by hand; L-29 300 per minute per member',
  'PUT /api/v1/me/canvas-preferences':
    'a settings page saved by hand; L-29 300 per minute per member',
  'PATCH /api/v1/me/homeowner-profile':
    'a profile page saved by hand; L-29 300 per minute per member',
};
/** Staff writes: signed in with two factors, every write audited with a reason; L-29 per staff. */
const STAFF_PREFIX = '/api/v1/admin/studio/';
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

let h: Harness;
let kit: ReturnType<typeof trackCKit>;
let member: { token: string; userId: string };

interface Row {
  route: string;
  bucket: string;
  explicit: RateLimitPolicy | null;
}
let rows: Row[];
/** Every route in the app (TD-10 checks routes outside the Track C prefixes). */
let allRows: Row[];

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 10 });
  kit = trackCKit(h, '9861');
  await kit.open();
  member = await kit.homeowner('Bucket Member', 'homeowner');

  const reflector = h.app.get(Reflector);
  const controllers = new Map(
    h.app
      .get(DiscoveryService)
      .getControllers()
      .flatMap((w) => (w.metatype ? [[w.metatype.name, w.metatype] as const] : [])),
  );
  allRows = h.app
    .get(RouteCatalogue)
    .routes()
    .map((r) => {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- Nest's own target type
      const type = controllers.get(r.controller)! as Function;
      const handler = (type.prototype as Record<string, () => unknown>)[r.handler]!;
      // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- Nest's own target type
      const targets: Function[] = [handler, type];
      const skipped = reflector.getAllAndOverride<boolean | undefined>(
        SKIP_RATE_LIMIT_KEY,
        targets,
      );
      const explicit =
        reflector.getAllAndOverride<RateLimitPolicy | undefined>(RATE_LIMIT_KEY, targets) ?? null;
      const auth = r.access?.auth;
      const fallback = auth === 'session' || auth === 'staff' ? 'L-29 (default)' : 'L-30 (default)';
      return {
        route: `${r.method} ${r.path}`,
        bucket: skipped ? 'none' : explicit ? explicit.id : fallback,
        explicit,
      };
    })
    .sort((a, b) => a.route.localeCompare(b.route));
  rows = allRows.filter((r) => {
    const path = r.route.split(' ')[1]!;
    return TRACK_C.some((p) => path === p || path.startsWith(`${p}/`));
  });
});

afterAll(async () => {
  await h?.close();
});

describe('Track C rate-limit coverage (D-TC-109)', () => {
  it('lists every Track C route with its bucket', () => {
    expect(rows.length).toBeGreaterThan(60);
    process.stdout.write(`${rows.map((r) => `${r.bucket.padEnd(15)} ${r.route}`).join('\n')}\n`);
    // Health probes are the only routes that skip the guard; none is in Track C.
    expect(rows.filter((r) => r.bucket === 'none')).toEqual([]);
  });

  it('gives every write route an explicit bucket or an accepted default with a reason', () => {
    const unexplained = rows
      .filter((r) => WRITE.has(r.route.split(' ')[0]!) && !r.explicit)
      .filter(
        (r) =>
          !ACCEPTED_DEFAULTS[r.route] &&
          !r.route.split(' ')[1]!.startsWith(STAFF_PREFIX) &&
          !/^\/api\/v1\/admin\/(collections|taxonomy\/nodes)/.test(r.route.split(' ')[1]!),
      )
      .map((r) => r.route);
    expect(unexplained).toEqual([]);
    // The accepted list names only routes that exist and still use the default.
    for (const route of Object.keys(ACCEPTED_DEFAULTS)) {
      expect(rows.find((r) => r.route === route)?.explicit, route).toBeNull();
    }
  });

  it('ARD 13: every workspace route has its own explicit bucket (L-40 reads, L-41 writes)', () => {
    // G-11's image engine spend routes under /workspace carry their own strict buckets (next test).
    const ws = rows.filter(
      (r) =>
        r.route.split(' ')[1]!.startsWith('/api/v1/workspace/') &&
        !/\/workspace\/projects\/:id\/(masked-edits|variations)(\/|$)/.test(r.route),
    );
    expect(ws.length).toBeGreaterThan(15);
    const wrong = ws
      .filter((r) => {
        const method = r.route.split(' ')[0]!;
        const path = r.route.split(' ')[1]!;
        const want = /\/workspace\/(styles|room-types)$/.test(path)
          ? 'L-WORKSPACE-PUBLIC'
          : WRITE.has(method)
            ? 'L-41'
            : 'L-40';
        return r.explicit?.id !== want;
      })
      .map((r) => `${r.route} ${r.bucket}`);
    expect(wrong).toEqual([]);
  });

  it('G-11: every image engine spend route has its own strict (fail-closed) bucket', () => {
    const spend = rows.filter(
      (r) =>
        r.route.startsWith('POST ') &&
        (/\/api\/v1\/ai\/images\//.test(r.route) ||
          /\/workspace\/projects\/:id\/(masked-edits|variations)$/.test(r.route)),
    );
    expect(spend.map((r) => r.route).sort()).toEqual([
      'POST /api/v1/ai/images/:outputId/enhance',
      'POST /api/v1/ai/images/:outputId/outpaint',
      'POST /api/v1/ai/images/:outputId/upscale',
      'POST /api/v1/ai/images/concepts',
      'POST /api/v1/ai/images/generate',
      'POST /api/v1/workspace/projects/:id/masked-edits',
      'POST /api/v1/workspace/projects/:id/variations',
    ]);
    for (const r of spend)
      expect({ route: r.route, strict: r.explicit?.strict }).toEqual({
        route: r.route,
        strict: true,
      });
  });

  it('TD-10 (G-26 gap): every route that starts a paid AI run fails closed', () => {
    const spend = [
      'POST /api/v1/ai/room-analysis',
      'POST /api/v1/ai/briefs',
      'POST /api/v1/ai/moodboards',
      'POST /api/v1/ai/moodboards/:runId/swap',
      'POST /api/v1/rooms/redesigns',
      'POST /api/v1/rooms/redesigns/:runId/revise',
      'POST /api/v1/workspace/projects/:id/generations',
      'POST /api/v1/workspace/projects/:id/prompt-assist',
      'POST /api/v1/workspace/projects/:id/references',
      'POST /api/v1/workspace/projects/:id/edits',
      'POST /api/v1/workspace/projects/:id/segments',
      'POST /api/v1/conversations/:id/pro-tools/:tool/drafts',
    ];
    for (const route of spend) {
      const row = allRows.find((r) => r.route === route);
      expect({ route, found: Boolean(row), strict: row?.explicit?.strict }).toEqual({
        route,
        found: true,
        strict: true,
      });
    }
  });

  it('reads every explicit bucket limit from a limits.rate key the settings hold', async () => {
    const [row] = await h.db.sql<{ value: Record<string, unknown> }[]>`
      SELECT value FROM settings WHERE key = 'limits.rate'`;
    const missing = rows
      .filter((r) => r.explicit?.limitSetting && !(r.explicit.limitSetting in row!.value))
      .map((r) => `${r.route} ${r.explicit!.limitSetting}`);
    expect(missing).toEqual([]);
  });
});

describe('429 with Retry-After at the limit plus one, member buckets (D-TC-109)', () => {
  const id = randomUUID();
  // Guest buckets and L-HIDE are proved in their own suites (studio, studio-search, studio-find,
  // studio-search-aids, studio-detail-tc5, ideas, ideas-search, member-controls-tc6a).
  const cases: [string, string, (token?: string) => request.Test][] = [
    ['L-CANVAS', 'ideas_member_per_min', (t) => kit.get('/api/v1/canvas/feed', t)],
    ['L-IDEAS', 'ideas_member_per_min', (t) => kit.get('/api/v1/ideas', t)],
    ['L-IDEAS-D', 'ideas_detail_per_min', (t) => kit.get(`/api/v1/ideas/${id}`, t)],
    ['L-IDEAS-R', 'ideas_related_per_min', (t) => kit.get(`/api/v1/ideas/${id}/related`, t)],
    [
      'L-IDEAS-S',
      'ideas_search_member_per_min',
      (t) => kit.post('/api/v1/ideas/search', t).send({ q: 'teak' }),
    ],
    ['L-STUDIO', 'studio_member_per_min', (t) => kit.get('/api/v1/studio/feed', t)],
    ['L-STUDIO-D', 'studio_detail_per_min', (t) => kit.get(`/api/v1/studio/designs/${id}`, t)],
    [
      'L-STUDIO-S',
      'ideas_search_member_per_min',
      (t) => kit.post('/api/v1/studio/search', t).send({ q: 'teak' }),
    ],
    [
      'L-STUDIO-F',
      'ideas_search_member_per_min',
      (t) => kit.post('/api/v1/studio/find', t).send({ q: 'teak' }),
    ],
    [
      'L-STUDIO-SU',
      'studio_suggest_member_per_min',
      (t) => kit.get('/api/v1/studio/search/suggest?q=jap', t),
    ],
    ['L-COMMUNITY', 'studio_member_per_min', (t) => kit.get('/api/v1/community/status', t)],
    [
      'L-32',
      'boards_write_per_min',
      (t) =>
        request(h.app.getHttpServer())
          .post('/api/v1/boards')
          .set(bearer(t!))
          .set('Idempotency-Key', randomUUID())
          .send({ name: 'Bucket board' }),
    ],
  ];

  it.each(cases)('%s (%s)', async (bucket, setting, call) => {
    await kit.rate({ [setting]: 2 });
    await h.valkey.flushdb();
    try {
      for (let i = 0; i < 2; i += 1) expect((await call(member.token)).status).not.toBe(429);
      const third = await call(member.token);
      expect(third.status, bucket).toBe(429);
      expect(errorOf(third.body).code).toBe('RATE_LIMITED');
      expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
    } finally {
      await kit.rate({ [setting]: LIFTED_BUCKETS[setting as keyof typeof LIFTED_BUCKETS] });
      await h.valkey.flushdb();
    }
  });

  it('L-CANVAS-G: a guest on the one feed passes the per-IP bucket too', async () => {
    await kit.rate({ ideas_guest_per_ip_min: 2 });
    await h.valkey.flushdb();
    try {
      await kit.get('/api/v1/canvas/feed').expect(200);
      await kit.get('/api/v1/canvas/feed').expect(200);
      const third = await kit.get('/api/v1/canvas/feed');
      expect(third.status).toBe(429);
      expect(errorOf(third.body).code).toBe('RATE_LIMITED');
      expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
      // The member bucket is separate: a signed-in read still passes.
      await kit.get('/api/v1/canvas/feed', member.token).expect(200);
    } finally {
      await kit.rate({ ideas_guest_per_ip_min: LIFTED_BUCKETS.ideas_guest_per_ip_min });
      await h.valkey.flushdb();
    }
  });
});
