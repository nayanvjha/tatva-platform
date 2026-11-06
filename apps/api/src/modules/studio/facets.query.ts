import { sql, type SQL } from 'drizzle-orm';

/**
 * Facet predicates (Track C Part 4, TC4.4; D-TC-69). Applied only while `features.studio_facets` is
 * on. Within a kind the chips are OR, across kinds AND. Every tag read skips `model_suggested` rows
 * (`ft.source <> 'model_suggested'` is the predicate of `file_tags_tag_visible_idx`, 0013:116), so a
 * model's guess never filters. The word list (`studio.facets.material_words`, off until the
 * founder's yes, TC4-Q1) and measured colours (`file_colour_families`, `studio.facets.colour_derived`)
 * are extra ways in for the same chip, never a second eligibility rule: the predicates sit inside
 * the existing eligibility of each design kind.
 */
export interface FacetFilter {
  /** Material tag ids, and their names and synonyms when the word list is on (else empty). */
  material: { tagIds: readonly string[]; words: readonly string[] } | null;
  /** Colour family tag ids, and the measured share floor when derived colours are on (else null). */
  colour: { tagIds: readonly string[]; minShare: number | null } | null;
}

const ids = (list: readonly string[]) =>
  sql.join(
    list.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

/** A whole-word, case-insensitive PostgreSQL pattern for these words (`\m` and `\M` are word edges). */
export function wordPattern(words: readonly string[]): string {
  const escaped = words
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&').replace(/\s+/g, '\\s+'));
  return `\\m(${escaped.join('|')})\\M`;
}

function confirmedTag(file: SQL, tagIds: readonly string[]): SQL {
  return sql`EXISTS (SELECT 1 FROM file_tags ft
                      WHERE ft.file_id = ${file} AND ft.tag_id IN (${ids(tagIds)})
                        AND ft.source <> 'model_suggested')`;
}

/** `AND (...)` per facet kind present, or nothing. `file` is the design's file, `text` its search text. */
export function facetPredicate(f: FacetFilter | null | undefined, file: SQL, text: SQL): SQL {
  if (!f) return sql``;
  const parts: SQL[] = [];
  if (f.material && f.material.tagIds.length > 0) {
    const words =
      f.material.words.length > 0 ? sql` OR ${text} ~* ${wordPattern(f.material.words)}` : sql``;
    parts.push(sql`AND (${confirmedTag(file, f.material.tagIds)}${words})`);
  }
  if (f.colour && f.colour.tagIds.length > 0) {
    const measured =
      f.colour.minShare !== null
        ? sql` OR EXISTS (SELECT 1 FROM file_colour_families fc
                           WHERE fc.file_id = ${file} AND fc.tag_id IN (${ids(f.colour.tagIds)})
                             AND fc.share >= ${f.colour.minShare})`
        : sql``;
    parts.push(sql`AND (${confirmedTag(file, f.colour.tagIds)}${measured})`);
  }
  return sql.join(parts, sql` `);
}
