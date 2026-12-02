import {
  AdminAiRuleList,
  AdminAiRuleRow,
  AiRuleTestRun,
  DesignRulesResponse,
  ErrorEnvelope,
  type DesignScene,
} from '@tatva/contracts';
import {
  DEFAULT_RULES,
  DEFAULT_RULES_SET_VERSION,
  createBlankScene,
  measurement,
  objectFromLibrary,
  ruleValuesOf,
  validateScene,
} from '@tatva/design';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LiveRulesService } from '../src/modules/rulebook/live-rules.service';
import { RulebookService } from '../src/modules/rulebook/rulebook.service';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * AI3-03 Tatva AI rulebook: `GET /design/rules` serves exactly the compiled defaults while the table
 * matches seed 093; staff draft, test, approve and activate a new BED-01 version through
 * `/admin/ai/rules` (audited, one step at a time); after activation the validator the API runs
 * gives a different clearance result with no code change.
 */
let h: Harness;
let ops: string;
let sup: string;
let support: string;
let token: string;
const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error;
const admin = (cookie: string, method: 'get' | 'post', path: string, reason = 'Rulebook check') => {
  const agent = request(server());
  const t = agent[method](`/api/v1/admin/ai/rules${path}`)
    .set('Cookie', cookie)
    .set('Origin', ADMIN_ORIGIN);
  return method === 'post' ? t.set('X-Action-Reason', encodeURIComponent(reason)) : t;
};

function bedroomWithBed(): DesignScene {
  const scene = createBlankScene({
    name: 'Master bedroom',
    roomType: 'master_bedroom',
    width: measurement(3_600, 'tape', { onSite: true }),
    depth: measurement(4_200, 'tape', { onSite: true }),
    ceilingHeight: measurement(2_900, 'tape', { onSite: true }),
  });
  // One side of the bed has 400 mm; the compiled BED-01 asks 600.
  const bed = objectFromLibrary('bed-queen-panel', 'bed-1', 400 + 810, 1_050);
  return { ...scene, objects: [bed] };
}

const bedFindings = (rules: ReturnType<LiveRulesService['forScene']>) =>
  validateScene(bedroomWithBed(), { rules }).findings.filter((f) => f.rule_id === 'BED-01');

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 4 });
  ops = await staffSession(h, 'ops-rulebook@tatva.test', 'ops');
  sup = await staffSession(h, 'founder-rulebook@tatva.test', 'super_admin');
  support = await staffSession(h, 'support-rulebook@tatva.test', 'support');
  token = (await memberFactory(h, '98724')('Asha Nair', 'homeowner')).token;
  await h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled: true })}::jsonb
                  WHERE key = 'features.design_studio'`;
});

/** Saves the bedroom through the real design route; returns the BED-01 findings the API stored. */
async function savedBedFindings(projectId: string, base: number): Promise<unknown[]> {
  const res = await request(server())
    .put(`/api/v1/design/projects/${projectId}/scene`)
    .set(bearer(token))
    .send({ base_version: base, scene: bedroomWithBed() })
    .expect(200);
  const body = res.body as { validation: { findings: { rule_id: string }[] } };
  return body.validation.findings.filter((f) => f.rule_id === 'BED-01');
}
afterAll(async () => {
  await h?.close();
});

describe('GET /design/rules', () => {
  it('needs a session and serves exactly the compiled defaults while the table matches the seed', async () => {
    await request(server()).get('/api/v1/design/rules').expect(401);
    const res = await request(server()).get('/api/v1/design/rules').set(bearer(token)).expect(200);
    const body = DesignRulesResponse.parse(res.body);
    expect(body).toEqual({
      version: DEFAULT_RULES_SET_VERSION,
      rules: ruleValuesOf(DEFAULT_RULES),
    });
    expect(res.headers['cache-control']).toBe('private, max-age=3600');
    expect(res.headers.etag).toBe(`"${DEFAULT_RULES_SET_VERSION}"`);
    await request(server())
      .get('/api/v1/design/rules')
      .set(bearer(token))
      .set('If-None-Match', `"${DEFAULT_RULES_SET_VERSION}"`)
      .expect(304);
  });
});

describe('/admin/ai/rules', () => {
  it('lists the seeded rules for Ops and Super admin, filters, and refuses Support', async () => {
    const all = AdminAiRuleList.parse((await admin(ops, 'get', '').expect(200)).body).data;
    expect(all.filter((r) => r.kind === 'constraint')).toHaveLength(9);
    const eng = AdminAiRuleList.parse(
      (await admin(sup, 'get', '?domain=engineering&kind=constraint').expect(200)).body,
    ).data;
    expect(eng.map((r) => r.id)).toEqual(['SRV-01']);
    const drafts = AdminAiRuleList.parse(
      (await admin(ops, 'get', '?status=draft').expect(200)).body,
    ).data;
    // AI3-09 (seed 106): the FUR-* furniture range rules are draft `check` rows beside the
    // instruction drafts.
    expect(
      drafts.every(
        (r) =>
          r.status === 'draft' &&
          (r.kind === 'instruction' || (r.kind === 'check' && r.domain === 'furniture')),
      ),
    ).toBe(true);
    expect(drafts.filter((r) => r.kind === 'check')).toHaveLength(10);
    expect(code((await admin(support, 'get', '').expect(403)).body).code).toBe(
      'STAFF_ROLE_REQUIRED',
    );
    expect(code((await admin(ops, 'get', '/NOPE-99').expect(404)).body).code).toBe('NOT_FOUND');
  });

  it('refuses values the validator cannot use', async () => {
    const draft = (value: object, kind = 'constraint', id = 'BED-01') =>
      admin(ops, 'post', `/${id}/versions`).send({
        domain: 'spatial',
        kind,
        title: 'Bed side access',
        value,
        source: 'Staff test',
        basis: 'assumption',
        confidence: 'low',
      });
    await draft({ value_mm: 500 }).expect(400); // BED-01 has a preferred value
    await draft({ value_mm: 500, preferred_mm: 400 }).expect(400);
    await draft({ value_mm: 500 }, 'constraint', 'NEW-01').expect(400); // no code reads it
    await draft({ value_mm: 500 }, 'check', 'NEW-01').expect(400);
    await draft({ value_mm: 500 }, 'instruction').expect(400); // kind differs from the rule
    await admin(ops, 'post', '/BED-01/versions').unset('X-Action-Reason').send({}).expect(400);
  });

  it('acceptance: a new active BED-01 version changes the clearance result with no code change', async () => {
    const live = h.app.get(LiveRulesService);
    const project = await request(server())
      .post('/api/v1/design/projects')
      .set(bearer(token))
      .set('Idempotency-Key', randomUUID())
      .send({ title: 'Bedroom', room_type: 'master_bedroom' })
      .expect(201);
    const projectId = (project.body as { id: string }).id;
    expect(await savedBedFindings(projectId, 0)).toHaveLength(1);
    const before = bedFindings(live.forScene(bedroomWithBed()));
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({ required_mm: 600, measured_mm: 400 });

    const v2 = AdminAiRuleRow.parse(
      (
        await admin(ops, 'post', '/BED-01/versions')
          .send({
            domain: 'spatial',
            kind: 'constraint',
            title: 'Bed side access',
            value: { value_mm: 400, preferred_mm: 750 },
            source: 'Staff review: 400 mm for a wall-side bed (Tatva assumption)',
            basis: 'assumption',
            confidence: 'low',
          })
          .expect(201)
      ).body,
    );
    expect(v2).toMatchObject({ version: 2, status: 'draft', source_kind: 'staff' });

    // No skipping: a draft cannot be approved or activated, and cannot be tested with no cases.
    const step = (cookie: string, to: string, extra: object = {}) =>
      admin(cookie, 'post', '/BED-01/versions/2/status').send({ to, ...extra });
    expect(code((await step(sup, 'active').expect(409)).body).details).toMatchObject({
      reason: 'not_next_step',
    });
    expect(code((await step(ops, 'tested').expect(409)).body).details).toMatchObject({
      reason: 'tests_not_passed',
    });

    await admin(ops, 'post', '/BED-01/versions/2/tests')
      .send({ case: { scene: bedroomWithBed() }, expected: { finding: false } })
      .expect(201);
    const run = AiRuleTestRun.parse(
      (await admin(ops, 'post', '/BED-01/versions/2/tests/run').expect(200)).body,
    );
    expect(run).toMatchObject({ passed: 1, failed: 0 });

    await step(ops, 'tested').expect(200);
    expect(code((await step(ops, 'approved').expect(403)).body).code).toBe('STAFF_ROLE_REQUIRED');
    const approved = AdminAiRuleRow.parse((await step(sup, 'approved').expect(200)).body);
    expect(approved.approved_by).toBeTruthy();
    // Still the compiled value until activation.
    expect(bedFindings(live.forScene(bedroomWithBed()))).toHaveLength(1);

    const active = AdminAiRuleRow.parse((await step(sup, 'active').expect(200)).body);
    expect(active.status).toBe('active');
    const versions = AdminAiRuleList.parse(
      (await admin(ops, 'get', '/BED-01').expect(200)).body,
    ).data;
    expect(versions.map((r) => [r.version, r.status])).toEqual([
      [2, 'active'],
      [1, 'retired'],
    ]);

    expect(bedFindings(live.forScene(bedroomWithBed()))).toHaveLength(0);
    // The real save route validates with the active value too.
    expect(await savedBedFindings(projectId, 1)).toHaveLength(0);
    const served = DesignRulesResponse.parse(
      (await request(server()).get('/api/v1/design/rules').set(bearer(token)).expect(200)).body,
    );
    expect(served.version).not.toBe(DEFAULT_RULES_SET_VERSION);
    expect(served.rules.find((r) => r.id === 'BED-01')).toMatchObject({ value_mm: 400 });

    const audit = await h.db.sql<{ action: string; reason: string }[]>`
      SELECT action, reason FROM audit_log WHERE entity_type = 'ai_rules' ORDER BY created_at`;
    expect(audit.map((a) => a.action)).toEqual([
      'ai.rule_draft',
      'ai.rule_test_add',
      'ai.rule_test_run',
      'ai.rule_status',
      'ai.rule_status',
      'ai.rule_status',
    ]);
    expect(audit.every((a) => a.reason === 'Rulebook check')).toBe(true);

    // Retiring the only active version falls back to the compiled value.
    await step(sup, 'retired').expect(200);
    expect(bedFindings(live.forScene(bedroomWithBed()))).toHaveLength(1);
  });

  it('an engineering rule needs an approver note', async () => {
    await admin(ops, 'post', '/SRV-01/versions')
      .send({
        domain: 'engineering',
        kind: 'constraint',
        title: 'Service point kept reachable',
        value: { value_mm: 150 },
        source: 'Staff test',
        basis: 'assumption',
        confidence: 'low',
      })
      .expect(201);
    const scene = bedroomWithBed();
    await admin(ops, 'post', '/SRV-01/versions/2/tests')
      .send({ case: { scene }, expected: { finding: false } })
      .expect(201);
    await admin(ops, 'post', '/SRV-01/versions/2/tests/run').expect(200);
    const step = (to: string, extra: object = {}) =>
      admin(sup, 'post', '/SRV-01/versions/2/status').send({ to, ...extra });
    await step('tested').expect(200);
    expect(code((await step('approved').expect(409)).body).details).toMatchObject({
      reason: 'needs_engineer_note',
    });
    const ok = AdminAiRuleRow.parse(
      (await step('approved', { approver_note: 'Needs the MEP engineer to confirm' }).expect(200))
        .body,
    );
    expect(ok.approver_note).toBe('Needs the MEP engineer to confirm');
  });
});

describe('AI suggestions', () => {
  it('only ever enter as drafts', async () => {
    const svc = h.app.get(RulebookService);
    const body = {
      domain: 'lighting' as const,
      kind: 'instruction' as const,
      title: 'Soft bedside light',
      description: '',
      intended_behaviour: '',
      value: { text: 'Keep bedside light soft and warm.' },
      applies_to: {},
      source: 'AI suggestion',
      basis: 'expert' as const,
      confidence: 'low' as const,
    };
    const actor = { staffId: null, reason: 'AI suggestion' };
    await expect(svc.createDraft(actor, 'LGT-BED-01', body, 'ai', 'active')).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
    const row = await svc.createDraft(actor, 'LGT-BED-01', body, 'ai');
    expect(row).toMatchObject({ version: 2, status: 'draft', source_kind: 'ai' });
  });
});

describe('LiveRulesService fallback', () => {
  it('keeps the compiled defaults when the table is empty or cannot be read', async () => {
    const empty = LiveRulesService.withLoader(() => Promise.resolve([]));
    await empty.refresh();
    expect(empty.response()).toEqual({
      version: DEFAULT_RULES_SET_VERSION,
      rules: ruleValuesOf(DEFAULT_RULES),
    });
    const broken = LiveRulesService.withLoader(() =>
      Promise.reject(new Error('relation "ai_rules" does not exist')),
    );
    await broken.refresh();
    expect(broken.base()).toBe(DEFAULT_RULES);
    const junk = LiveRulesService.withLoader(() =>
      Promise.resolve([
        { id: 'BED-01', value_mm: Number.NaN },
        { id: 'ZZZ-01', value_mm: 5 },
      ]),
    );
    await junk.refresh();
    expect(junk.base()).toEqual(DEFAULT_RULES);
  });
});
