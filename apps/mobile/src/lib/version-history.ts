import { REDESIGN_LABEL_MAX, type RedesignVersion } from '@tatva/contracts';

/**
 * ARD 10: version history logic shared by the EC-011 versions screen (`RedesignVersions.tsx`) and
 * the workspace history (`ai-workspace/VersionList.tsx`), so both read a version's name, a restore
 * conflict and the compare pick the same way. Pure functions only; each screen keeps its own look.
 */

/** A version's name: the member's `label` when set, else the screen's "Version N" words. */
export function versionDisplayName(
  v: Pick<RedesignVersion, 'label' | 'number'>,
  fallback: (n: number) => string,
): string {
  const label = v.label?.trim();
  return label ? label : fallback(v.number);
}

/** Another device moved the current version first (409): reload, never overwrite. */
export const isVersionConflict = (code: string | undefined) => code === 'DESIGN_VERSION_CONFLICT';

/** Why a new name cannot be saved, or null when it can (an empty name clears the label). */
export function labelProblem(raw: string): 'too_long' | 'markup' | null {
  const v = raw.trim();
  if (v.length > REDESIGN_LABEL_MAX) return 'too_long';
  if (/[<>]/.test(v)) return 'markup';
  return null;
}

export interface VersionRow {
  version: RedesignVersion;
  /** 0 for a root; one more for each `source_version_id` parent above it. */
  depth: number;
}

/**
 * The history as a tree: a branch or an edit sits under the version it came from
 * (`source_version_id`), siblings in the order they were made. A version whose parent is not in
 * the list is a root. A loop in bad data is cut instead of recursing forever.
 */
export function versionTree(items: readonly RedesignVersion[]): VersionRow[] {
  const byId = new Map(items.map((v) => [v.id, v]));
  const children = new Map<string | null, RedesignVersion[]>();
  for (const v of items) {
    const parent =
      v.source_version_id && byId.has(v.source_version_id) ? v.source_version_id : null;
    const list = children.get(parent) ?? [];
    list.push(v);
    children.set(parent, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.number - b.number);
  const rows: VersionRow[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const v of children.get(parent) ?? []) {
      if (seen.has(v.id)) continue;
      seen.add(v.id);
      rows.push({ version: v, depth });
      walk(v.id, depth + 1);
    }
  };
  walk(null, 0);
  // Anything only reachable through a loop still shows, as a root.
  for (const v of items) if (!seen.has(v.id)) rows.push({ version: v, depth: 0 });
  return rows;
}

/**
 * Compare any two: tapping a version picks it (A, then B); tapping a picked one drops it; a third
 * pick replaces the older of the two.
 */
export function nextComparePick(picks: readonly string[], id: string): string[] {
  if (picks.includes(id)) return picks.filter((p) => p !== id);
  if (picks.length < 2) return [...picks, id];
  return [picks[1]!, id];
}
