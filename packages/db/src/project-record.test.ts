import { randomUUID } from 'node:crypto';
import { computeTotals, estimateLineAmount } from '@tatva/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from './migrator';
import * as schema from './schema';
import { createTempDatabase } from './testing/temp-database';

/**
 * Migrations 0040 and 0041 and seed 032: the project record (Track A, Project Record Part 1, PR1.1;
 * D-PR1-03, D-PR1-04, D-PR1-05, D-PR1-07, D-PR1-08, D-PR1-13, D-PR1-20, D-PR1-21).
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;

beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.drop();
});

let n = 0;
async function member(): Promise<string> {
  n += 1;
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status) VALUES (${`+9190410${String(n).padStart(5, '0')}`}, 'Neha Jain', 'active')
    RETURNING id`;
  return u!.id;
}

async function professional(): Promise<{ id: string; userId: string }> {
  const userId = await member();
  const [category] = await temp.sql<
    { id: string }[]
  >`SELECT id FROM categories WHERE slug = 'painters'`;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO professionals (user_id, slug, display_name, primary_category_id)
    VALUES (${userId}, ${`ankit-pr1-${n}`}, 'Ankit Sharma', ${category!.id}) RETURNING id`;
  return { id: p!.id, userId };
}

interface Pair {
  conversationId: string;
  homeownerId: string;
  pro: { id: string; userId: string };
}

async function pair(): Promise<Pair> {
  const homeownerId = await member();
  const pro = await professional();
  const [c] = await temp.sql<{ id: string }[]>`
    INSERT INTO conversations (homeowner_user_id, professional_id, status, first_reply_at)
    VALUES (${homeownerId}, ${pro.id}, 'active', now()) RETURNING id`;
  return { conversationId: c!.id, homeownerId, pro };
}

async function project(p: Pair, title = 'Kitchen and living room'): Promise<string> {
  const [row] = await temp.sql<{ id: string }[]>`
    INSERT INTO projects (conversation_id, homeowner_user_id, professional_id, title, created_by_user_id)
    VALUES (${p.conversationId}, ${p.homeownerId}, ${p.pro.id}, ${title}, ${p.pro.userId}) RETURNING id`;
  return row!.id;
}

async function draft(projectId: string, version = 1): Promise<void> {
  await temp.sql`INSERT INTO project_estimates (project_id, version) VALUES (${projectId}, ${version})`;
}

async function addLine(
  projectId: string,
  version: number,
  lineNo: number,
  quantity: string,
  rate: number,
  amount?: number,
) {
  return temp.sql`
    INSERT INTO project_estimate_lines (project_id, version, line_no, label, quantity, unit, rate_paise, amount_paise)
    VALUES (${projectId}, ${version}, ${lineNo}, 'Base cabinet', ${quantity}::numeric, 'nos', ${rate},
            ${amount ?? estimateLineAmount({ quantity: Number(quantity), rate_paise: rate })})`;
}

async function send(projectId: string, version: number, reason: string | null = null) {
  return temp.sql`
    UPDATE project_estimates SET status = 'sent', sent_at = now(), change_reason = ${reason}
     WHERE project_id = ${projectId} AND version = ${version}`;
}

describe('0040 project_event message kind (D-PR1-05)', () => {
  it('appends project_event to message_kind', async () => {
    const values = await temp.sql<{ v: string }[]>`
      SELECT unnest(enum_range(NULL::message_kind))::text AS v`;
    // 0054 (BF-140, DS-061) appends `plan` after it; `project_event` stays in place.
    const kinds = values.map((r) => r.v);
    expect(kinds).toContain('project_event');
    expect(kinds.indexOf('plan')).toBe(kinds.indexOf('project_event') + 1);
  });

  it('needs the fallback body, a client id and a project_event card naming its event; no sender needed', async () => {
    const p = await pair();
    const card = JSON.stringify({ type: 'project_event', event_id: randomUUID() });
    const insert = (
      body: string | null,
      c: string | null,
      clientId: string | null = randomUUID(),
    ) =>
      temp.sql`
        INSERT INTO messages (conversation_id, kind, body, card, client_msg_id)
        VALUES (${p.conversationId}, 'project_event', ${body}, ${c}::jsonb, ${clientId})`;
    await insert('Ankit sent an estimate for Kitchen. Update Tatva to open it.', card);
    await expect(insert(null, card)).rejects.toThrow(/messages_project_event_ck/);
    await expect(insert('Line', null)).rejects.toThrow(/messages_project_event_ck/);
    await expect(insert('Line', card, null)).rejects.toThrow(/messages_project_event_ck/);
    await expect(insert('Line', JSON.stringify({ type: 'project_event' }))).rejects.toThrow(
      /messages_project_event_ck/,
    );
    await expect(
      insert('Line', JSON.stringify({ type: 'document', event_id: randomUUID() })),
    ).rejects.toThrow(/messages_project_event_ck/);
  });

  it('still refuses a card on a text message', async () => {
    const p = await pair();
    await expect(
      temp.sql`
        INSERT INTO messages (conversation_id, sender_user_id, kind, body, card, client_msg_id)
        VALUES (${p.conversationId}, ${p.homeownerId}, 'text', 'Hi', '{"type":"project_event"}'::jsonb, ${randomUUID()})`,
    ).rejects.toThrow(/messages_card_ck/);
  });
});

describe('0041 projects (D-PR1-03, D-PR1-04)', () => {
  it('adds the four tables to the Drizzle mirror', () => {
    expect(schema.ALL_TABLES).toEqual(
      expect.arrayContaining([
        'projects',
        'project_estimates',
        'project_estimate_lines',
        'project_events',
      ]),
    );
  });

  it('keeps the project people equal to the conversation pair (trigger)', async () => {
    const p = await pair();
    const stranger = await member();
    const other = await professional();
    await expect(
      temp.sql`
        INSERT INTO projects (conversation_id, homeowner_user_id, professional_id, title, created_by_user_id)
        VALUES (${p.conversationId}, ${stranger}, ${p.pro.id}, 'Hall', ${p.pro.userId})`,
    ).rejects.toThrow(/projects_pair_ck/);
    await expect(
      temp.sql`
        INSERT INTO projects (conversation_id, homeowner_user_id, professional_id, title, created_by_user_id)
        VALUES (${p.conversationId}, ${p.homeownerId}, ${other.id}, 'Hall', ${p.pro.userId})`,
    ).rejects.toThrow(/projects_pair_ck/);
    const id = await project(p);
    await expect(
      temp.sql`UPDATE projects SET homeowner_user_id = ${stranger} WHERE id = ${id}`,
    ).rejects.toThrow(/projects_pair_ck/);
  });

  it('allows one open project per conversation; a cancelled one makes room', async () => {
    const p = await pair();
    const first = await project(p);
    await expect(project(p, 'Bedroom')).rejects.toThrow(/projects_open_uq/);
    await temp.sql`
      UPDATE projects SET status = 'cancelled', cancelled_at = now(), cancel_code = 'by_professional'
       WHERE id = ${first}`;
    await project(p, 'Bedroom');
  });

  it('checks the title, the state fields, the cancel reason and code', async () => {
    const p = await pair();
    const id = await project(p);
    await expect(temp.sql`UPDATE projects SET title = '' WHERE id = ${id}`).rejects.toThrow(
      /projects_title_ck/,
    );
    await expect(
      temp.sql`UPDATE projects SET title = ${'a'.repeat(81)} WHERE id = ${id}`,
    ).rejects.toThrow(/projects_title_ck/);
    await expect(temp.sql`UPDATE projects SET status = 'active' WHERE id = ${id}`).rejects.toThrow(
      /projects_accepted_ck/,
    );
    await expect(
      temp.sql`UPDATE projects SET status = 'cancelled' WHERE id = ${id}`,
    ).rejects.toThrow(/projects_cancelled_ck/);
    await expect(
      temp.sql`UPDATE projects SET cancel_reason = 'no' WHERE id = ${id}`,
    ).rejects.toThrow(/projects_cancel_reason_ck/);
    await expect(
      temp.sql`UPDATE projects SET cancel_code = 'by_staff' WHERE id = ${id}`,
    ).rejects.toThrow(/projects_cancel_code_ck/);
    await temp.sql`
      UPDATE projects SET status = 'active', accepted_estimate_version = 1, accepted_at = now() WHERE id = ${id}`;
  });

  it('links a design version as a pair of columns that clear together when the version goes', async () => {
    const p = await pair();
    const id = await project(p);
    const [d] = await temp.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, title, room_type)
      VALUES (${p.homeownerId}, 'My kitchen', 'kitchen') RETURNING id`;
    await temp.sql`
      INSERT INTO design_versions (project_id, version, scene, validation, errors, warnings, readiness, created_by)
      VALUES (${d!.id}, 1, '{}'::jsonb, '{}'::jsonb, 0, 0, 'concept_only', ${p.homeownerId})`;
    await expect(
      temp.sql`UPDATE projects SET design_project_id = ${d!.id} WHERE id = ${id}`,
    ).rejects.toThrow(/projects_design_ck/);
    await expect(
      temp.sql`UPDATE projects SET design_project_id = ${d!.id}, design_version = 2 WHERE id = ${id}`,
    ).rejects.toThrow(/projects_design_version_fkey/);
    await temp.sql`UPDATE projects SET design_project_id = ${d!.id}, design_version = 1 WHERE id = ${id}`;
    await temp.sql`DELETE FROM design_projects WHERE id = ${d!.id}`;
    const [row] =
      await temp.sql`SELECT design_project_id, design_version FROM projects WHERE id = ${id}`;
    expect(row).toEqual({ design_project_id: null, design_version: null });
  });
});

describe('0041 estimates and lines (D-PR1-07, D-PR1-08, D-PR1-13)', () => {
  it('allows one draft per project', async () => {
    const id = await project(await pair());
    await draft(id, 1);
    await expect(draft(id, 2)).rejects.toThrow(/project_estimates_draft_uq/);
    await send(id, 1);
    await draft(id, 2);
  });

  it('needs a change reason to send version 2 onwards, 5 to 280 characters', async () => {
    const id = await project(await pair());
    await draft(id, 1);
    await send(id, 1);
    await draft(id, 2);
    await expect(send(id, 2)).rejects.toThrow(/project_estimates_reason_needed_ck/);
    await expect(send(id, 2, 'more')).rejects.toThrow(/project_estimates_reason_ck/);
    await send(id, 2, 'Added a loft above the tall unit.');
  });

  it('checks GST, totals, sent and decided fields', async () => {
    const p = await pair();
    const id = await project(p);
    await draft(id, 1);
    const set = (frag: string) =>
      temp.sql`UPDATE project_estimates SET ${temp.sql.unsafe(frag)} WHERE project_id = ${id} AND version = 1`;
    await expect(set('gst_rate_percent = 18')).rejects.toThrow(/project_estimates_gst_rate_ck/);
    await expect(set("gst_mode = 'exclusive', gst_rate_percent = 28.5")).rejects.toThrow(
      /project_estimates_gst_rate_ck/,
    );
    await expect(set("gst_mode = 'reverse'")).rejects.toThrow(/project_estimates_gst_mode_ck/);
    await expect(set('gst_paise = 10')).rejects.toThrow(/project_estimates_totals_ck/);
    await expect(set('total_paise = -1')).rejects.toThrow(/project_estimates_totals_ck/);
    await expect(set(`payment_terms = '${'a'.repeat(2001)}'`)).rejects.toThrow(
      /project_estimates_terms_ck/,
    );
    await expect(set("status = 'sent'")).rejects.toThrow(/project_estimates_sent_ck/);
    await set("gst_mode = 'inclusive', gst_rate_percent = 12.5, gst_paise = 0");
    await send(id, 1);
    await expect(set("status = 'accepted', decided_at = now()")).rejects.toThrow(
      /project_estimates_decided_ck/,
    );
    await temp.sql`
      UPDATE project_estimates SET status = 'accepted', decided_at = now(), decided_by_user_id = ${p.homeownerId}
       WHERE project_id = ${id} AND version = 1`;
  });

  it('stores amount = round(quantity x rate) and refuses anything else', async () => {
    const id = await project(await pair());
    await draft(id, 1);
    await addLine(id, 1, 1, '1.15', 10);
    const [row] = await temp.sql<{ amount_paise: string }[]>`
      SELECT amount_paise::text FROM project_estimate_lines WHERE project_id = ${id} AND line_no = 1`;
    expect(row!.amount_paise).toBe('12');
    await expect(addLine(id, 1, 2, '1.15', 10, 11)).rejects.toThrow(
      /project_estimate_lines_amount_ck/,
    );
    await expect(addLine(id, 1, 3, '0', 10, 0)).rejects.toThrow(/project_estimate_lines_qty_ck/);
    await expect(addLine(id, 1, 4, '1000000.01', 1)).rejects.toThrow(
      /project_estimate_lines_qty_ck/,
    );
    await expect(addLine(id, 1, 301, '1', 1)).rejects.toThrow(/project_estimate_lines_no_ck/);
    await expect(
      temp.sql`
        INSERT INTO project_estimate_lines (project_id, version, line_no, label, quantity, unit, rate_paise, amount_paise)
        VALUES (${id}, 1, 5, 'Putty', 1, 'sqft', 1, 1)`,
    ).rejects.toThrow(/project_estimate_lines_unit_ck/);
    await expect(
      temp.sql`
        INSERT INTO project_estimate_lines (project_id, version, line_no, label, quantity, unit, rate_paise, amount_paise, source)
        VALUES (${id}, 1, 6, 'Putty', 1, 'sq_ft', 1, 1, '{"kind":"board"}'::jsonb)`,
    ).rejects.toThrow(/project_estimate_lines_source_ck/);
    await expect(
      temp.sql`
        INSERT INTO project_estimate_lines (project_id, version, line_no, label, quantity, unit, rate_paise, amount_paise, spec)
        VALUES (${id}, 1, 7, 'Putty', 1, 'sq_ft', 1, 1, '[1]'::jsonb)`,
    ).rejects.toThrow(/project_estimate_lines_spec_ck/);
  });

  it('agrees with the contracts line amount and totals on 300 random lines', async () => {
    const rows: { q: string; r: number }[] = [];
    for (let i = 0; i < 300; i += 1) {
      const q = (Math.floor(Math.random() * 100_000_000) + 1) / 100;
      const r = Math.floor(Math.random() * 10_000_000);
      rows.push({ q: q.toFixed(2), r });
    }
    const db = await temp.sql<{ amount: string }[]>`
      SELECT round(x.q::numeric(12,2) * x.r)::text AS amount
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS x(q text, r bigint)`;
    const mismatches = rows.filter(
      (row, i) =>
        String(estimateLineAmount({ quantity: Number(row.q), rate_paise: row.r })) !==
        db[i]!.amount,
    );
    expect(mismatches).toEqual([]);
    const sum = db.reduce((acc, x) => acc + BigInt(x.amount), 0n);
    expect(
      computeTotals(
        rows.map((r) => ({ quantity: Number(r.q), rate_paise: r.r })),
        { gst_mode: null, gst_rate_percent: null },
      ).subtotal_paise,
    ).toBe(Number(sum));
  });

  it('keeps line keys unique within a version', async () => {
    const id = await project(await pair());
    await draft(id, 1);
    const key = randomUUID();
    const ins = (no: number) => temp.sql`
      INSERT INTO project_estimate_lines (project_id, version, line_no, line_key, label, quantity, unit, rate_paise, amount_paise)
      VALUES (${id}, 1, ${no}, ${key}, 'Tile', 1, 'sq_m', 1, 1)`;
    await ins(1);
    await expect(ins(2)).rejects.toThrow(/project_estimate_lines_key_uq/);
  });

  it('freezes a sent version and its lines; status still moves', async () => {
    const p = await pair();
    const id = await project(p);
    await draft(id, 1);
    await addLine(id, 1, 1, '2', 1_000);
    // A draft line changes freely.
    await temp.sql`UPDATE project_estimate_lines SET label = 'Wall cabinet' WHERE project_id = ${id}`;
    await temp.sql`UPDATE project_estimates SET total_paise = 2000, subtotal_paise = 2000 WHERE project_id = ${id}`;
    await send(id, 1);
    await expect(
      temp.sql`UPDATE project_estimate_lines SET label = 'Tall unit' WHERE project_id = ${id}`,
    ).rejects.toThrow(/project_estimate_lines_frozen/);
    await expect(addLine(id, 1, 2, '1', 1)).rejects.toThrow(/project_estimate_lines_frozen/);
    await expect(
      temp.sql`DELETE FROM project_estimate_lines WHERE project_id = ${id}`,
    ).rejects.toThrow(/project_estimate_lines_frozen/);
    await expect(
      temp.sql`UPDATE project_estimates SET total_paise = 1 WHERE project_id = ${id}`,
    ).rejects.toThrow(/project_estimates_frozen/);
    await expect(
      temp.sql`UPDATE project_estimates SET payment_terms = 'Half now' WHERE project_id = ${id}`,
    ).rejects.toThrow(/project_estimates_frozen/);
    await expect(temp.sql`DELETE FROM project_estimates WHERE project_id = ${id}`).rejects.toThrow(
      /project_estimates_frozen/,
    );
    await temp.sql`
      UPDATE project_estimates SET status = 'accepted', decided_at = now(), decided_by_user_id = ${p.homeownerId}
       WHERE project_id = ${id}`;
    // A draft can be discarded with its lines.
    await draft(id, 2);
    await addLine(id, 2, 1, '1', 5);
    await temp.sql`DELETE FROM project_estimates WHERE project_id = ${id} AND version = 2`;
  });

  it('removes a whole project with its versions, lines and events (the deletion job path)', async () => {
    const p = await pair();
    const id = await project(p);
    await draft(id, 1);
    await addLine(id, 1, 1, '1', 100);
    await send(id, 1);
    await temp.sql`INSERT INTO project_events (project_id, kind, actor_user_id) VALUES (${id}, 'estimate_sent', ${p.pro.userId})`;
    await temp.sql`DELETE FROM projects WHERE id = ${id}`;
    const [left] = await temp.sql<{ e: number; l: number; v: number }[]>`
      SELECT (SELECT count(*)::int FROM project_estimates WHERE project_id = ${id}) AS e,
             (SELECT count(*)::int FROM project_estimate_lines WHERE project_id = ${id}) AS l,
             (SELECT count(*)::int FROM project_events WHERE project_id = ${id}) AS v`;
    expect(left).toEqual({ e: 0, l: 0, v: 0 });
  });

  it('refuses a payload that is not an object on an event', async () => {
    const id = await project(await pair());
    await expect(
      temp.sql`INSERT INTO project_events (project_id, kind, payload) VALUES (${id}, 'project_updated', '[]'::jsonb)`,
    ).rejects.toThrow(/project_events_payload_ck/);
  });
});

describe('0041 grants', () => {
  async function held(table: string): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const role of ['tatva_app', 'tatva_admin', 'tatva_worker', 'tatva_ai']) {
      const got: string[] = [];
      for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
        const [r] = await temp.sql<{ ok: boolean }[]>`
          SELECT has_table_privilege(${role}, ${table}, ${priv}) AS ok`;
        if (r!.ok) got.push(priv[0]!);
      }
      out[role] = got.join('');
    }
    return out;
  }

  it('keeps project_events append-only for the app and read-only for staff', async () => {
    expect(await held('project_events')).toEqual({
      tatva_app: 'SI',
      tatva_admin: 'S',
      tatva_worker: 'SIUD',
      tatva_ai: '',
    });
  });

  it('lets the app write projects, estimates and lines, staff only read, the worker erase', async () => {
    expect(await held('projects')).toEqual({
      tatva_app: 'SIU',
      tatva_admin: 'S',
      tatva_worker: 'SIUD',
      tatva_ai: '',
    });
    for (const t of ['project_estimates', 'project_estimate_lines']) {
      expect(await held(t), t).toEqual({
        tatva_app: 'SIUD',
        tatva_admin: 'S',
        tatva_worker: 'SIUD',
        tatva_ai: '',
      });
    }
  });
});

describe('seed 032 (D-PR1-20, D-PR1-21)', () => {
  it('turns features.project_record off and adds the three rate keys', async () => {
    const [flag] = await temp.sql<{ value: unknown }[]>`
      SELECT value FROM settings WHERE key = 'features.project_record'`;
    expect(flag!.value).toEqual({ enabled: false });
    const [rate] = await temp.sql<{ value: Record<string, unknown> }[]>`
      SELECT value FROM settings WHERE key = 'limits.rate'`;
    expect(rate!.value).toMatchObject({
      project_create_per_day: 10,
      estimate_send_per_hour: 6,
      project_nudge_per_day: 1,
    });
  });

  it('keeps a value staff already set', async () => {
    await temp.sql`
      UPDATE settings SET value = value || '{"estimate_send_per_hour":3}'::jsonb WHERE key = 'limits.rate'`;
    await temp.sql`UPDATE settings SET value = '{"enabled":true}' WHERE key = 'features.project_record'`;
    await seed(temp.sql);
    const [rate] = await temp.sql<{ value: Record<string, unknown> }[]>`
      SELECT value FROM settings WHERE key = 'limits.rate'`;
    expect(rate!.value.estimate_send_per_hour).toBe(3);
    const [flag] = await temp.sql<{ value: unknown }[]>`
      SELECT value FROM settings WHERE key = 'features.project_record'`;
    expect(flag!.value).toEqual({ enabled: true });
  });
});

describe('0115 and 0116 agreed milestones (Scenario 2 W4.04)', () => {
  async function accepted(): Promise<{ projectId: string; p: Pair }> {
    const p = await pair();
    const projectId = await project(p);
    await draft(projectId);
    await addLine(projectId, 1, 1, '1', 100_000);
    return { projectId, p };
  }

  async function proposed(projectId: string, version: number, seq: number, date = '2026-12-20') {
    return temp.sql`
      INSERT INTO project_estimate_milestones (project_id, version, seq, title, planned_date, agreed_amount_paise)
      VALUES (${projectId}, ${version}, ${seq}, 'Carcass installed', ${date}, 50000)`;
  }

  async function milestone(projectId: string): Promise<string> {
    const [m] = await temp.sql<{ id: string }[]>`
      INSERT INTO project_milestones (project_id, milestone_key, seq, title, planned_date, due_date, estimate_version)
      VALUES (${projectId}, ${randomUUID()}, 1, 'Carcass installed', '2026-12-12', '2026-12-12', 1) RETURNING id`;
    return m!.id;
  }

  async function photo(owner: string): Promise<string> {
    const [f] = await temp.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status)
      VALUES (${owner}, 'project_evidence', ${`project-evidence/${randomUUID()}.jpg`}, 'image/jpeg', 1000, 'clean')
      RETURNING id`;
    return f!.id;
  }

  it('adds the four tables to the Drizzle mirror', () => {
    expect(schema.W4_04_MILESTONE_TABLES).toEqual([
      'project_estimate_milestones',
      'project_milestones',
      'project_milestone_date_changes',
      'project_evidence',
    ]);
    expect(schema.ALL_TABLES).toEqual(expect.arrayContaining([...schema.W4_04_MILESTONE_TABLES]));
  });

  it('freezes proposed milestones once their version is sent', async () => {
    const { projectId } = await accepted();
    await proposed(projectId, 1, 1);
    await temp.sql`UPDATE project_estimate_milestones SET title = 'Carcass fixed' WHERE project_id = ${projectId}`;
    await send(projectId, 1);
    await expect(
      temp.sql`UPDATE project_estimate_milestones SET title = 'Other' WHERE project_id = ${projectId}`,
    ).rejects.toThrow(/project_estimate_milestones_frozen/);
    await expect(proposed(projectId, 1, 2)).rejects.toThrow(/project_estimate_milestones_frozen/);
    await expect(
      temp.sql`DELETE FROM project_estimate_milestones WHERE project_id = ${projectId}`,
    ).rejects.toThrow(/project_estimate_milestones_frozen/);
  });

  it('checks a milestone title, amount and state fields', async () => {
    const { projectId } = await accepted();
    await expect(
      temp.sql`INSERT INTO project_estimate_milestones (project_id, version, seq, title, planned_date, agreed_amount_paise)
               VALUES (${projectId}, 1, 1, 'Paint', '2026-12-20', -1)`,
    ).rejects.toThrow(/project_estimate_milestones_amount_ck/);
    const id = await milestone(projectId);
    await expect(
      temp.sql`UPDATE project_milestones SET status = 'submitted', started_at = now() WHERE id = ${id}`,
    ).rejects.toThrow(/project_milestones_submitted_ck/);
    await expect(
      temp.sql`UPDATE project_milestones SET status = 'confirmed', started_at = now(), submitted_at = now()
                WHERE id = ${id}`,
    ).rejects.toThrow(/project_milestones_confirmed_ck/);
    await expect(
      temp.sql`UPDATE project_milestones SET planned_date = '2027-01-03' WHERE id = ${id}`,
    ).rejects.toThrow(/project_milestones_frozen/);
    await temp.sql`UPDATE project_milestones SET status = 'confirmed', started_at = now(), submitted_at = now(),
                     confirmed_at = now() WHERE id = ${id}`;
    await expect(
      temp.sql`UPDATE project_milestones SET due_date = '2027-01-03' WHERE id = ${id}`,
    ).rejects.toThrow(/project_milestones_frozen/);
  });

  it('keeps date history append-only; only the mover link clears', async () => {
    const { projectId, p } = await accepted();
    const id = await milestone(projectId);
    await expect(
      temp.sql`INSERT INTO project_milestone_date_changes (milestone_id, from_date, to_date, reason, changed_by_user_id)
               VALUES (${id}, '2026-12-12', '2027-01-03', 'Late', ${p.pro.userId})`,
    ).rejects.toThrow(/project_milestone_date_changes_reason_ck/);
    const [c] = await temp.sql<{ id: string }[]>`
      INSERT INTO project_milestone_date_changes (milestone_id, from_date, to_date, reason, changed_by_user_id)
      VALUES (${id}, '2026-12-12', '2027-01-03', 'Material delayed by supplier', ${p.pro.userId}) RETURNING id`;
    await expect(
      temp.sql`UPDATE project_milestone_date_changes SET reason = 'Something else' WHERE id = ${c!.id}`,
    ).rejects.toThrow(/project_milestone_date_changes_frozen/);
    await expect(
      temp.sql`DELETE FROM project_milestone_date_changes WHERE id = ${c!.id}`,
    ).rejects.toThrow(/project_milestone_date_changes_frozen/);
    await temp.sql`UPDATE project_milestone_date_changes SET changed_by_user_id = NULL WHERE id = ${c!.id}`;
  });

  it('puts evidence on exactly one target, and removes it with its file', async () => {
    const { projectId, p } = await accepted();
    const id = await milestone(projectId);
    const file = await photo(p.homeownerId);
    await expect(
      temp.sql`INSERT INTO project_evidence (project_id, milestone_id, line_key, file_id, uploaded_by_user_id)
               VALUES (${projectId}, ${id}, ${randomUUID()}, ${file}, ${p.homeownerId})`,
    ).rejects.toThrow(/project_evidence_target_ck/);
    await expect(
      temp.sql`INSERT INTO project_evidence (project_id, file_id, uploaded_by_user_id)
               VALUES (${projectId}, ${file}, ${p.homeownerId})`,
    ).rejects.toThrow(/project_evidence_target_ck/);
    await temp.sql`INSERT INTO project_evidence (project_id, milestone_id, file_id, uploaded_by_user_id)
                   VALUES (${projectId}, ${id}, ${file}, ${p.homeownerId})`;
    await temp.sql`DELETE FROM files WHERE id = ${file}`;
    expect(await temp.sql`SELECT 1 FROM project_evidence WHERE milestone_id = ${id}`).toHaveLength(
      0,
    );
    expect(await temp.sql`SELECT 1 FROM project_milestones WHERE id = ${id}`).toHaveLength(1);
  });

  it('takes milestone as an approvals subject kind', async () => {
    const [c] = await temp.sql<{ def: string }[]>`
      SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'approvals_kind_ck'`;
    expect(c!.def).toMatch(/'milestone'/);
    expect(c!.def).toMatch(/'sample'/);
  });

  it('keeps date history append-only for the app and the milestones read-only for staff', async () => {
    const held = async (table: string, role: string) => {
      const got: string[] = [];
      for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
        const [r] = await temp.sql<{ ok: boolean }[]>`
          SELECT has_table_privilege(${role}, ${table}, ${priv}) AS ok`;
        if (r!.ok) got.push(priv[0]!);
      }
      return got.join('');
    };
    expect(await held('project_milestone_date_changes', 'tatva_app')).toBe('SI');
    expect(await held('project_evidence', 'tatva_app')).toBe('SI');
    expect(await held('project_milestones', 'tatva_app')).toBe('SIU');
    expect(await held('project_estimate_milestones', 'tatva_app')).toBe('SIUD');
    for (const t of schema.W4_04_MILESTONE_TABLES) {
      expect(await held(t, 'tatva_admin'), t).toBe('S');
      expect(await held(t, 'tatva_ai'), t).toBe('');
    }
  });
});

describe('0117 to 0119 snag list (Scenario 2 W4.01)', () => {
  async function job(): Promise<{ projectId: string; p: Pair }> {
    const p = await pair();
    const projectId = await project(p);
    return { projectId, p };
  }

  async function issue(projectId: string, p: Pair): Promise<string> {
    const [i] = await temp.sql<{ id: string }[]>`
      INSERT INTO project_issues (project_id, kind, title, severity, owner_user_id, raised_by_user_id, due_date)
      VALUES (${projectId}, 'snag', 'Shutter hinge loose', 'major', ${p.pro.userId}, ${p.homeownerId},
              '2026-12-20') RETURNING id`;
    return i!.id;
  }

  async function photo(owner: string): Promise<string> {
    const [f] = await temp.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status)
      VALUES (${owner}, 'project_evidence', ${`project-evidence/${randomUUID()}.jpg`}, 'image/jpeg', 1000, 'clean')
      RETURNING id`;
    return f!.id;
  }

  it('adds project_issues to the Drizzle mirror and the new enum values', async () => {
    expect(schema.W4_01_ISSUE_TABLES).toEqual(['project_issues']);
    expect(schema.ALL_TABLES).toEqual(expect.arrayContaining(['project_issues']));
    const kinds = await temp.sql<{ v: string }[]>`
      SELECT unnest(enum_range(NULL::project_event_kind))::text AS v`;
    expect(kinds.map((k) => k.v)).toEqual(
      expect.arrayContaining(['issue_raised', 'issue_fixed', 'milestone_issue_raised']),
    );
    const targets = await temp.sql<{ v: string }[]>`
      SELECT unnest(enum_range(NULL::report_target))::text AS v`;
    expect(targets.map((t) => t.v)).toContain('project');
  });

  it('checks kind, severity, title, status fields and the room pin', async () => {
    const { projectId, p } = await job();
    await expect(
      temp.sql`INSERT INTO project_issues (project_id, kind, title, severity, owner_user_id, raised_by_user_id, due_date)
               VALUES (${projectId}, 'snag', 'X', 'huge', ${p.pro.userId}, ${p.homeownerId}, '2026-12-20')`,
    ).rejects.toThrow(/project_issues_severity_ck/);
    await expect(
      temp.sql`INSERT INTO project_issues (project_id, kind, title, severity, owner_user_id, raised_by_user_id, due_date,
                                           plan_room_id)
               VALUES (${projectId}, 'snag', 'X', 'minor', ${p.pro.userId}, ${p.homeownerId}, '2026-12-20', 'r1')`,
    ).rejects.toThrow(/project_issues_room_ck/);
    const id = await issue(projectId, p);
    await expect(
      temp.sql`UPDATE project_issues SET status = 'in_progress' WHERE id = ${id}`,
    ).rejects.toThrow(/project_issues_started_ck/);
    await expect(
      temp.sql`UPDATE project_issues SET status = 'fixed', started_at = now() WHERE id = ${id}`,
    ).rejects.toThrow(/project_issues_fixed_ck/);
    await temp.sql`UPDATE project_issues SET status = 'fixed', started_at = now(), fixed_at = now(),
                     fixed_by_user_id = ${p.pro.userId} WHERE id = ${id}`;
    await expect(
      temp.sql`UPDATE project_issues SET status = 'accepted' WHERE id = ${id}`,
    ).rejects.toThrow(/project_issues_accepted_ck/);
    await expect(
      temp.sql`UPDATE project_issues SET raised_by_user_id = ${p.pro.userId} WHERE id = ${id}`,
    ).rejects.toThrow(/project_issues: job, raiser and kind are fixed/);
    await temp.sql`UPDATE project_issues SET status = 'accepted', accepted_at = now(),
                     accepted_by_user_id = ${p.homeownerId} WHERE id = ${id}`;
    await expect(
      temp.sql`UPDATE project_issues SET title = 'Other' WHERE id = ${id}`,
    ).rejects.toThrow(/an accepted issue does not change/);
  });

  it('puts evidence on exactly one of milestone, issue or line, with a role only on an issue', async () => {
    const { projectId, p } = await job();
    const id = await issue(projectId, p);
    const file = await photo(p.homeownerId);
    await expect(
      temp.sql`INSERT INTO project_evidence (project_id, issue_id, line_key, file_id, uploaded_by_user_id, role)
               VALUES (${projectId}, ${id}, ${randomUUID()}, ${file}, ${p.homeownerId}, 'report')`,
    ).rejects.toThrow(/project_evidence_target_ck/);
    await expect(
      temp.sql`INSERT INTO project_evidence (project_id, issue_id, file_id, uploaded_by_user_id)
               VALUES (${projectId}, ${id}, ${file}, ${p.homeownerId})`,
    ).rejects.toThrow(/project_evidence_role_ck/);
    await expect(
      temp.sql`INSERT INTO project_evidence (project_id, line_key, file_id, uploaded_by_user_id, role)
               VALUES (${projectId}, ${randomUUID()}, ${file}, ${p.homeownerId}, 'fix')`,
    ).rejects.toThrow(/project_evidence_role_ck/);
    await temp.sql`INSERT INTO project_evidence (project_id, issue_id, file_id, uploaded_by_user_id, role)
                   VALUES (${projectId}, ${id}, ${file}, ${p.homeownerId}, 'report')`;
    await temp.sql`DELETE FROM projects WHERE id = ${projectId}`;
    expect(await temp.sql`SELECT 1 FROM project_issues WHERE id = ${id}`).toHaveLength(0);
    expect(await temp.sql`SELECT 1 FROM project_evidence WHERE file_id = ${file}`).toHaveLength(0);
  });

  it('gives the app no DELETE on project_issues, staff read only', async () => {
    const held = async (role: string) => {
      const got: string[] = [];
      for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
        const [r] = await temp.sql<{ ok: boolean }[]>`
          SELECT has_table_privilege(${role}, 'project_issues', ${priv}) AS ok`;
        if (r!.ok) got.push(priv[0]!);
      }
      return got.join('');
    };
    expect(await held('tatva_app')).toBe('SIU');
    expect(await held('tatva_admin')).toBe('S');
    expect(await held('tatva_worker')).toBe('SIUD');
    expect(await held('tatva_ai')).toBe('');
  });
});

describe('0120 and 0121 structured handover (Scenario 2 W4.02)', () => {
  /** An active job with an accepted version 1 holding one line; returns the line key. */
  async function accepted(): Promise<{ projectId: string; p: Pair; lineKey: string }> {
    const p = await pair();
    const projectId = await project(p);
    await draft(projectId);
    await addLine(projectId, 1, 1, '2', 50_000);
    await send(projectId, 1);
    await temp.sql`UPDATE project_estimates SET status = 'accepted', decided_at = now(),
                     decided_by_user_id = ${p.homeownerId} WHERE project_id = ${projectId} AND version = 1`;
    await temp.sql`UPDATE projects SET status = 'active', accepted_estimate_version = 1, accepted_at = now()
                    WHERE id = ${projectId}`;
    const [l] = await temp.sql<{ line_key: string }[]>`
      SELECT line_key FROM project_estimate_lines WHERE project_id = ${projectId} AND version = 1`;
    return { projectId, p, lineKey: l!.line_key };
  }

  it('adds the two tables to the Drizzle mirror, the enum values and the project columns', async () => {
    expect(schema.W4_02_HANDOVER_TABLES).toEqual(['project_handover_lines', 'project_exports']);
    expect(schema.ALL_TABLES).toEqual(
      expect.arrayContaining(['project_handover_lines', 'project_exports']),
    );
    const kinds = await temp.sql<{ v: string }[]>`
      SELECT unnest(enum_range(NULL::project_event_kind))::text AS v`;
    expect(kinds.map((k) => k.v)).toEqual(
      expect.arrayContaining([
        'handover_requested',
        'handover_line_checked',
        'handover_withdrawn',
        'handover_returned',
      ]),
    );
    const purposes = await temp.sql<{ v: string }[]>`
      SELECT unnest(enum_range(NULL::file_purpose))::text AS v`;
    expect(purposes.map((r) => r.v)).toContain('project_export');
    const cols = await temp.sql<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
       WHERE table_name = 'projects' AND column_name LIKE 'handover%' ORDER BY column_name`;
    expect(cols.map((c) => c.column_name)).toEqual(['handover_note', 'handover_requested_at']);
  });

  it('counts a job in handover as open: a second job in the conversation is refused', async () => {
    const { projectId, p } = await accepted();
    await expect(
      temp.sql`UPDATE projects SET status = 'handover' WHERE id = ${projectId}`,
    ).rejects.toThrow(/projects_handover_ck/);
    await temp.sql`UPDATE projects SET status = 'handover', handover_requested_at = now()
                    WHERE id = ${projectId}`;
    await expect(project(p, 'Bedroom')).rejects.toThrow(/projects_open_uq/);
    await expect(
      temp.sql`UPDATE projects SET handover_note = '' WHERE id = ${projectId}`,
    ).rejects.toThrow(/projects_handover_note_ck/);
    await temp.sql`UPDATE projects SET status = 'closed', closed_at = now() WHERE id = ${projectId}`;
    await project(p, 'Bedroom');
  });

  it('checks the line result, the note and checked_at, and the line must exist in that version', async () => {
    const { projectId, lineKey } = await accepted();
    await expect(
      temp.sql`INSERT INTO project_handover_lines (project_id, line_key, estimate_version)
               VALUES (${projectId}, ${randomUUID()}, 1)`,
    ).rejects.toThrow(/project_handover_lines_line_fkey/);
    await expect(
      temp.sql`INSERT INTO project_handover_lines (project_id, line_key, estimate_version)
               VALUES (${projectId}, ${lineKey}, 2)`,
    ).rejects.toThrow(/project_handover_lines_line_fkey/);
    await temp.sql`INSERT INTO project_handover_lines (project_id, line_key, estimate_version)
                   VALUES (${projectId}, ${lineKey}, 1)`;
    await expect(
      temp.sql`UPDATE project_handover_lines SET result = 'done', checked_at = now()
                WHERE project_id = ${projectId}`,
    ).rejects.toThrow(/project_handover_lines_result_ck/);
    await expect(
      temp.sql`UPDATE project_handover_lines SET result = 'as_agreed' WHERE project_id = ${projectId}`,
    ).rejects.toThrow(/project_handover_lines_checked_ck/);
    await expect(
      temp.sql`UPDATE project_handover_lines SET note = 'Fitted' WHERE project_id = ${projectId}`,
    ).rejects.toThrow(/project_handover_lines_note_ck/);
    await expect(
      temp.sql`UPDATE project_handover_lines SET result = 'not_done', checked_at = now(),
                 note = ${'a'.repeat(281)} WHERE project_id = ${projectId}`,
    ).rejects.toThrow(/project_handover_lines_note_ck/);
    await temp.sql`UPDATE project_handover_lines SET result = 'not_done', checked_at = now(),
                     note = 'Handle missing' WHERE project_id = ${projectId}`;
  });

  it('refuses every write to the lines of a closed job, and still lets the job itself be deleted', async () => {
    const { projectId, lineKey } = await accepted();
    await temp.sql`INSERT INTO project_handover_lines (project_id, line_key, estimate_version, result, checked_at)
                   VALUES (${projectId}, ${lineKey}, 1, 'as_agreed', now())`;
    await temp.sql`UPDATE projects SET status = 'closed', closed_at = now() WHERE id = ${projectId}`;
    await expect(
      temp.sql`UPDATE project_handover_lines SET result = 'changed' WHERE project_id = ${projectId}`,
    ).rejects.toThrow(/the job is closed/);
    await expect(
      temp.sql`DELETE FROM project_handover_lines WHERE project_id = ${projectId}`,
    ).rejects.toThrow(/the job is closed/);
    const other = await accepted();
    await temp.sql`UPDATE projects SET status = 'closed', closed_at = now() WHERE id = ${other.projectId}`;
    await expect(
      temp.sql`INSERT INTO project_handover_lines (project_id, line_key, estimate_version)
               VALUES (${other.projectId}, ${other.lineKey}, 1)`,
    ).rejects.toThrow(/the job is closed/);
    await temp.sql`DELETE FROM projects WHERE id = ${projectId}`;
    expect(
      await temp.sql`SELECT 1 FROM project_handover_lines WHERE project_id = ${projectId}`,
    ).toHaveLength(0);
  });

  it('keeps one active export per job, a hash when ready and an error code when failed', async () => {
    const { projectId, p } = await accepted();
    const [e] = await temp.sql<{ id: string }[]>`
      INSERT INTO project_exports (project_id, requested_by_user_id) VALUES (${projectId}, ${p.homeownerId})
      RETURNING id`;
    await expect(
      temp.sql`INSERT INTO project_exports (project_id, requested_by_user_id)
               VALUES (${projectId}, ${p.pro.userId})`,
    ).rejects.toThrow(/project_exports_active_uq/);
    await expect(
      temp.sql`UPDATE project_exports SET status = 'ready', stage = 'ready' WHERE id = ${e!.id}`,
    ).rejects.toThrow(/project_exports_ready_ck/);
    await expect(
      temp.sql`UPDATE project_exports SET status = 'ready', stage = 'ready', content_hash = 'abc'
                WHERE id = ${e!.id}`,
    ).rejects.toThrow(/project_exports_hash_ck/);
    await expect(
      temp.sql`UPDATE project_exports SET status = 'failed', stage = 'failed' WHERE id = ${e!.id}`,
    ).rejects.toThrow(/project_exports_error_ck/);
    await expect(
      temp.sql`UPDATE project_exports SET stage = 'printing' WHERE id = ${e!.id}`,
    ).rejects.toThrow(/project_exports_stage_ck/);
    await temp.sql`UPDATE project_exports SET status = 'ready', stage = 'ready', content_hash = ${'a'.repeat(64)}
                    WHERE id = ${e!.id}`;
    await temp.sql`INSERT INTO project_exports (project_id, requested_by_user_id)
                   VALUES (${projectId}, ${p.pro.userId})`;
  });

  it('gives the app what handover needs, staff read only', async () => {
    const held = async (role: string, table: string) => {
      const got: string[] = [];
      for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
        const [r] = await temp.sql<{ ok: boolean }[]>`
          SELECT has_table_privilege(${role}, ${table}, ${priv}) AS ok`;
        if (r!.ok) got.push(priv[0]!);
      }
      return got.join('');
    };
    expect(await held('tatva_app', 'project_handover_lines')).toBe('SIUD');
    expect(await held('tatva_app', 'project_exports')).toBe('SIU');
    expect(await held('tatva_admin', 'project_handover_lines')).toBe('S');
    expect(await held('tatva_admin', 'project_exports')).toBe('S');
    expect(await held('tatva_worker', 'project_handover_lines')).toBe('SIUD');
    expect(await held('tatva_worker', 'project_exports')).toBe('SIUD');
    expect(await held('tatva_ai', 'project_exports')).toBe('');
  });
});

describe('0122 and 0123 controlled job closure (Scenario 2 W4.03)', () => {
  /** A job with an accepted version 1, a milestone with one date move, a photo and a snag, then closed. */
  async function closed(snagOnMilestone = false): Promise<{
    projectId: string;
    p: Pair;
    milestoneId: string;
    changeId: string;
    evidenceId: string;
    issueId: string;
  }> {
    const p = await pair();
    const projectId = await project(p);
    await draft(projectId);
    await addLine(projectId, 1, 1, '2', 50_000);
    await send(projectId, 1);
    await temp.sql`UPDATE project_estimates SET status = 'accepted', decided_at = now(),
                     decided_by_user_id = ${p.homeownerId} WHERE project_id = ${projectId} AND version = 1`;
    await temp.sql`UPDATE projects SET status = 'active', accepted_estimate_version = 1, accepted_at = now()
                    WHERE id = ${projectId}`;
    const [m] = await temp.sql<{ id: string }[]>`
      INSERT INTO project_milestones (project_id, milestone_key, seq, title, planned_date, due_date, estimate_version)
      VALUES (${projectId}, ${randomUUID()}, 1, 'Carcass installed', '2026-12-12', '2026-12-12', 1) RETURNING id`;
    const [c] = await temp.sql<{ id: string }[]>`
      INSERT INTO project_milestone_date_changes (milestone_id, from_date, to_date, reason, changed_by_user_id)
      VALUES (${m!.id}, '2026-12-12', '2027-01-03', 'Material delayed by supplier', ${p.pro.userId})
      RETURNING id`;
    const [f] = await temp.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status)
      VALUES (${p.pro.userId}, 'project_evidence', ${`project-evidence/${randomUUID()}.jpg`}, 'image/jpeg', 1000,
              'clean') RETURNING id`;
    const [e] = await temp.sql<{ id: string }[]>`
      INSERT INTO project_evidence (project_id, milestone_id, file_id, uploaded_by_user_id)
      VALUES (${projectId}, ${m!.id}, ${f!.id}, ${p.pro.userId}) RETURNING id`;
    const [i] = await temp.sql<{ id: string }[]>`
      INSERT INTO project_issues (project_id, milestone_id, kind, title, severity, owner_user_id, raised_by_user_id,
                                  due_date)
      VALUES (${projectId}, ${snagOnMilestone ? m!.id : null}, 'snag', 'Shutter hinge loose', 'major',
              ${p.pro.userId}, ${p.homeownerId}, '2026-12-20') RETURNING id`;
    await temp.sql`UPDATE projects SET status = 'closed', closed_at = now() WHERE id = ${projectId}`;
    return {
      projectId,
      p,
      milestoneId: m!.id,
      changeId: c!.id,
      evidenceId: e!.id,
      issueId: i!.id,
    };
  }

  it('adds project_closed to the event kinds and handover to the approval subjects', async () => {
    const kinds = await temp.sql<{ v: string }[]>`
      SELECT unnest(enum_range(NULL::project_event_kind))::text AS v`;
    expect(kinds.map((k) => k.v).at(-1)).toBe('project_closed');
    expect(schema.projectEventKind.enumValues.at(-1)).toBe('project_closed');
    const [ck] = await temp.sql<{ def: string }[]>`
      SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'approvals_kind_ck'`;
    expect(ck!.def).toContain("'handover'");
  });

  it('keeps projects_open_uq over proposed, active and handover: a closed job frees the conversation', async () => {
    const { p } = await closed();
    const [def] = await temp.sql<{ def: string }[]>`
      SELECT pg_get_indexdef('projects_open_uq'::regclass) AS def`;
    expect(def!.def).toMatch(/proposed.*active.*handover/);
    await project(p, 'Bedroom');
  });

  it('a closed job stays closed: no reopen, closed_at fixed', async () => {
    const { projectId } = await closed();
    await expect(
      temp.sql`UPDATE projects SET status = 'active', closed_at = NULL WHERE id = ${projectId}`,
    ).rejects.toThrow(/a closed job stays closed/);
    await expect(
      temp.sql`UPDATE projects SET closed_at = now() - interval '1 day' WHERE id = ${projectId}`,
    ).rejects.toThrow(/a closed job stays closed/);
    await temp.sql`UPDATE projects SET updated_at = now() WHERE id = ${projectId}`;
  });

  it('refuses inserts and updates to the milestones, date history, evidence and snags of a closed job', async () => {
    const j = await closed();
    await expect(
      temp.sql`UPDATE project_milestones SET status = 'in_progress', started_at = now() WHERE id = ${j.milestoneId}`,
    ).rejects.toThrow(/project_milestones: the job is closed/);
    await expect(
      temp.sql`INSERT INTO project_milestones (project_id, milestone_key, seq, title, planned_date, due_date,
                                               estimate_version)
               VALUES (${j.projectId}, ${randomUUID()}, 2, 'Paint', '2026-12-20', '2026-12-20', 1)`,
    ).rejects.toThrow(/project_milestones: the job is closed/);
    await expect(
      temp.sql`INSERT INTO project_milestone_date_changes (milestone_id, from_date, to_date, reason, changed_by_user_id)
               VALUES (${j.milestoneId}, '2027-01-03', '2027-01-10', 'Another delay on site', ${j.p.pro.userId})`,
    ).rejects.toThrow(/project_milestone_date_changes: the job is closed/);
    await expect(
      temp.sql`UPDATE project_evidence SET caption = 'Left wall' WHERE id = ${j.evidenceId}`,
    ).rejects.toThrow(/project_evidence: the job is closed/);
    const [f] = await temp.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status)
      VALUES (${j.p.homeownerId}, 'project_evidence', ${`project-evidence/${randomUUID()}.jpg`}, 'image/jpeg',
              1000, 'clean') RETURNING id`;
    await expect(
      temp.sql`INSERT INTO project_evidence (project_id, milestone_id, file_id, uploaded_by_user_id)
               VALUES (${j.projectId}, ${j.milestoneId}, ${f!.id}, ${j.p.homeownerId})`,
    ).rejects.toThrow(/project_evidence: the job is closed/);
    await expect(
      temp.sql`UPDATE project_issues SET status = 'in_progress', started_at = now() WHERE id = ${j.issueId}`,
    ).rejects.toThrow(/project_issues: the job is closed/);
    await expect(
      temp.sql`INSERT INTO project_issues (project_id, kind, title, severity, owner_user_id, raised_by_user_id, due_date)
               VALUES (${j.projectId}, 'snag', 'Paint chipped', 'minor', ${j.p.pro.userId}, ${j.p.homeownerId},
                       '2026-12-20')`,
    ).rejects.toThrow(/project_issues: the job is closed/);
    // A person link cannot be moved to someone else either.
    await expect(
      temp.sql`UPDATE project_evidence SET uploaded_by_user_id = ${j.p.homeownerId} WHERE id = ${j.evidenceId}`,
    ).rejects.toThrow(/project_evidence: the job is closed/);
  });

  it('still lets erasure clear person links and remove the erased person photos on a closed job', async () => {
    const j = await closed();
    await temp.sql`UPDATE project_milestone_date_changes SET changed_by_user_id = NULL WHERE id = ${j.changeId}`;
    await temp.sql`UPDATE project_evidence SET uploaded_by_user_id = NULL WHERE id = ${j.evidenceId}`;
    await temp.sql`DELETE FROM project_evidence WHERE id = ${j.evidenceId}`;
    expect(
      await temp.sql`SELECT 1 FROM project_evidence WHERE project_id = ${j.projectId}`,
    ).toHaveLength(0);
    // A job that is not closed is untouched by the freeze.
    const other = await pair();
    const open = await project(other);
    await temp.sql`INSERT INTO project_issues (project_id, kind, title, severity, owner_user_id, raised_by_user_id,
                                               due_date)
                   VALUES (${open}, 'snag', 'Paint chipped', 'minor', ${other.pro.userId}, ${other.homeownerId},
                           '2026-12-20')`;
    await temp.sql`DELETE FROM projects WHERE id = ${j.projectId}`;
  });

  it('lets a closed job be deleted whole even when a snag points at a milestone (ON DELETE SET NULL)', async () => {
    const j = await closed(true);
    // The worker's conversation erasure deletes projects; the cascade must not trip the freeze.
    await temp.sql`DELETE FROM projects WHERE id = ${j.projectId}`;
    expect(await temp.sql`SELECT 1 FROM project_issues WHERE id = ${j.issueId}`).toHaveLength(0);
  });
});
