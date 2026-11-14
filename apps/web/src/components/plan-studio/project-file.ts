import {
  type HomeRequirements,
  type Lock,
  PLAN_PROJECT_FILE_MAX_BYTES,
  PLAN_PROJECT_SCHEMA,
  type PlanConversation,
  PlanProjectFile,
  type PlanScene,
} from '@tatva/contracts';
import { normalisePlanProvenance } from '@tatva/design';
import {
  readPlanConversation,
  readPlanLocks,
  writePlanConversation,
  writePlanLocks,
} from './conversation/draft-store';
import { download, safeFileName } from './format';
import {
  listUnderlayImages,
  listVersions,
  loadPlan,
  newPlanId,
  putVersions,
  readPlanFile,
  readScene,
  savePlan,
  saveUnderlayImage,
  type StoredVersion,
  underlayUrlFor,
} from './store';

/**
 * BF-080 (D-BF-0804, REVIEW): "Download my project" and "Open a project file". One
 * `<name>.tatva-project.json` holds the plan, its versions, the conversation, the locks, the
 * requirements and each uploaded plan image (base64, with its type and name). It never holds the
 * Simple or Advanced setting, which belongs to the device (D-BF-0115). Opening a file always makes a
 * new design with a new id; it never replaces one. The older `.tatva-plan.json` opens too.
 */
export const PROJECT_FILE_COPY = {
  download: 'Download my project',
  open: 'Open a project file',
  newer: 'This project file was made by a newer version of Tatva.',
  tooLarge: 'That file is too large to be a Tatva project file.',
  notProject:
    'That is not a Tatva project or plan file, or it has values outside the allowed range.',
  unreadable: 'That file could not be read.',
  badImage: 'The plan image in this file could not be used, so the design opened without it.',
  opening: 'Opening your design',
} as const;

const C = PROJECT_FILE_COPY;

/** The highest project schema this build reads. */
const KNOWN_PROJECT = 1;

export function projectFileName(name: string): string {
  return `${safeFileName(name)}.tatva-project.json`;
}

const CHUNK = 0x8000;

export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += CHUNK)
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

export function fromBase64(data: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(data);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** The image type by its first bytes (PNG or JPEG signatures), not by what the file claims. */
export function sniffImage(b: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return null;
}

/** Everything kept in this browser for one design, as a project file. */
export async function buildProjectFile(
  planId: string,
  current?: PlanScene,
): Promise<PlanProjectFile> {
  const plan = current ?? (await loadPlan(planId));
  if (!plan) throw new Error('The design could not be read.');
  const levels = new Set(plan.levels.map((l) => l.id));
  const versions = await listVersions(planId);
  const images = await listUnderlayImages(planId);
  const underlays = images.flatMap((img) => {
    const bytes = new Uint8Array(img.bytes);
    const type = sniffImage(bytes);
    if (!type || !levels.has(img.level_id)) return [];
    return [
      {
        level_id: img.level_id,
        type,
        name: img.name.slice(0, 200) || 'plan',
        data: toBase64(bytes),
      },
    ];
  });
  return {
    schema: PLAN_PROJECT_SCHEMA,
    plan,
    // Requirements live in the draft until a plan is made; BF-021 does not keep them per plan yet.
    requirements: null,
    conversation: readPlanConversation(planId) ?? { turns: [] },
    locks: readPlanLocks(planId),
    versions: versions.map((v) => ({ id: v.id, label: v.label, at: v.at, scene: v.scene })),
    underlays,
  };
}

/** Saves `<name>.tatva-project.json` to the person's downloads. */
export async function downloadProject(planId: string, current?: PlanScene): Promise<void> {
  const file = await buildProjectFile(planId, current);
  download(projectFileName(file.plan.name), 'application/json', JSON.stringify(file));
}

export interface ImportedProject {
  scene: PlanScene;
  requirements: HomeRequirements | null;
  conversation: PlanConversation;
  locks: Lock[];
  versions: StoredVersion[];
  underlays: { level_id: string; blob: Blob; name: string }[];
}

export type ReadProjectResult =
  { ok: true; project: ImportedProject; notes: string[] } | { ok: false; reason: string };

/** A parsed file (project or older plan file), checked with the contracts before use. */
export function parseProjectFile(raw: unknown): ReadProjectResult {
  const schema = (raw as { schema?: unknown } | null)?.schema;
  const m = typeof schema === 'string' ? /^tatva-project-(\d+)$/.exec(schema) : null;
  if (m) {
    if (Number(m[1]) > KNOWN_PROJECT) return { ok: false, reason: C.newer };
    const parsed = PlanProjectFile.safeParse(raw);
    const scene = parsed.success ? readScene(parsed.data.plan) : null;
    if (!parsed.success || !scene) return { ok: false, reason: C.notProject };
    const f = parsed.data;
    const levels = new Set(scene.levels.map((l) => l.id));
    const notes: string[] = [];
    const underlays: ImportedProject['underlays'] = [];
    for (const u of f.underlays) {
      const bytes = fromBase64(u.data);
      if (!bytes || sniffImage(bytes) !== u.type || !levels.has(u.level_id)) {
        if (!notes.includes(C.badImage)) notes.push(C.badImage);
        continue;
      }
      underlays.push({
        level_id: u.level_id,
        blob: new Blob([bytes], { type: u.type }),
        name: u.name,
      });
    }
    const versions = f.versions.flatMap((v) => {
      const s = readScene(v.scene);
      return s ? [{ id: v.id, label: v.label, at: v.at, scene: s }] : [];
    });
    return {
      ok: true,
      notes,
      project: {
        scene,
        requirements: f.requirements,
        conversation: f.conversation,
        locks: f.locks,
        versions,
        underlays,
      },
    };
  }
  const plan = readPlanFile(raw);
  if (!plan.ok) return { ok: false, reason: plan.reason };
  return {
    ok: true,
    notes: [],
    project: {
      scene: plan.scene,
      requirements: null,
      conversation: { turns: [] },
      locks: [],
      versions: [],
      underlays: [],
    },
  };
}

async function blobText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(typeof r.result === 'string' ? r.result : '');
    r.onerror = () => reject(r.error ?? new Error('read failed'));
    r.readAsText(file);
  });
}

/** Reads a chosen file: size first (over 40 MB, an estimate, is refused unread), then JSON. */
export async function readProjectFile(file: Blob): Promise<ReadProjectResult> {
  if (file.size > PLAN_PROJECT_FILE_MAX_BYTES) return { ok: false, reason: C.tooLarge };
  let raw: unknown;
  try {
    raw = JSON.parse(await blobText(file)) as unknown;
  } catch {
    return { ok: false, reason: C.unreadable };
  }
  return parseProjectFile(raw);
}

/**
 * Keeps an opened file as a new design with a new id. A file cannot claim site verification:
 * there is no review on this device (D-PS-05). Returns the new id, the plan and an object URL for
 * its image (the caller revokes it), plus any note to show.
 */
export async function importProject(
  p: ImportedProject,
): Promise<{ id: string; scene: PlanScene; underlayUrl: string | null; notes: string[] }> {
  const id = newPlanId();
  const scene = normalisePlanProvenance(p.scene, -1);
  const notes: string[] = [];
  const saved = await savePlan(id, scene);
  if (!saved.ok) notes.push(saved.reason);
  if (p.conversation.turns.length) writePlanConversation(id, p.conversation);
  if (p.locks.length) writePlanLocks(id, p.locks);
  if (p.versions.length) await putVersions(id, p.versions);
  for (const u of p.underlays) await saveUnderlayImage(id, u.level_id, u.blob, u.name);
  const underlayUrl = p.underlays.length ? await underlayUrlFor(id, scene) : null;
  return { id, scene, underlayUrl, notes };
}
