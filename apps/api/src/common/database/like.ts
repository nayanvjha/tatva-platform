/**
 * Escapes `%`, `_` and `\` in a user-supplied substring so it is safe inside a parameterised
 * `ILIKE '%' || value || '%'` match (the value itself is still bound, never concatenated into the
 * SQL text). Used by small per-owner list searches (boards, home projects) that need a plain
 * substring match and nothing heavier (no pg_trgm, no `search_text` column) — see dp-search.
 */
export function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (c) => `\\${c}`);
}
