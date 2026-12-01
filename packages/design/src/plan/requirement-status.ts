import {
  wishKey,
  type BoardRequirement,
  type HomeRequirements,
  type PlanExtra,
  type PlanScene,
  type RequirementConfirmation,
  type RequirementRow,
} from '@tatva/contracts';
import { fitsOnSite, relaxSuggestions } from './cannot-fit';
import { isCarPorchRoom } from './india/parking';
import { defaultLevel } from './model';
import { measureOption } from './options-view';
import { briefFromRequirements } from './requirements';

/**
 * Scenario 2 W1.10: the requirement list. Pure: the person's requirements, the chosen plan's saved
 * version (or none) and the stored confirmations in; one row per given requirement out.
 *
 * - Checkable rows (bedrooms, bathrooms, kitchen, floors, parking, the elder bedroom on the ground
 *   floor, each extra room) are decided by the plan alone: Met with a `check` on the version, Open
 *   with the difference in words, or Conflict when the plot cannot fit what was asked (with the
 *   engine's ways to make it fit). A person cannot confirm them.
 * - Wishes and attached bathrooms cannot be read from the plan: Open with "Tatva cannot check this
 *   from the plan" until a person confirms on the current version; a confirmation on an older version
 *   is shown as Open with "Confirmed on version N; please check again".
 * - Requirements not given produce no row; values Tatva assumed are marked `assumed`.
 */
export interface RequirementPlan {
  scene: PlanScene;
  version: number;
}

const NO_PLAN = 'There is no saved plan to check yet';
const CANNOT_CHECK = 'Tatva cannot check this from the plan';
const EXTRA_WORDS: Readonly<Record<PlanExtra, string>> = {
  pooja: 'A pooja room',
  study: 'A study',
  utility: 'A utility room',
  store: 'A store room',
  balcony: 'A balcony',
  foyer: 'A foyer',
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Keys a person may confirm (the plan cannot show them). */
export function confirmableKey(key: string): boolean {
  return key === 'attached_baths' || key.startsWith('wish:') || key.startsWith('board:');
}

export function evaluateRequirements(
  req: HomeRequirements,
  plan: RequirementPlan | null,
  confirmations: readonly RequirementConfirmation[],
  /** Scenario 2 W2.02: rows added from an approved board brief (person-confirmed, never met by Tatva AI). */
  boardRows: readonly BoardRequirement[] = [],
): RequirementRow[] {
  const rows: RequirementRow[] = [];
  const assumed = (field: string) =>
    (req.sources as Record<string, { kind: string } | undefined>)[field]?.kind === 'assumed';
  const m = plan ? measureOption(plan.scene) : null;
  // Conflict: the plot cannot hold what was asked (the engine's fit precheck on the brief).
  const brief = briefFromRequirements(req);
  const site = plan?.scene.site ?? null;
  const floors = req.floors?.count ?? 1;
  const conflict = brief.ok && site ? !fitsOnSite(brief.brief, site, null, floors) : false;
  const relax =
    conflict && brief.ok && site
      ? relaxSuggestions(brief.brief, site, null, floors)
          .map((s) => s.label)
          .slice(0, 8)
      : [];

  const checked = (
    key: string,
    label: string,
    field: string,
    ok: boolean,
    observed: number | string | boolean,
    openReason: string,
    canConflict = false,
  ) => {
    const base = {
      key,
      label,
      assumed: assumed(field),
      confirmable: false,
      options: [] as string[],
    };
    if (!plan) return rows.push({ ...base, status: 'open', reason: NO_PLAN, evidence: null });
    if (ok)
      return rows.push({
        ...base,
        status: 'met',
        reason: `The plan (version ${plan.version}) has it`,
        evidence: { kind: 'check', check: key, version: plan.version, observed },
      });
    if (canConflict && conflict)
      return rows.push({
        ...base,
        status: 'conflict',
        reason: 'The plot cannot fit everything asked for',
        evidence: null,
        options: relax,
      });
    return rows.push({ ...base, status: 'open', reason: openReason, evidence: null });
  };

  // The lowest level is the ground floor (the engine's default level).
  const ground = plan ? defaultLevel(plan.scene).id : undefined;
  const rooms = plan?.scene.rooms ?? [];

  if (req.bedrooms !== null) {
    const n = m?.bedrooms ?? 0;
    checked(
      'bedrooms',
      plural(req.bedrooms, 'bedroom'),
      'bedrooms',
      n >= req.bedrooms,
      n,
      `The plan has ${plural(n, 'bedroom')}; you asked for ${req.bedrooms}`,
      true,
    );
  }
  if (req.bathrooms !== null) {
    const n = m?.bathrooms ?? 0;
    checked(
      'bathrooms',
      plural(req.bathrooms, 'bathroom'),
      'bathrooms',
      n >= req.bathrooms,
      n,
      `The plan has ${plural(n, 'bathroom')}; you asked for ${req.bathrooms}`,
      true,
    );
  }
  if (req.kitchen !== null) {
    const k = m?.kitchen ?? 'none';
    checked(
      'kitchen',
      req.kitchen === 'open' ? 'An open kitchen' : 'A closed kitchen',
      'kitchen',
      k === req.kitchen,
      k,
      k === 'none' ? 'The plan has no kitchen yet' : `The plan has a ${k} kitchen`,
    );
  }
  if (req.floors) {
    const n = plan?.scene.levels.length ?? 0;
    checked(
      'floors',
      plural(req.floors.count, 'floor'),
      'floors',
      n === req.floors.count,
      n,
      `The plan has ${plural(n, 'floor')}; you asked for ${req.floors.count}`,
    );
  }
  if (req.parking_cars !== null && req.parking_cars > 0) {
    const porch = rooms.some((r) => isCarPorchRoom(r));
    checked(
      'parking_cars',
      `Parking for ${plural(req.parking_cars, 'car')}`,
      'parking_cars',
      porch,
      porch,
      'The plan has no car porch',
      true,
    );
  }
  if (req.elder_bedroom_ground === true) {
    const down = rooms.some(
      (r) =>
        (r.type === 'bedroom' || r.type === 'master_bedroom' || r.type === 'kids_bedroom') &&
        r.level_id === ground,
    );
    checked(
      'elder_bedroom_ground',
      'A bedroom on the ground floor for an elder',
      'elder_bedroom_ground',
      down,
      down,
      'The plan has no bedroom on the ground floor',
    );
  }
  for (const extra of req.extras) {
    const has = rooms.some((r) => r.type === extra);
    checked(
      `extra:${extra}`,
      EXTRA_WORDS[extra],
      'extras',
      has,
      has,
      `The plan has no ${extra} room`,
    );
  }

  const personRow = (key: string, label: string, field: string) => {
    const base = {
      key,
      label,
      assumed: assumed(field),
      confirmable: true,
      options: [] as string[],
    };
    const c = confirmations.find((x) => x.key === key);
    if (c && plan && c.version === plan.version)
      return rows.push({
        ...base,
        status: 'met',
        reason: `Confirmed by ${c.by_name} on version ${c.version}`,
        evidence: { kind: 'person_confirmed', version: c.version, by: c.by_name, at: c.at },
      });
    if (c)
      return rows.push({
        ...base,
        status: 'open',
        reason: `Confirmed on version ${c.version}; please check again`,
        evidence: null,
      });
    return rows.push({ ...base, status: 'open', reason: CANNOT_CHECK, evidence: null });
  };
  if (req.attached_baths !== null && req.attached_baths > 0)
    personRow('attached_baths', plural(req.attached_baths, 'attached bathroom'), 'attached_baths');
  for (const wish of req.wishes) personRow(wishKey(wish), wish, 'wishes');
  // W2.02 (AC-06): a board row starts Open with its board source; only a person can confirm it.
  for (const b of boardRows) {
    const before = rows.length;
    personRow(b.key, b.label, 'wishes');
    const r = rows[before]!;
    rows[before] = {
      ...r,
      assumed: false,
      reason: r.status === 'open' && r.reason === CANNOT_CHECK ? 'From your board' : r.reason,
      source: 'board',
      element_ids: b.element_ids,
      document_id: b.document_id,
    };
  }
  return rows;
}

/** The keys a list of requirements gives (to drop confirmations of removed ones, AC-09). */
export function requirementKeys(
  req: HomeRequirements,
  boardRows: readonly BoardRequirement[] = [],
): Set<string> {
  return new Set(evaluateRequirements(req, null, [], boardRows).map((r) => r.key));
}
