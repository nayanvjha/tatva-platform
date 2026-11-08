import type { PlanScene } from '@tatva/contracts';
import { analysePlan, applyPlanCommands, type PlanCommand } from '@tatva/design';
import type { CanonicalCommand } from './sets';

/**
 * DS-043 canonical command form (D-DS-221). `PlanCommand` is a TypeScript union with no zod schema
 * (checked 8 Nov 2026), so the harness compares commands as canonical JSON:
 * - keys sorted, numbers rounded to whole millimetres, `source` fields dropped (trust is checked
 *   on its own, see `pipeline.ts`), room names in lower case;
 * - `swap_rooms` with its two ids sorted (a swap is symmetric);
 * - an added opening as `{type, kind, joins}`: its kind and the rooms it joins ("outside" for an
 *   outside wall), read from the engine after applying it, because the engine (not the person or
 *   the model) chooses the wall position, width, height, sill and swing;
 * - a list compared as a multiset (order does not matter).
 * A command already in canonical form (from a set file) passes through unchanged.
 */

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    );
  }
  if (typeof v === 'number') return Math.round(v);
  return v;
}

/** The rooms an opening joins once applied, sorted, "outside" for a side with no room. */
function openingJoins(plan: PlanScene, cmd: Extract<PlanCommand, { type: 'add_opening' }>) {
  const after = applyPlanCommands(plan, [cmd]);
  const before = new Set(plan.openings.map((o) => o.id));
  const added = after.openings.find((o) => !before.has(o.id));
  if (!added) return ['?'];
  const an = analysePlan(after);
  const o = an.openings.find((x) => x.opening.id === added.id);
  const sides = (o?.sides ?? [null, null]).map((s) => s ?? 'outside');
  return [...sides].sort();
}

export function canonicalCommand(
  cmd: PlanCommand | CanonicalCommand,
  plan: PlanScene,
): CanonicalCommand {
  const c = cmd as Record<string, unknown> & { type: string };
  if (c.type === 'add_opening' && 'opening' in c) {
    const op = c.opening as { kind: string };
    let joins: string[];
    try {
      joins = openingJoins(plan, cmd as Extract<PlanCommand, { type: 'add_opening' }>);
    } catch {
      joins = ['?'];
    }
    return { type: 'add_opening', kind: op.kind, joins };
  }
  const out: Record<string, unknown> = { ...c };
  delete out.source;
  if (c.type === 'swap_rooms') {
    const [a, b] = [String(c.a), String(c.b)].sort();
    out.a = a;
    out.b = b;
  }
  if (c.type === 'add_opening' && Array.isArray(c.joins)) out.joins = [...c.joins].sort();
  if (typeof out.name === 'string') out.name = out.name.trim().toLowerCase();
  return sortKeys(out) as CanonicalCommand;
}

export function canonicalCommands(
  cmds: readonly (PlanCommand | CanonicalCommand)[],
  plan: PlanScene,
): CanonicalCommand[] {
  return cmds.map((c) => canonicalCommand(c, plan));
}

/** Canonical strings, sorted, for multiset comparison. */
export function canonicalKeys(cmds: readonly CanonicalCommand[]): string[] {
  return cmds.map((c) => JSON.stringify(sortKeys(c))).sort();
}
