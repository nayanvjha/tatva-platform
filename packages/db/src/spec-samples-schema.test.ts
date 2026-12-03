import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from './testing/temp-database';

/**
 * Scenario 2 W3.02 (0111): a sample's record fields are written once, from null; a sample is never
 * deleted while its plan exists, and goes with its plan; the person and photo links only clear
 * (erasure, J-15 purge); approvals take `sample` and `material`.
 */
let temp: Awaited<ReturnType<typeof createTempDatabase>>;
let user: string;
let pro: string;
let plan: string;
let line: string;
let photo: string;
const HASH = 'a'.repeat(64);

async function file(owner: string) {
  const [f] = await temp.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status)
    VALUES (${owner}, 'spec_sample', ${`spec-samples/${crypto.randomUUID()}.jpg`}, 'image/jpeg', 1000, 'clean')
    RETURNING id`;
  return f!.id;
}

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800003201', 'Asha Rao', 'active', 'homeowner') RETURNING id`;
  user = u!.id;
  const [p2] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800003202', 'Ravi Menon', 'active', 'professional') RETURNING id`;
  pro = p2!.id;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, title, current_version) VALUES (${user}, 'Sample home', 0)
    RETURNING id`;
  plan = p!.id;
  const [f] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_finishes (slug, label, family, tone, swatch_hex, surfaces)
    VALUES ('w302-matt', 'Matt white', 'paint', 'light', '#F4F1EA', '{wall}') RETURNING id`;
  const [l] = await temp.sql<{ id: string }[]>`
    INSERT INTO spec_items (plan_id, subject_kind, subject_id, finish_id, state, created_by)
    VALUES (${plan}, 'wall_face', 'w1:a', ${f!.id}, 'proposed', ${user}) RETURNING id`;
  line = l!.id;
  photo = await file(pro);
}, 120_000);
afterAll(async () => {
  await temp?.drop();
});

const request = () =>
  temp.sql<{ id: string }[]>`
    INSERT INTO spec_samples (line_id, plan_id, requested_by) VALUES (${line}, ${plan}, ${pro})
    RETURNING id`;

describe('0111 spec_samples', () => {
  let sample: string;
  it('records once, from null, and never changes after', async () => {
    sample = (await request())[0]!.id;
    // A second open request of the same line is refused.
    await expect(request()).rejects.toThrow(/spec_samples_open_uq/);
    await expect(
      temp.sql`UPDATE spec_samples SET recorded_at = now(), content_hash = ${HASH} WHERE id = ${sample}`,
    ).rejects.toThrow(/photo and recorder/);
    await temp.sql`
      UPDATE spec_samples SET file_id = ${photo}, recorded_by = ${pro}, recorded_at = now(),
                              note = 'North light', batch_ref = 'B-17', content_hash = ${HASH}
       WHERE id = ${sample}`;
    await expect(
      temp.sql`UPDATE spec_samples SET note = 'Changed' WHERE id = ${sample}`,
    ).rejects.toThrow(/never changes/);
    await expect(
      temp.sql`UPDATE spec_samples SET file_id = ${await file(pro)} WHERE id = ${sample}`,
    ).rejects.toThrow(/never changes/);
    await expect(
      temp.sql`UPDATE spec_samples SET requested_by = ${user} WHERE id = ${sample}`,
    ).rejects.toThrow(/only ever clears/);
    // A rejection's reason is set once.
    await temp.sql`UPDATE spec_samples SET reject_reason = 'Too yellow in daylight' WHERE id = ${sample}`;
    await expect(
      temp.sql`UPDATE spec_samples SET reject_reason = 'Other' WHERE id = ${sample}`,
    ).rejects.toThrow(/never changes/);
  });

  it('refuses DELETE while the plan exists, and line removal with it', async () => {
    await expect(temp.sql`DELETE FROM spec_samples WHERE id = ${sample}`).rejects.toThrow(
      /deleted only with its plan/,
    );
    await expect(temp.sql`DELETE FROM spec_items WHERE id = ${line}`).rejects.toThrow(
      /deleted only with its plan/,
    );
    expect(await temp.sql`SELECT 1 FROM spec_samples WHERE id = ${sample}`).toHaveLength(1);
  });

  it('lets the person and photo links clear (erasure and purge)', async () => {
    await temp.sql`DELETE FROM files WHERE id = ${photo}`;
    await temp.sql`UPDATE spec_samples SET requested_by = NULL, recorded_by = NULL WHERE id = ${sample}`;
    const [row] = await temp.sql<{ file_id: string | null; content_hash: string }[]>`
      SELECT file_id, content_hash FROM spec_samples WHERE id = ${sample}`;
    expect(row).toEqual({ file_id: null, content_hash: HASH });
  });

  it('approvals take a sample decision with the material scope', async () => {
    await temp.sql`
      INSERT INTO approvals (subject_kind, subject_id, subject_version, scope, decision, approver_user_id,
                             approver_role, approver_name_snapshot, wording_version, content_hash)
      VALUES ('sample', ${sample}, 1, 'material', 'approved', ${user}, 'homeowner', 'Asha Rao',
              'sample-approve-v1', ${HASH})`;
    await expect(
      temp.sql`DELETE FROM approvals WHERE subject_id = ${sample}`,
    ).rejects.toThrow(/never deleted/);
  });

  it('samples go with their plan', async () => {
    await temp.sql`DELETE FROM home_plans WHERE id = ${plan}`;
    expect(await temp.sql`SELECT 1 FROM spec_samples WHERE plan_id = ${plan}`).toHaveLength(0);
  });
});
