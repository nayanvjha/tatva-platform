import { Lock, RegeneratePreference, REGENERATE_VARIATION_MAX } from '@tatva/contracts';
import type { RegenerateOption, RegenerateResult } from '@tatva/design';
import { parseOption, type StoredOption, toStored } from './options-state';

/**
 * BF-051 (D-BF-0513, REVIEW): the regenerate state kept with the conversation (`draft-store.ts`,
 * never `store.ts`): the last variation used, the chosen preferences and the last new designs
 * (without the engine's `variant`). Cleared when the requirements change. Every read is parsed:
 * scenes with the contract, locks with the contract, preferences against the closed list.
 */
export type StoredRegenOption = StoredOption & {
  changes: string[];
  rebound: Lock[];
  smaller_by_mm2: number | null;
};

export interface RegenerateStored {
  options: StoredRegenOption[];
  /** The active locks in words ("pooja room", "outside walls"). */
  kept: string[];
  notes: string[];
  /** The requirements the designs were made from (`requirementsHash`). */
  requirementsHash: string;
}

export interface RegenerateDraft {
  /** The last variation used (0: none yet). */
  variation: number;
  prefer: RegeneratePreference[];
  lastResult: RegenerateStored | null;
}

export const emptyRegenerate = (): RegenerateDraft => ({
  variation: 0,
  prefer: [],
  lastResult: null,
});

/** The next press's variation: one more than the last, wrapping after the contract's 50. */
export const nextVariation = (last: number) => (last >= REGENERATE_VARIATION_MAX ? 1 : last + 1);

const strings = (raw: unknown, max: number): string[] | null =>
  Array.isArray(raw) && raw.every((s) => typeof s === 'string')
    ? raw.map((s: string) => s.slice(0, 300)).slice(0, max)
    : null;

function parseRegenOption(raw: unknown): StoredRegenOption | null {
  const base = parseOption(raw);
  if (!base) return null;
  const o = raw as Record<string, unknown>;
  const changes = strings(o.changes, 4);
  if (!changes || !Array.isArray(o.rebound)) return null;
  const rebound: Lock[] = [];
  for (const l of o.rebound) {
    const p = Lock.safeParse(l);
    if (!p.success) return null;
    rebound.push(p.data);
  }
  const smaller = typeof o.smaller_by_mm2 === 'number' ? o.smaller_by_mm2 : null;
  return { ...base, changes, rebound, smaller_by_mm2: smaller };
}

/** The stored regenerate state, or null when damaged. */
export function parseRegenerateDraft(raw: unknown): RegenerateDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const variation = o.variation;
  if (
    typeof variation !== 'number' ||
    !Number.isInteger(variation) ||
    variation < 0 ||
    variation > REGENERATE_VARIATION_MAX
  )
    return null;
  const prefer = RegeneratePreference.array().max(3).safeParse(o.prefer);
  if (!prefer.success || new Set(prefer.data).size !== prefer.data.length) return null;
  let lastResult: RegenerateStored | null = null;
  if (o.lastResult !== null && o.lastResult !== undefined) {
    const r = o.lastResult as Record<string, unknown>;
    if (!r || typeof r !== 'object' || typeof r.requirementsHash !== 'string') return null;
    if (!Array.isArray(r.options) || r.options.length > 3) return null;
    const options = r.options.map(parseRegenOption);
    const kept = strings(r.kept, 20);
    const notes = strings(r.notes, 4);
    if (options.some((x) => x === null) || !kept || !notes) return null;
    lastResult = {
      options: options as StoredRegenOption[],
      kept,
      notes,
      requirementsHash: r.requirementsHash,
    };
  }
  return { variation, prefer: prefer.data, lastResult };
}

/** A new design as kept with the conversation (no `variant`). */
export function toStoredRegen(o: RegenerateOption): StoredRegenOption {
  const { changes, rebound, smaller_by_mm2, private_bedrooms: _p, ...rest } = o;
  return { ...toStored(rest), changes, rebound, smaller_by_mm2 };
}

/** The stored last result from a successful run. */
export function storedResult(
  r: Extract<RegenerateResult, { ok: true }>,
  requirementsHash: string,
): RegenerateStored {
  return {
    options: r.options.slice(0, 3).map(toStoredRegen),
    kept: r.kept,
    notes: r.notes,
    requirementsHash,
  };
}
