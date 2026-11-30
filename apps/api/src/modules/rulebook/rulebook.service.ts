import { Inject, Injectable } from '@nestjs/common';
import {
  AiRuleConstraintValue,
  AiRuleInstructionValue,
  DesignSceneAny,
  aiRuleInsertStatusAllowed,
  aiRuleTransitionProblem,
  type AdminAiRuleList,
  type AdminAiRuleRow,
  type AdminAiRuleTest,
  type AdminAiRulesQuery,
  type AiRuleSourceKind,
  type AiRuleTestRun,
  type AiRuleTransitionRequest,
  type CreateAiRuleDraft,
  type CreateAiRuleTest,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import {
  constraintValueNames,
  ruleSetFromValues,
  rulesForScene,
  validateScene,
} from '@tatva/design';
import { sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import type { Tx } from '../../common/database/transaction';
import { DB } from '../../infra/infra.module';
import { LiveRulesService } from './live-rules.service';

type Raw = Record<string, unknown>;

const iso = (v: unknown): string | null =>
  v == null ? null : new Date(v as string).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const json = (v: unknown): Record<string, unknown> =>
  (typeof v === 'string' ? JSON.parse(v) : (v ?? {})) as Record<string, unknown>;

const RULE_COLUMNS = sql.raw(`r.id, r.version, r.domain::text AS domain, r.kind::text AS kind,
  r.title, r.description, r.intended_behaviour, r.value, r.applies_to, r.source,
  r.basis::text AS basis, r.confidence::text AS confidence, r.status::text AS status,
  r.source_kind::text AS source_kind, r.approved_by, r.approved_at, r.approver_note, r.updated_at`);

function toTest(t: Raw): AdminAiRuleTest {
  return {
    id: t.id as string,
    case: json(t.case),
    expected: json(t.expected),
    last_result: (t.last_result as 'pass' | 'fail' | null) ?? null,
    last_run_at: iso(t.last_run_at),
  };
}

function toRow(r: Raw, tests: AdminAiRuleTest[]): AdminAiRuleRow {
  return {
    id: r.id as string,
    version: Number(r.version),
    domain: r.domain as AdminAiRuleRow['domain'],
    kind: r.kind as AdminAiRuleRow['kind'],
    title: r.title as string,
    description: r.description as string,
    intended_behaviour: r.intended_behaviour as string,
    value: json(r.value),
    applies_to: json(r.applies_to),
    source: r.source as string,
    basis: r.basis as AdminAiRuleRow['basis'],
    confidence: r.confidence as AdminAiRuleRow['confidence'],
    status: r.status as AdminAiRuleRow['status'],
    source_kind: r.source_kind as AdminAiRuleRow['source_kind'],
    approved_by: (r.approved_by as string | null) ?? null,
    approved_at: iso(r.approved_at),
    approver_note: (r.approver_note as string | null) ?? null,
    updated_at: iso(r.updated_at)!,
    tests,
  };
}

/** Whether one stored case passes for a rule version (pure; exported for tests). */
export function ruleTestPasses(row: AdminAiRuleRow, test: CreateAiRuleTest): boolean {
  if (row.kind === 'constraint') {
    const scene = DesignSceneAny.safeParse(test.case.scene);
    const want = test.expected.finding;
    if (!scene.success || typeof want !== 'boolean') return false;
    const value = AiRuleConstraintValue.safeParse(row.value);
    if (!value.success) return false;
    const base = ruleSetFromValues([{ id: row.id, ...value.data, source: row.source }]);
    const report = validateScene(scene.data, { rules: rulesForScene(scene.data, base) });
    return report.findings.some((f) => f.rule_id === row.id) === want;
  }
  if (row.kind === 'instruction') {
    const text = AiRuleInstructionValue.safeParse(row.value);
    const want = test.expected.contains;
    return text.success && typeof want === 'string' && want.length > 0
      ? text.data.text.includes(want)
      : false;
  }
  return false;
}

/** The checked value of a new version, or a 400 naming the field. */
function checkedValue(id: string, body: CreateAiRuleDraft): Record<string, unknown> {
  const fail = (rule: string) =>
    new ApiError('VALIDATION_FAILED', { fields: [{ path: 'value', rule }] });
  if (body.kind === 'constraint') {
    const names = constraintValueNames(id);
    // Only rules the validator knows can hold values; a new clearance rule needs code first.
    if (!names) throw fail('unknown_constraint');
    const v = AiRuleConstraintValue.safeParse(body.value);
    if (!v.success) throw fail('constraint_value');
    const keys = Object.keys(v.data);
    if (keys.some((k) => !names.includes(k as 'value_mm'))) throw fail('constraint_value_name');
    if (names.includes('preferred_mm') && v.data.preferred_mm === undefined) {
      throw fail('preferred_mm_required');
    }
    return v.data;
  }
  if (body.kind === 'instruction') {
    const v = AiRuleInstructionValue.safeParse(body.value);
    if (!v.success) throw fail('instruction_value');
    return v.data;
  }
  throw fail('check_kind_not_writable');
}

/**
 * AI3-03 staff rulebook: list, versions, new drafts, stored tests, and the one-step promotion
 * (draft, tested, approved, active, retired). Every write is one transaction with its
 * `audit_log` row. Activating retires the current active version first (one active per id), then
 * refreshes the API's live rule set so the validator uses the new value at once.
 */
@Injectable()
export class RulebookService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
    private readonly live: LiveRulesService,
  ) {}

  private async testsFor(
    keys: { id: string; version: number }[],
  ): Promise<Map<string, AdminAiRuleTest[]>> {
    const out = new Map<string, AdminAiRuleTest[]>();
    if (!keys.length) return out;
    const ids = [...new Set(keys.map((k) => k.id))];
    const rows = await this.db.sql<Raw[]>`
      SELECT id, rule_id, version, "case", expected, last_result, last_run_at
        FROM ai_rule_tests WHERE rule_id = ANY(${ids}) ORDER BY created_at, id`;
    for (const t of rows) {
      const k = `${t.rule_id as string}@${Number(t.version)}`;
      out.set(k, [...(out.get(k) ?? []), toTest(t)]);
    }
    return out;
  }

  private async rows(where: ReturnType<typeof sql>): Promise<AdminAiRuleRow[]> {
    const raw = (await this.db.db.execute(sql`
      SELECT ${RULE_COLUMNS} FROM ai_rules r WHERE ${where}
       ORDER BY r.domain, r.id, r.version DESC`)) as unknown as Raw[];
    const tests = await this.testsFor(
      raw.map((r) => ({ id: r.id as string, version: Number(r.version) })),
    );
    return raw.map((r) => toRow(r, tests.get(`${r.id as string}@${Number(r.version)}`) ?? []));
  }

  /** The latest version of every rule id (or every version when a status filter is given). */
  async list(q: AdminAiRulesQuery): Promise<AdminAiRuleList> {
    const parts = [sql`true`];
    if (q.domain) parts.push(sql`r.domain = ${q.domain}::ai_rule_domain`);
    if (q.kind) parts.push(sql`r.kind = ${q.kind}::ai_rule_kind`);
    if (q.status) parts.push(sql`r.status = ${q.status}::ai_rule_status`);
    else {
      parts.push(sql`r.version = (SELECT max(m.version) FROM ai_rules m WHERE m.id = r.id)`);
    }
    return { data: await this.rows(sql.join(parts, sql` AND `)) };
  }

  /** Every version of one rule id, newest first; 404 for an unknown id. */
  async versions(id: string): Promise<AdminAiRuleList> {
    const data = await this.rows(sql`r.id = ${id}`);
    if (!data.length) throw new ApiError('NOT_FOUND');
    return { data };
  }

  private async one(tx: Tx, id: string, version: number): Promise<AdminAiRuleRow> {
    const [r] = (await tx.execute(sql`
      SELECT ${RULE_COLUMNS} FROM ai_rules r WHERE r.id = ${id} AND r.version = ${version}
         FOR UPDATE`)) as unknown as Raw[];
    if (!r) throw new ApiError('NOT_FOUND');
    const tests = (await tx.execute(sql`
      SELECT id, "case", expected, last_result, last_run_at FROM ai_rule_tests
       WHERE rule_id = ${id} AND version = ${version} ORDER BY created_at, id`)) as unknown as Raw[];
    return toRow(r, tests.map(toTest));
  }

  /**
   * A new draft version (the next number) of a rule id. `sourceKind: 'ai'` is how an AI suggestion
   * enters the rulebook: it can only ever be a draft, like a staff draft.
   */
  async createDraft(
    actor: { staffId: string | null; reason: string },
    id: string,
    body: CreateAiRuleDraft,
    sourceKind: Exclude<AiRuleSourceKind, 'seed'> = 'staff',
    status: AdminAiRuleRow['status'] = 'draft',
  ): Promise<AdminAiRuleRow> {
    if (!aiRuleInsertStatusAllowed(sourceKind, status)) {
      throw new ApiError('INVALID_STATE', { reason: 'drafts_only' });
    }
    const value = checkedValue(id, body);
    return this.db.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`ai_rules:${id}`}))`);
      const [prev] = (await tx.execute(sql`
        SELECT kind::text AS kind, domain::text AS domain, coalesce(max(version), 0)::int AS v
          FROM ai_rules WHERE id = ${id} GROUP BY kind, domain`)) as unknown as Raw[];
      if (prev && (prev.kind !== body.kind || prev.domain !== body.domain)) {
        throw new ApiError('VALIDATION_FAILED', { fields: [{ path: 'kind', rule: 'same_rule' }] });
      }
      const version = prev ? Number(prev.v) + 1 : 1;
      await tx.execute(sql`
        INSERT INTO ai_rules (id, version, domain, kind, title, description, intended_behaviour,
                              value, applies_to, source, basis, confidence, status, source_kind,
                              created_by)
        VALUES (${id}, ${version}, ${body.domain}::ai_rule_domain, ${body.kind}::ai_rule_kind,
                ${body.title}, ${body.description}, ${body.intended_behaviour},
                ${JSON.stringify(value)}::jsonb, ${JSON.stringify(body.applies_to)}::jsonb,
                ${body.source}, ${body.basis}::ai_rule_basis, ${body.confidence}::ai_rule_confidence,
                'draft', ${sourceKind}::ai_rule_source_kind, ${actor.staffId})`);
      await this.audit.write(tx, {
        actor: actor.staffId
          ? { actorType: 'staff', actorId: actor.staffId, reason: actor.reason }
          : { actorType: 'system', reason: actor.reason },
        action: 'ai.rule_draft',
        entityType: 'ai_rules',
        entityId: null,
        after: {
          id,
          version,
          kind: body.kind,
          domain: body.domain,
          value,
          source_kind: sourceKind,
        },
      });
      return this.one(tx, id, version);
    });
  }

  /** Stores one test case for a draft (tests are fixed once a version is tested). */
  async addTest(
    actor: { staffId: string; reason: string },
    id: string,
    version: number,
    body: CreateAiRuleTest,
  ): Promise<AdminAiRuleRow> {
    return this.db.db.transaction(async (tx) => {
      const row = await this.one(tx, id, version);
      if (row.status !== 'draft') throw new ApiError('INVALID_STATE', { reason: 'tests_fixed' });
      await tx.execute(sql`
        INSERT INTO ai_rule_tests (rule_id, version, "case", expected)
        VALUES (${id}, ${version}, ${JSON.stringify(body.case)}::jsonb, ${JSON.stringify(body.expected)}::jsonb)`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: actor.staffId, reason: actor.reason },
        action: 'ai.rule_test_add',
        entityType: 'ai_rules',
        entityId: null,
        after: { id, version },
      });
      return this.one(tx, id, version);
    });
  }

  /** Runs every stored case for a version and records the results. */
  async runTests(
    actor: { staffId: string; reason: string },
    id: string,
    version: number,
  ): Promise<AiRuleTestRun> {
    return this.db.db.transaction(async (tx) => {
      const row = await this.one(tx, id, version);
      let passed = 0;
      for (const t of row.tests) {
        const ok = ruleTestPasses(row, { case: t.case, expected: t.expected });
        if (ok) passed++;
        await tx.execute(sql`
          UPDATE ai_rule_tests SET last_result = ${ok ? 'pass' : 'fail'}, last_run_at = now()
           WHERE id = ${t.id}`);
      }
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: actor.staffId, reason: actor.reason },
        action: 'ai.rule_test_run',
        entityType: 'ai_rules',
        entityId: null,
        after: { id, version, passed, failed: row.tests.length - passed },
      });
      const after = await this.one(tx, id, version);
      return { passed, failed: row.tests.length - passed, tests: after.tests };
    });
  }

  /** One step forward in the promotion order; activating retires the current active version. */
  async transition(
    actor: { staffId: string; reason: string },
    id: string,
    version: number,
    body: AiRuleTransitionRequest,
  ): Promise<AdminAiRuleRow> {
    const out = await this.db.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`ai_rules:${id}`}))`);
      const row = await this.one(tx, id, version);
      const note = body.approver_note?.trim() || null;
      const problem = aiRuleTransitionProblem({
        from: row.status,
        to: body.to,
        domain: row.domain,
        kind: row.kind,
        approvedBy: body.to === 'approved' ? actor.staffId : row.approved_by,
        approverNote: note,
        testResults: row.tests.map((t) => t.last_result),
      });
      if (problem) throw new ApiError('INVALID_STATE', { reason: problem });
      let retired: number | null = null;
      if (body.to === 'active') {
        const [prev] = (await tx.execute(sql`
          UPDATE ai_rules SET status = 'retired' WHERE id = ${id} AND status = 'active'
          RETURNING version`)) as unknown as Raw[];
        retired = prev ? Number(prev.version) : null;
      }
      if (body.to === 'approved') {
        await tx.execute(sql`
          UPDATE ai_rules SET status = 'approved', approved_by = ${actor.staffId},
                 approved_at = now(), approver_note = ${note}
           WHERE id = ${id} AND version = ${version}`);
      } else {
        await tx.execute(sql`
          UPDATE ai_rules SET status = ${body.to}::ai_rule_status
           WHERE id = ${id} AND version = ${version}`);
      }
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: actor.staffId, reason: actor.reason },
        action: 'ai.rule_status',
        entityType: 'ai_rules',
        entityId: null,
        before: { id, version, status: row.status },
        after: {
          id,
          version,
          status: body.to,
          ...(retired !== null ? { retired_version: retired } : {}),
          ...(note ? { approver_note: note } : {}),
        },
      });
      return this.one(tx, id, version);
    });
    if (out.kind === 'constraint' && (body.to === 'active' || body.to === 'retired')) {
      await this.live.refresh();
    }
    return out;
  }
}
