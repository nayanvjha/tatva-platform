import { type Lock, PLAN_PROJECT_FILE_MAX_BYTES } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, defaultLevel } from '@tatva/design';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  readPlanConversation,
  readPlanLocks,
  writePlanConversation,
  writePlanLocks,
} from './conversation/draft-store';
import {
  buildProjectFile,
  importProject,
  parseProjectFile,
  PROJECT_FILE_COPY,
  projectFileName,
  readProjectFile,
  toBase64,
} from './project-file';
import {
  addVersion,
  listPlans,
  listUnderlayImages,
  listVersions,
  loadPlan,
  savePlan,
  saveUnderlayImage,
} from './store';
import { openFreshStore, useMemoryWindow } from './store-test-utils';

/** BF-080 items 8 to 10: "Download my project" and "Open a project file". */

const AT = '2026-11-14T10:00:00.000Z';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7]);
const lock: Lock = {
  id: 'lock-1',
  kind: 'outer_walls',
  label: 'Keep the outside walls',
  quote: 'keep the outside walls',
  created_at: AT,
};
const turns = [
  { id: 't1', at: AT, from: 'person' as const, text: 'A 3BHK house' },
  { id: 't2', at: AT, from: 'person' as const, text: 'keep the outside walls' },
];

function tracedRoom() {
  const withRoom = applyPlanCommand(createBlankPlan('Our home'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
  });
  return applyPlanCommand(withRoom, {
    type: 'set_underlay',
    underlay: {
      file_name: 'plan.png',
      width_px: 100,
      height_px: 80,
      mm_per_px: 10,
      calibrated: false,
      opacity: 0.6,
    },
  });
}

/** A Blob as the file picker gives it. */
const fileOf = (text: string) => new Blob([text], { type: 'application/json' });

async function seedProject(id: string) {
  const scene = tracedRoom();
  await savePlan(id, scene);
  await addVersion(id, 'Before Vastu changes', scene);
  writePlanConversation(id, { turns });
  writePlanLocks(id, [lock]);
  await saveUnderlayImage(
    id,
    defaultLevel(scene).id,
    new Blob([PNG], { type: 'image/png' }),
    'plan.png',
  );
  return scene;
}

beforeEach(async () => {
  useMemoryWindow();
  await openFreshStore();
});

describe('project file (BF-080)', () => {
  it('is named <name>.tatva-project.json', () => {
    expect(projectFileName('Our home')).toBe('Our-home.tatva-project.json');
  });

  it('export then import gives a new project with the same plan, conversation, locks, versions and image', async () => {
    const scene = await seedProject('p1');
    const file = await buildProjectFile('p1');
    const text = JSON.stringify(file);
    // The file holds no mode: it is a device setting (D-BF-0115).
    expect(Object.keys(file)).not.toContain('mode');
    expect(text).not.toMatch(/"mode"\s*:/);
    expect(file.underlays).toHaveLength(1);
    expect(file.underlays[0]!.data).toBe(toBase64(PNG));

    const read = await readProjectFile(fileOf(text));
    if (!read.ok) throw new Error(read.reason);
    expect(read.notes).toEqual([]);
    const opened = await importProject(read.project);
    expect(opened.id).not.toBe('p1');
    expect((await listPlans()).map((p) => p.id).sort()).toEqual([opened.id, 'p1'].sort());
    const back = (await loadPlan(opened.id))!;
    expect(back.rooms.map((r) => r.name)).toEqual(scene.rooms.map((r) => r.name));
    expect(back.levels[0]!.underlay).toEqual(scene.levels[0]!.underlay);
    expect(readPlanConversation(opened.id)!.turns).toEqual(turns);
    expect(readPlanLocks(opened.id)).toEqual([lock]);
    expect((await listVersions(opened.id)).map((v) => v.label)).toEqual(['Before Vastu changes']);
    const [img] = await listUnderlayImages(opened.id);
    expect([...new Uint8Array(img!.bytes)]).toEqual([...PNG]);
    // The original is untouched.
    expect((await loadPlan('p1'))!.name).toBe('Our home');
  });

  it('opens an older .tatva-plan.json as a new design', async () => {
    const plan = createBlankPlan('Old file');
    const read = await readProjectFile(fileOf(JSON.stringify(plan)));
    if (!read.ok) throw new Error(read.reason);
    expect(read.project.scene.name).toBe('Old file');
    expect(read.project.conversation.turns).toEqual([]);
    const opened = await importProject(read.project);
    expect((await loadPlan(opened.id))?.name).toBe('Old file');
  });

  it('refuses a newer project schema with its own words', () => {
    const r = parseProjectFile({ schema: 'tatva-project-2', plan: {} });
    expect(r).toEqual({ ok: false, reason: PROJECT_FILE_COPY.newer });
    expect(PROJECT_FILE_COPY.newer).toBe('This project file was made by a newer version of Tatva.');
  });

  it('refuses a file over 40 MB before reading it', async () => {
    const big = {
      size: PLAN_PROJECT_FILE_MAX_BYTES + 1,
      text: () => Promise.reject(new Error('read')),
    };
    expect(await readProjectFile(big as unknown as Blob)).toEqual({
      ok: false,
      reason: PROJECT_FILE_COPY.tooLarge,
    });
  });

  it('refuses a file with a mode field, and damaged JSON', async () => {
    await seedProject('p2');
    const file = { ...(await buildProjectFile('p2')), mode: 'simple' };
    expect(parseProjectFile(file).ok).toBe(false);
    expect(await readProjectFile(fileOf('{not json'))).toEqual({
      ok: false,
      reason: PROJECT_FILE_COPY.unreadable,
    });
  });

  it('opens the plan without an image whose bytes are not the type it claims, and says so', async () => {
    await seedProject('p3');
    const file = await buildProjectFile('p3');
    const fake = {
      ...file.underlays[0]!,
      data: toBase64(new TextEncoder().encode('<svg>hello</svg>')),
    };
    const r = parseProjectFile({ ...file, underlays: [fake] });
    if (!r.ok) throw new Error(r.reason);
    expect(r.project.underlays).toEqual([]);
    expect(r.notes).toEqual([PROJECT_FILE_COPY.badImage]);
    const opened = await importProject(r.project);
    expect(opened.underlayUrl).toBeNull();
    expect((await loadPlan(opened.id))!.rooms).toHaveLength(1);
  });
});
