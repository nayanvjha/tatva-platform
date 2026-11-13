/**
 * Small editor preferences kept on this device only (DS-028), never in the plan. Every read and
 * write is guarded: private windows and blocked storage simply fall back to the default.
 */
export const PAN_HINT_KEY = 'tatva.plans.hint.pan-space.v1';
export const SNAP_BACK_KEY = 'tatva.plans.snap-back.v1';
/** DS-030: set when single character shortcuts are turned off (they are on by default). */
export const SINGLE_KEYS_OFF_KEY = 'tatva.plans.single-keys-off.v1';

export function readFlag(key: string): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function writeFlag(key: string, on: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    if (on) window.localStorage.setItem(key, '1');
    else window.localStorage.removeItem(key);
  } catch {
    /* storage blocked: the preference lasts for this visit only */
  }
}

/** DS-029: automatic room sizes, per plan, on this device (`plan-2` has no field for the switch,
 * D-DS-085). */
export const roomSizesKey = (planId: string) => `tatva.plans.room-sizes.v1.${planId}`;

export interface RoomSizePrefs {
  all: boolean;
  rooms: Record<string, boolean>;
}

export function readRoomSizes(planId: string): RoomSizePrefs {
  try {
    if (typeof window === 'undefined') return { all: false, rooms: {} };
    const raw = window.localStorage.getItem(roomSizesKey(planId));
    const v = raw ? (JSON.parse(raw) as Partial<RoomSizePrefs>) : null;
    const rooms: Record<string, boolean> = {};
    if (v?.rooms && typeof v.rooms === 'object')
      for (const [k, on] of Object.entries(v.rooms)) if (typeof on === 'boolean') rooms[k] = on;
    return { all: v?.all === true, rooms };
  } catch {
    return { all: false, rooms: {} };
  }
}

export function writeRoomSizes(planId: string, prefs: RoomSizePrefs): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(roomSizesKey(planId), JSON.stringify(prefs));
  } catch {
    /* storage blocked: the choice lasts for this visit only */
  }
}

/**
 * BF-011 (D-BF-0110, D-BF-0115): Simple or Advanced editing, a device setting. It is read and
 * written only here, held in `PlanStudioApp` and passed down as a prop; it is never kept in
 * `Editor` state and never stored in a plan, a draft or a plan file.
 */
export const PLAN_MODE_KEY = 'tatva.plans.mode.v1';
export type PlanMode = 'simple' | 'advanced';

/** The saved mode; anything other than "advanced" (missing, blocked, damaged) reads as Simple. */
export function readMode(): PlanMode {
  try {
    if (typeof window === 'undefined') return 'simple';
    return window.localStorage.getItem(PLAN_MODE_KEY) === 'advanced' ? 'advanced' : 'simple';
  } catch {
    return 'simple';
  }
}

export function writeMode(mode: PlanMode): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(PLAN_MODE_KEY, mode === 'advanced' ? 'advanced' : 'simple');
  } catch {
    /* storage blocked or full: the mode lasts for this visit only */
  }
}
