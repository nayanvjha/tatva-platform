import { StudioFacetsSetting } from '@tatva/contracts';
import { colourFamilyShares, type ColourFamily, type Lab } from '@tatva/core';
import type { Sql } from 'postgres';

/**
 * J-38 `studio-colour-families` (Track C Part 4, TC4.4; D-TC-69; hourly). For the files of published
 * Studio designs (idea photos through `ideas_eligible.file_id`, library designs through
 * `studio_designs.file_id`) whose `file_features` changed after their newest measured row, or that
 * have none, it gives each dominant colour's weight to its nearest active colour family (CIELAB,
 * `packages/core/src/colour.ts`), keeps families at or above `studio.facets.colour_min_share`, and
 * replaces that file's rows. Rows of a colour family that is no longer active are removed first.
 * Runs whatever the facet switch says, so the table is ready when it is switched on. A file with no
 * family above the floor keeps no rows and is measured again next run (pure arithmetic, no I/O).
 */
export const STUDIO_COLOUR_FAMILIES_JOB = 'studio-colour-families';

/** Files per batch (PROPOSED); the run walks every due file in batches. */
const BATCH = 500;

interface Family extends ColourFamily {
  id: string;
}

export async function runStudioColourFamilies(
  sql: Sql,
  batch = BATCH,
): Promise<{ files: number; rows: number; retired: number }> {
  const [setting] = await sql<{ value: unknown }[]>`
    SELECT value FROM settings WHERE key = 'studio.facets'`;
  const minShare = StudioFacetsSetting.parse(setting?.value).colour_min_share;
  const retired = await sql`
    DELETE FROM file_colour_families fc USING tags t
     WHERE t.id = fc.tag_id AND (t.status <> 'active' OR t.kind <> 'colour_family')`;
  const familyRows = await sql<{ id: string; name: string; lab: unknown }[]>`
    SELECT id::text AS id, name, meta -> 'lab_centroid' AS lab FROM tags
     WHERE kind = 'colour_family' AND status = 'active'`;
  const families: Family[] = familyRows.flatMap((f) =>
    Array.isArray(f.lab) && f.lab.length === 3 && f.lab.every((v) => typeof v === 'number')
      ? [{ id: f.id, name: f.name, lab: f.lab as Lab }]
      : [],
  );

  let files = 0;
  let rows = 0;
  let after = '00000000-0000-0000-0000-000000000000';
  for (;;) {
    const due = await sql<{ file_id: string; colours: { hex: string; weight: number }[] }[]>`
      WITH published AS (
        SELECT ei.file_id FROM studio_designs d
          JOIN ideas_eligible ei ON ei.idea_id = d.portfolio_image_id
         WHERE d.status = 'published' AND d.source_kind = 'idea' AND d.published_at IS NOT NULL
        UNION
        SELECT d.file_id FROM studio_designs d
         WHERE d.status = 'published' AND d.source_kind = 'licensed' AND d.published_at IS NOT NULL
           AND d.file_id IS NOT NULL
      )
      SELECT ff.file_id::text AS file_id, ff.dominant_colours AS colours
        FROM published p JOIN file_features ff ON ff.file_id = p.file_id
       WHERE ff.file_id > ${after}::uuid
         AND NOT EXISTS (SELECT 1 FROM file_colour_families fc
                          WHERE fc.file_id = ff.file_id AND fc.computed_at >= ff.updated_at)
       ORDER BY ff.file_id
       LIMIT ${batch}`;
    if (due.length === 0) break;
    const values = due.flatMap((f) =>
      colourFamilyShares(Array.isArray(f.colours) ? f.colours : [], families, minShare).map(
        (s) => ({ file_id: f.file_id, tag_id: s.family.id, share: s.share }),
      ),
    );
    await sql.begin(async (tx) => {
      await tx`DELETE FROM file_colour_families WHERE file_id = ANY(${due.map((f) => f.file_id)}::uuid[])`;
      if (values.length > 0) {
        await tx`
          INSERT INTO file_colour_families (file_id, tag_id, share)
          SELECT file_id, tag_id, share
            FROM unnest(${values.map((v) => v.file_id)}::uuid[], ${values.map((v) => v.tag_id)}::uuid[],
                        ${values.map((v) => v.share)}::real[]) AS x(file_id, tag_id, share)`;
      }
    });
    files += due.length;
    rows += values.length;
    after = due.at(-1)!.file_id;
    if (due.length < batch) break;
  }
  return { files, rows, retired: retired.count };
}
