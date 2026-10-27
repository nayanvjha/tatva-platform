import type { Sql } from 'postgres';

/**
 * MB-6 removal SLA sweep (prompt 07 section 5.5): every 15 minutes, on the maintenance queue, as
 * the J-08 verification sweep does. "Overdue" is derived (`due_at < now() AND status <>
 * 'resolved'`) and never written to the request row. Each request that becomes overdue, or whose
 * rights-holder acknowledgement clock passes without an acknowledgement, gets one system audit row
 * (deduplicated on the audit log), which is what a future ADM-02 badge counts. No email (the
 * channel is not built).
 */
export const REMOVAL_SLA_SWEEP_JOB = 'removal-sla-sweep';

export interface RemovalSlaResult {
  overdue: number;
  ack_overdue: number;
  raised: number;
}

export async function runRemovalSlaSweep(sql: Sql): Promise<RemovalSlaResult> {
  const overdue = await sql<{ id: string; kind: string }[]>`
    SELECT id, kind::text AS kind FROM removal_requests
     WHERE status <> 'resolved' AND due_at < now()
     ORDER BY due_at LIMIT 200`;
  const ackOverdue = await sql<{ id: string; kind: string }[]>`
    SELECT id, kind::text AS kind FROM removal_requests
     WHERE status = 'open' AND acknowledge_due_at IS NOT NULL AND acknowledge_due_at < now()
     ORDER BY acknowledge_due_at LIMIT 200`;
  let raised = 0;
  const raise = async (id: string, kind: string, action: string) => {
    const done = await sql`
      INSERT INTO audit_log (actor_type, action, entity_type, entity_id, after)
      SELECT 'system', ${action}, 'removal_request', ${id}, ${JSON.stringify({ kind })}::jsonb
       WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = ${action} AND entity_id = ${id})
      RETURNING id`;
    raised += done.length;
  };
  for (const r of overdue) await raise(r.id, r.kind, 'removal.overdue');
  for (const r of ackOverdue) await raise(r.id, r.kind, 'removal.acknowledge_overdue');
  return { overdue: overdue.length, ack_overdue: ackOverdue.length, raised };
}
