import { AiRegistry, FakeAdapter, INTAKE_FIXTURES, resetFakeFailures } from '@tatva/ai';
import { ReferenceAnalysis, type ImageEditRequest } from '@tatva/contracts';
import { createTempDatabase } from '@tatva/db/testing';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAiJob, type RunDeps } from '../src/ai/run';
import { MemoryStorage, newFile, newRun, newUser, setting } from './ard-helpers';

/**
 * ARD 08: member reference pictures in J-30 on the fake adapter, an in-memory object store and a
 * real temp database: the `reference_analysis` run writes each row (ready, refused), claims a late
 * pending row in a second round, generation sends the pictures with their roles after the room
 * (or words only when the adapter takes no references), and the copy check discards a concept that
 * is the reference picture.
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let storage: MemoryStorage;
const log = { info: vi.fn(), warn: vi.fn() };

class RecordingFake extends FakeAdapter {
  edits: ImageEditRequest[] = [];
  override async editImage(req: ImageEditRequest) {
    this.edits.push(req);
    return super.editImage(req);
  }
}
let fake: RecordingFake;
const deps = (): RunDeps => ({
  sql: temp.sql,
  storage: storage.asStorage(),
  registry: new AiRegistry([fake]),
  log,
  sleep: () => Promise.resolve(),
  allowTestHooks: true,
});

async function picture(purpose: string, fill: string, sha?: string): Promise<string> {
  const id = await newFile(temp.sql, owner, purpose);
  if (sha) await temp.sql`UPDATE files SET sha256 = ${sha} WHERE id = ${id}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">
    <rect width="800" height="600" fill="${fill}"/><circle cx="200" cy="200" r="120" fill="#223344"/>
    <rect x="450" y="300" width="250" height="200" fill="#aa7744"/></svg>`;
  storage.objects.set(`files/${id}/display.jpg`, await sharp(Buffer.from(svg)).jpeg().toBuffer());
  return id;
}

async function project(): Promise<string> {
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type, kind)
    VALUES (${owner}, 'Living room redesign', 'living', 'workspace') RETURNING id`;
  return p!.id;
}

async function reference(
  projectId: string,
  role: string,
  opts: { sha?: string; status?: string; runId?: string; analysis?: unknown } = {},
) {
  const fileId = await picture('ai_reference', '#e0d6c4', opts.sha);
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO workspace_references (project_id, user_id, file_id, role, analysis_status, analysis_run_id, analysis)
    VALUES (${projectId}, ${owner}, ${fileId}, ${role}, ${opts.status ?? 'pending'}, ${opts.runId ?? null},
            ${opts.analysis ? JSON.stringify(opts.analysis) : null}::jsonb)
    RETURNING id`;
  return { id: r!.id, fileId };
}

const rows = (projectId: string) =>
  temp.sql<
    { id: string; analysis_status: string; analysis: unknown; analysis_run_id: string | null }[]
  >`
    SELECT id, analysis_status, analysis, analysis_run_id FROM workspace_references
     WHERE project_id = ${projectId} ORDER BY created_at`;

const reading = (over: Record<string, unknown> = {}) =>
  ReferenceAnalysis.parse({
    palette: ['#c8a27a', '#8b5a2b', '#efe6d8'],
    materials: ['teak', 'cane'],
    furniture: ['sofa', 'armchair'],
    lighting: ['warm-lamps'],
    style_words: ['warm'],
    style_match: 'japandi',
    composition: { view: 'wide', height: 'eye_level' },
    mood: ['cosy'],
    contains_people: false,
    contains_text: false,
    contains_logo_or_brand: false,
    refusal: null,
    notes: [],
    flags: { injection_suspected: false },
    ...over,
  });

beforeAll(async () => {
  temp = await createTempDatabase();
  owner = await newUser(temp.sql, '+919800008801');
});
afterAll(async () => {
  await temp?.drop();
});
beforeEach(async () => {
  storage = new MemoryStorage();
  fake = new RecordingFake();
  resetFakeFailures();
  await setting(temp.sql, 'ai.routes', {
    room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    design_spec: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
    reference_analysis: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
  });
  await setting(temp.sql, 'ai.providers', { fake: { enabled: true } });
  await setting(temp.sql, 'ai.capabilities', {
    room_redesign: true,
    design_spec: true,
    reference_analysis: true,
  });
  await setting(temp.sql, 'ai.limits', {
    room_redesign: { count: 50, period_days: 7, warn_at: 2 },
    reference_analysis: { count: 30, period_days: 7, warn_at: 25 },
  });
  await setting(temp.sql, 'ai.concurrency', { room_redesign: 4, reference_analysis: 2 });
  await temp.sql`UPDATE ai_runs SET status = 'done' WHERE status IN ('queued', 'running', 'partial')`;
  await temp.sql`UPDATE workspace_references SET deleted_at = now() WHERE deleted_at IS NULL`;
});

describe('reference_analysis run (task 14)', () => {
  it('writes each row: ok reads ready with teak and cane, person is refused', async () => {
    const projectId = await project();
    const ok = INTAKE_FIXTURES.find((f) => f.name === 'ok')!.sha256;
    const person = INTAKE_FIXTURES.find((f) => f.name === 'person')!.sha256;
    const a = await reference(projectId, 'colour', { sha: ok, status: 'analysing' });
    const b = await reference(projectId, 'style', { sha: person, status: 'analysing' });
    const runId = await newRun(temp.sql, owner, 'reference_analysis', {
      params: {
        project_id: projectId,
        member_references: [
          { file_id: a.fileId, role: 'colour' },
          { file_id: b.fileId, role: 'style' },
        ],
      },
    });
    await temp.sql`UPDATE workspace_references SET analysis_run_id = ${runId} WHERE project_id = ${projectId}`;
    const out = await runAiJob(deps(), runId);
    expect(out.status).toBe('done');
    const [ra, rb] = await rows(projectId);
    expect(ra!.analysis_status).toBe('ready');
    expect((ra!.analysis as { materials: string[] }).materials).toEqual(['teak', 'cane']);
    expect(rb!.analysis_status).toBe('refused');
    expect((rb!.analysis as { refusal: string }).refusal).toBe('person');
    const [run] = await temp.sql<{ params: { claims_closed?: boolean } }[]>`
      SELECT params FROM ai_runs WHERE id = ${runId}`;
    expect(run!.params.claims_closed).toBe(true);
  });

  it('claims a row added while it ran (one run, every row ready)', async () => {
    const projectId = await project();
    const a = await reference(projectId, 'colour', { status: 'analysing' });
    const runId = await newRun(temp.sql, owner, 'reference_analysis', {
      params: { project_id: projectId, member_references: [{ file_id: a.fileId, role: 'colour' }] },
    });
    await temp.sql`UPDATE workspace_references SET analysis_run_id = ${runId} WHERE id = ${a.id}`;
    // Two more added "within a second": the open run claims them.
    await reference(projectId, 'material');
    await reference(projectId, 'furniture');
    expect((await runAiJob(deps(), runId)).status).toBe('done');
    const all = await rows(projectId);
    expect(all.map((r) => r.analysis_status)).toEqual(['ready', 'ready', 'ready']);
    expect(new Set(all.map((r) => r.analysis_run_id))).toEqual(new Set([runId]));
    const [n] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_runs WHERE user_id = ${owner} AND capability = 'reference_analysis'
        AND id = ${runId}`;
    expect(n!.n).toBe(1);
  });

  it('a deleted picture is never read (the row fails, nothing is sent)', async () => {
    const projectId = await project();
    const a = await reference(projectId, 'colour', { status: 'analysing' });
    const runId = await newRun(temp.sql, owner, 'reference_analysis', {
      params: { project_id: projectId, member_references: [{ file_id: a.fileId, role: 'colour' }] },
    });
    await temp.sql`UPDATE workspace_references SET analysis_run_id = ${runId} WHERE id = ${a.id}`;
    await temp.sql`UPDATE files SET deleted_at = now() WHERE id = ${a.fileId}`;
    const out = await runAiJob(deps(), runId);
    expect(out.status).toBe('failed');
    expect((await rows(projectId))[0]!.analysis_status).toBe('failed');
  });
});

describe('catalogue path stays separate (section F)', () => {
  it('a member reference picture passed as a catalogue photo fails the run (no permission row)', async () => {
    const input = await picture('ai_input', '#d8cfc0');
    const projectId = await project();
    const ref = await reference(projectId, 'colour', { status: 'ready' });
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [input],
      params: { concepts: 1, instruction: 'Redesign.' },
    });
    await temp.sql`UPDATE ai_runs SET reference_file_ids = ${`{${ref.fileId}}`}::uuid[] WHERE id = ${id}`;
    const out = await runAiJob(deps(), id);
    expect(out).toMatchObject({ status: 'failed', error_code: 'INPUT_UNAVAILABLE' });
    expect(fake.edits).toHaveLength(0);
  });
});

describe('generation with references (tasks 15 and 16)', () => {
  async function generation(
    refs: { role: string; asImage: boolean }[],
    over: Record<string, unknown> = {},
    preservation = 'strict',
  ) {
    const input = await picture('ai_input', '#d8cfc0');
    const projectId = await project();
    const specRefs = [];
    const members = [];
    for (const r of refs) {
      const ref = await reference(projectId, r.role, { status: 'ready', analysis: reading() });
      specRefs.push({
        reference_id: ref.id,
        role: r.role,
        file_id: ref.fileId,
        analysis: reading(),
        as_image: r.asImage,
      });
      if (r.asImage) members.push({ file_id: ref.fileId, role: r.role });
    }
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [input],
      params: {
        compiler_version: 4,
        workspace: true,
        project_id: projectId,
        nonce: 'b'.repeat(64),
        concepts: 1,
        controls: {
          room_type: 'living',
          style_id: null,
          preservation,
          prompt_text: '',
          lighting: { time_of_day: 'auto', fixtures: 'auto' },
          colour_mood: 'auto',
          furnishing: 'auto',
          plants: 'auto',
          accessories: 'auto',
          materials: { floor: null, walls: null },
          camera: { mode: 'auto' },
          concepts: 1,
          seed: null,
          references: specRefs,
        },
        member_references: members,
        ...over,
      },
    });
    await temp.sql`UPDATE ai_runs SET prompt_version = 'c4' WHERE id = ${id}`;
    return { id, projectId };
  }

  it('two ready references go after the room with their roles, in role order', async () => {
    const { id } = await generation([
      { role: 'colour', asImage: true },
      { role: 'furniture', asImage: true },
    ]);
    expect((await runAiJob(deps(), id)).status).toBe('done');
    expect(fake.edits).toHaveLength(1);
    expect(fake.edits[0]!.images.map((i) => i.role)).toEqual([
      'room',
      'reference_colour',
      'reference_furniture',
    ]);
    expect(fake.edits[0]!.instruction).toContain('Do not copy their room');
    expect(fake.edits[0]!.instruction).toContain('image 2 is inspiration for colour only');
    const [spec] = await temp.sql<{ compiler_version: string; prompt_version: string }[]>`
      SELECT s.compiler_version, s.prompt_version FROM workspace_specs s JOIN ai_runs r ON r.spec_id = s.id
       WHERE r.id = ${id}`;
    expect(spec).toEqual({ compiler_version: '4', prompt_version: 'c4' });
  });

  it('with max_refs 0 one picture is sent and the words carry the reading', async () => {
    const zero = new RecordingFake();
    Object.defineProperty(zero, 'features', { value: { ...fake.features, max_refs: 0 } });
    fake = zero;
    const { id } = await generation([{ role: 'colour', asImage: true }]);
    expect((await runAiJob(deps(), id)).status).toBe('done');
    expect(fake.edits[0]!.images.map((i) => i.role)).toEqual(['room']);
    expect(fake.edits[0]!.instruction).toContain('#c8a27a');
    const [e] = await temp.sql<{ outcome: string }[]>`
      SELECT outcome FROM ai_run_events WHERE run_id = ${id} AND step = 'references'`;
    expect(e!.outcome).toBe('words_only');
  });

  it('a concept that is the reference picture is discarded as a copy; the only concept returns the use', async () => {
    const { id } = await generation([{ role: 'colour', asImage: true }], {
      test_output: { '1': 'reference' },
    });
    const out = await runAiJob(deps(), id);
    expect(out.status).toBe('failed');
    expect(out.error_code).toBe('CHECK_FAILED');
    const [e] = await temp.sql<{ detail: { checks: { copied_reference?: boolean } } }[]>`
      SELECT detail FROM ai_run_events WHERE run_id = ${id} AND step = 'check:1'`;
    expect(e!.detail.checks.copied_reference).toBe(true);
    const [r] = await temp.sql<{ progress: { use_returned?: boolean } }[]>`
      SELECT progress FROM ai_runs WHERE id = ${id}`;
    expect(r!.progress.use_returned).toBe(true);
  });

  it('layout is ignored in strict (neither picture nor words)', async () => {
    const { id } = await generation([{ role: 'layout', asImage: false }]);
    expect((await runAiJob(deps(), id)).status).toBe('done');
    expect(fake.edits[0]!.images.map((i) => i.role)).toEqual(['room']);
    expect(fake.edits[0]!.instruction).not.toContain('inspiration');
  });
});
