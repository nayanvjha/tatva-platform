import { PlanScene, PlanSceneAny } from '@tatva/contracts';
import { upgradePlan } from '@tatva/design';

/**
 * Plans saved on this device (spec §2, D-PS-01): browser storage, because web member sign-in does
 * not exist yet. Every read is parsed with the contract schema, so a damaged entry is skipped, not
 * trusted. Named versions are full copies (at most 20 per plan).
 *
 * DS-006: entries saved before plan-2 are `plan-1`. Reads accept either and upgrade to `plan-2`
 * (losslessly, `upgradePlan`); writes are always `plan-2`. The old entry is replaced only when the
 * plan is next saved.
 */

/** A stored scene of either version as plan-2, or null when it is neither. */
export function readScene(raw: unknown): PlanScene | null {
  const parsed = PlanSceneAny.safeParse(raw);
  return parsed.success ? upgradePlan(parsed.data) : null;
}

/** The highest plan schema this build reads (`plan-2`). */
const KNOWN_SCHEMA = 2;

/**
 * An imported plan file (DS-006): `plan-1` or `plan-2` comes back as `plan-2`; a file from a newer
 * Tatva (`plan-3` and later) is refused with its own message rather than "not a plan file".
 */
export function readPlanFile(
  raw: unknown,
): { ok: true; scene: PlanScene } | { ok: false; reason: string } {
  const scene = readScene(raw);
  if (scene) return { ok: true, scene };
  const schema = (raw as { schema?: unknown } | null)?.schema;
  const m = typeof schema === 'string' ? /^plan-(\d+)$/.exec(schema) : null;
  if (m && Number(m[1]) > KNOWN_SCHEMA)
    return { ok: false, reason: 'This plan file was made by a newer version of Tatva.' };
  return {
    ok: false,
    reason: 'That is not a Tatva plan file, or it has values outside the allowed range.',
  };
}

export interface StoredPlanMeta {
  id: string;
  name: string;
  updated_at: string;
  rooms: number;
}

export interface StoredVersion {
  id: string;
  label: string;
  at: string;
  scene: PlanScene;
}

const INDEX = 'tatva.plans.index.v1';
const PLAN = (id: string) => `tatva.plans.plan.v1.${id}`;
const VERSIONS = (id: string) => `tatva.plans.versions.v1.${id}`;
export const MAX_VERSIONS = 20;

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function storageAvailable(): boolean {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem('tatva.plans.probe', '1');
    s.removeItem('tatva.plans.probe');
    return true;
  } catch {
    return false;
  }
}

export function listPlans(): StoredPlanMeta[] {
  const s = storage();
  if (!s) return [];
  try {
    const raw = JSON.parse(s.getItem(INDEX) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (x): x is StoredPlanMeta =>
          typeof x === 'object' && x !== null && typeof (x as StoredPlanMeta).id === 'string',
      )
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  } catch {
    return [];
  }
}

export function loadPlan(id: string): PlanScene | null {
  const s = storage();
  if (!s) return null;
  try {
    return readScene(JSON.parse(s.getItem(PLAN(id)) ?? 'null'));
  } catch {
    return null;
  }
}

/** DS-015 (section 12): the stored text of a plan that no longer parses, so the person can
 * download it instead of facing a blank editor. Null when nothing is stored. */
export function loadRawPlan(id: string): string | null {
  const s = storage();
  if (!s) return null;
  try {
    return s.getItem(PLAN(id));
  } catch {
    return null;
  }
}

export type SaveResult = { ok: true; at: string } | { ok: false; reason: string };

export function savePlan(id: string, scene: PlanScene): SaveResult {
  const s = storage();
  if (!s) return { ok: false, reason: 'This browser does not allow saving on the device.' };
  const parsed = PlanScene.safeParse(scene);
  if (!parsed.success)
    return {
      ok: false,
      reason: 'The plan has a value outside the allowed range, so it was not saved.',
    };
  const at = new Date().toISOString();
  try {
    s.setItem(PLAN(id), JSON.stringify(parsed.data));
    const others = listPlans().filter((p) => p.id !== id);
    s.setItem(
      INDEX,
      JSON.stringify([
        { id, name: scene.name, updated_at: at, rooms: scene.rooms.length },
        ...others,
      ]),
    );
    return { ok: true, at };
  } catch {
    return { ok: false, reason: 'Device storage is full. Delete an old plan or export this one.' };
  }
}

export function deletePlan(id: string): void {
  const s = storage();
  if (!s) return;
  s.removeItem(PLAN(id));
  s.removeItem(VERSIONS(id));
  s.setItem(INDEX, JSON.stringify(listPlans().filter((p) => p.id !== id)));
}

export function listVersions(id: string): StoredVersion[] {
  const s = storage();
  if (!s) return [];
  try {
    const raw = JSON.parse(s.getItem(VERSIONS(id)) ?? '[]') as unknown[];
    return raw.flatMap((v) => {
      const x = v as StoredVersion;
      const scene = readScene(x?.scene);
      return scene && typeof x.id === 'string' ? [{ ...x, scene }] : [];
    });
  } catch {
    return [];
  }
}

export function addVersion(id: string, label: string, scene: PlanScene): SaveResult {
  const s = storage();
  if (!s) return { ok: false, reason: 'This browser does not allow saving on the device.' };
  const at = new Date().toISOString();
  const list = [
    { id: `v${Date.now()}`, label: label.trim().slice(0, 60) || 'Version', at, scene },
    ...listVersions(id),
  ].slice(0, MAX_VERSIONS);
  try {
    s.setItem(VERSIONS(id), JSON.stringify(list));
    return { ok: true, at };
  } catch {
    return { ok: false, reason: 'Device storage is full. Delete an old version.' };
  }
}

export function deleteVersion(id: string, versionId: string): void {
  const s = storage();
  if (!s) return;
  s.setItem(VERSIONS(id), JSON.stringify(listVersions(id).filter((v) => v.id !== versionId)));
}

export function newPlanId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
