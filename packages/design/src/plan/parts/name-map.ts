/**
 * AHS-P02.3: the engine name of a part (doc 19 section 3): `p_` + the part id with each `_`
 * written as `__`. Injective, because the encoded text holds only doubled underscores, and it fits
 * any engine identifier rule (`[a-zA-Z_][a-zA-Z0-9_]*`). Engine names appear only inside a
 * program; the job's `name_map` keys stay part ids (the contract's `GeometryPartId`).
 */
export const engineName = (partId: string): string => `p_${partId.replace(/_/g, '__')}`;

/** Part id to engine name, for every id given. */
export function nameMap(ids: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of ids) out[id] = engineName(id);
  return out;
}

/** The part id an engine name came from, or null when it is not one this map could write. */
export function decodeNameMap(name: string): string | null {
  if (!/^p_(?:[a-z0-9]|__)+$/.test(name)) return null;
  const id = name.slice(2).replace(/__/g, '_');
  return /^[a-z][a-z0-9_]*$/.test(id) && engineName(id) === name ? id : null;
}

/**
 * A readable name for a viewer (`leg_bl` -> `Leg bl`); never member text. AHS-P05.6: a part of an
 * array copy names its copy (`copy2_leg_bl` -> `Leg bl (copy 2)`).
 */
export const partDisplayName = (partId: string): string => {
  const copy = /^copy(\d+)_(.+)$/.exec(partId);
  if (copy) return `${partDisplayName(copy[2]!)} (copy ${copy[1]})`;
  const s = partId.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
