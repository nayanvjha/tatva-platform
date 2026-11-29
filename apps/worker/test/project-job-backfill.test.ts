import { createTempDatabase } from '@tatva/db/testing';
import { runSpineIntegrityReport } from '@tatva/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runProjectJobBackfill } from '../src/content/project-job-backfill';
import { runDeletion } from '../src/jobs/deletion';

/**
 * Scenario 2 W0.03: the job backfill links a job to its homeowner's project only when exactly one
 * live project holds something shared in the job's conversation (a plan shared there, or a board
 * shared there that is a project asset); a job touching two projects is listed as ambiguous and not
 * linked (AC-05); dry-run writes nothing; a live run links, audits each link and a re-run changes
 * nothing; afterwards the integrity report has zero unexplained jobs (AC-06). Erasing a homeowner
 * with a linked job keeps the job for the professional with no home project, reported as erased
 * (AC-11).
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let n = 0;

beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.drop();
});

async function user(name: string, status = 'active'): Promise<string> {
  n += 1;
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES (${`+9198100${String(n).padStart(5, '0')}`}, ${name}, ${status}, 'homeowner') RETURNING id`;
  return u!.id;
}

let proId: string;
let proUser: string;

async function job(homeowner: string, title: string) {
  const [c] = await temp.sql<{ id: string }[]>`
    INSERT INTO conversations (homeowner_user_id, professional_id, status, first_reply_at)
    VALUES (${homeowner}, ${proId}, 'active', now()) RETURNING id`;
  const [j] = await temp.sql<{ id: string }[]>`
    INSERT INTO projects (conversation_id, homeowner_user_id, professional_id, title, created_by_user_id)
    VALUES (${c!.id}, ${homeowner}, ${proId}, ${title}, ${proUser}) RETURNING id`;
  return { conv: c!.id, job: j!.id };
}
async function project(owner: string, name: string) {
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_projects (owner_user_id, name) VALUES (${owner}, ${name}) RETURNING id`;
  return p!.id;
}
async function sharePlan(owner: string, projectId: string, conv: string) {
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, project_id, title, current_version)
    VALUES (${owner}, ${projectId}, 'Ground floor', 1) RETURNING id`;
  await temp.sql`
    INSERT INTO plan_shares (plan_id, kind, conversation_id, created_by)
    VALUES (${p!.id}, 'conversation', ${conv}, ${owner})`;
}
async function shareBoard(owner: string, projectId: string, conv: string) {
  const [b] = await temp.sql<{ id: string }[]>`
    INSERT INTO boards (owner_user_id, name) VALUES (${owner}, 'Ideas') RETURNING id`;
  await temp.sql`
    INSERT INTO board_shares (board_id, kind, conversation_id, created_by)
    VALUES (${b!.id}, 'conversation', ${conv}, ${owner})`;
  await temp.sql`
    INSERT INTO project_assets (project_id, kind, board_id, source_kind, added_by)
    VALUES (${projectId}, 'board', ${b!.id}, 'board', ${owner})`;
}
const linkOf = async (jobId: string) =>
  (
    await temp.sql<{ home_project_id: string | null }[]>`
      SELECT home_project_id FROM projects WHERE id = ${jobId}`
  )[0]!.home_project_id;
const linkAudits = async () =>
  (
    await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log WHERE action = 'project.home_project_link'`
  )[0]!.n;

describe('project job backfill', () => {
  let clear: { job: string; projectId: string };
  let twoProjects: { job: string; a: string; b: string };
  let nothing: { job: string };

  beforeAll(async () => {
    proUser = await user('Ankit Sharma');
    const [category] = await temp.sql<
      { id: string }[]
    >`SELECT id FROM categories WHERE slug = 'painters'`;
    const [p] = await temp.sql<{ id: string }[]>`
      INSERT INTO professionals (user_id, slug, display_name, primary_category_id)
      VALUES (${proUser}, 'ankit-w003', 'Ankit Sharma', ${category!.id}) RETURNING id`;
    proId = p!.id;

    // One project holds the plan shared in the conversation: unambiguous.
    const asha = await user('Asha Rao');
    const ashaFlat = await project(asha, 'Flat');
    await project(asha, 'Office');
    const j1 = await job(asha, 'Kitchen');
    await sharePlan(asha, ashaFlat, j1.conv);
    clear = { job: j1.job, projectId: ashaFlat };

    // The conversation touches two of the homeowner's projects: ambiguous (AC-05).
    const ravi = await user('Ravi Kumar');
    const a = await project(ravi, 'Flat');
    const b = await project(ravi, 'Villa');
    const j2 = await job(ravi, 'Wardrobes');
    await sharePlan(ravi, a, j2.conv);
    await shareBoard(ravi, b, j2.conv);
    twoProjects = { job: j2.job, a, b };

    // Nothing shared: listed for staff, not linked.
    const meera = await user('Meera Shah');
    await project(meera, 'Flat');
    nothing = { job: (await job(meera, 'Painting')).job };
  });

  it('dry-run lists the ambiguous job, links nothing and writes nothing (AC-05)', async () => {
    const audits = await linkAudits();
    const r = await runProjectJobBackfill(temp.sql, { mode: 'dry_run' });
    expect(r.mode).toBe('dry_run');
    expect(r.linked).toContainEqual({ job_id: clear.job, home_project_id: clear.projectId });
    expect(r.ambiguous).toContainEqual({
      job_id: twoProjects.job,
      candidates: [twoProjects.a, twoProjects.b].sort(),
    });
    expect(r.unlinked).toContain(nothing.job);
    for (const j of [clear.job, twoProjects.job, nothing.job]) expect(await linkOf(j)).toBeNull();
    expect(await linkAudits()).toBe(audits);
  });

  it('the stored mode is dry_run (seed 096); off does nothing', async () => {
    expect((await runProjectJobBackfill(temp.sql)).mode).toBe('dry_run');
    const off = await runProjectJobBackfill(temp.sql, { mode: 'off' });
    expect(off).toEqual({ mode: 'off', linked: [], ambiguous: [], unlinked: [], erased: 0 });
  });

  it('live links only the unambiguous job with one audit row; a re-run changes nothing (AC-06)', async () => {
    const before = await runSpineIntegrityReport(temp.sql);
    expect(before.jobs.unexplained).toBe(1);
    const audits = await linkAudits();
    const r = await runProjectJobBackfill(temp.sql, { mode: 'live' });
    expect(r.linked).toEqual([{ job_id: clear.job, home_project_id: clear.projectId }]);
    expect(await linkOf(clear.job)).toBe(clear.projectId);
    expect(await linkOf(twoProjects.job)).toBeNull();
    expect(await linkOf(nothing.job)).toBeNull();
    expect(await linkAudits()).toBe(audits + 1);

    const again = await runProjectJobBackfill(temp.sql, { mode: 'live' });
    expect(again.linked).toEqual([]);
    expect(await linkAudits()).toBe(audits + 1);

    // Every job is linked or listed for staff, with zero unexplained.
    const report = await runSpineIntegrityReport(temp.sql);
    expect(report.jobs).toMatchObject({
      linked: 1,
      ambiguous: 1,
      unlinked: 1,
      unexplained: 0,
      erased: 0,
    });
    expect(report.jobs.total).toBe(
      report.jobs.linked +
        report.jobs.ambiguous +
        report.jobs.unlinked +
        report.jobs.erased +
        report.jobs.unexplained,
    );
  });

  it('never moves a link that is set', async () => {
    const other = await project(
      (
        await temp.sql<{ homeowner_user_id: string }[]>`
        SELECT homeowner_user_id FROM projects WHERE id = ${clear.job}`
      )[0]!.homeowner_user_id,
      'Second home',
    );
    await temp.sql`UPDATE projects SET home_project_id = ${other} WHERE id = ${clear.job}`;
    await runProjectJobBackfill(temp.sql, { mode: 'live' });
    expect(await linkOf(clear.job)).toBe(other);
  });
});

describe('erasure keeps the job (AC-11)', () => {
  it('erasing a homeowner with a linked job succeeds; the job stays with no home project, reported as erased', async () => {
    const ho = await user('Kabir Das', 'deletion_pending');
    const flat = await project(ho, 'Flat');
    const j = await job(ho, 'Bathroom');
    await temp.sql`UPDATE projects SET home_project_id = ${flat} WHERE id = ${j.job}`;
    await temp.sql`
      INSERT INTO data_requests (user_id, kind, status, requested_at, execute_after)
      VALUES (${ho}, 'deletion', 'pending', now() - interval '15 days', now() - interval '1 hour')`;
    const before = await runSpineIntegrityReport(temp.sql);
    expect((await runDeletion(temp.sql)).erased).toBeGreaterThanOrEqual(1);
    const [row] = await temp.sql<{ id: string; home_project_id: string | null }[]>`
      SELECT id, home_project_id FROM projects WHERE id = ${j.job}`;
    expect(row).toEqual({ id: j.job, home_project_id: null });
    const [gone] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM home_projects WHERE id = ${flat}`;
    expect(gone!.n).toBe(0);
    const after = await runSpineIntegrityReport(temp.sql);
    expect(after.jobs.erased).toBe(before.jobs.erased + 1);
    expect(after.jobs.unexplained).toBe(0);
  });
});
