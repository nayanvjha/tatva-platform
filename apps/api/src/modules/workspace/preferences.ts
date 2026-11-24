import {
  EMPTY_PREFERENCES,
  GenerationSpec,
  WorkspacePreferences,
  toRoomType,
  type RoomType,
  type SpecPreferences,
  type WorkspaceRoomType,
  type WorkspaceVastu,
} from '@tatva/contracts';
import { VASTU_GUIDANCE_LINE, VASTU_PREFERENCES } from '@tatva/design';
import type { Sql, TransactionSql } from 'postgres';

/**
 * ARD 07 (task 12): per-project preference memory in `workspace_settings.preferences`. Keeping a
 * concept adds its style (most recent first, at most five) and its top two materials; "Wrong style"
 * feedback adds a disliked style. Per-user memory is not built (it would need consent wording).
 */

const front = <T>(list: readonly T[], items: readonly T[], max: number) =>
  [...items, ...list.filter((x) => !items.includes(x))].slice(0, max);

const now = () => new Date().toISOString();

export function learnKeep(
  p: SpecPreferences,
  styleSlug: string | null,
  materials: readonly string[],
): WorkspacePreferences {
  return {
    ...p,
    liked_styles: styleSlug ? front(p.liked_styles, [styleSlug], 5) : p.liked_styles,
    disliked_styles: p.disliked_styles.filter((s) => s !== styleSlug),
    liked_materials: front(p.liked_materials, materials.slice(0, 2), 8),
    avoid_materials: p.avoid_materials.filter((m) => !materials.slice(0, 2).includes(m)),
    updated_at: now(),
  };
}

export function learnDislike(p: SpecPreferences, styleSlug: string): WorkspacePreferences {
  return {
    ...p,
    liked_styles: p.liked_styles.filter((s) => s !== styleSlug),
    disliked_styles: front(p.disliked_styles, [styleSlug], 5),
    updated_at: now(),
  };
}

/** The stored preferences of a settings object (empty when absent or unreadable). */
export function storedPreferences(settings: unknown): SpecPreferences {
  const raw = (settings as { preferences?: unknown } | null)?.preferences;
  const parsed = WorkspacePreferences.safeParse(raw);
  if (!parsed.success) return { ...EMPTY_PREFERENCES };
  const { updated_at: _at, ...rest } = parsed.data;
  return rest;
}

const json = (v: unknown): unknown => (typeof v === 'string' ? JSON.parse(v) : v);

/** The concept an output belongs to: its project, style slug and materials (from the run's spec). */
async function conceptOf(tx: Sql | TransactionSql, outputId: string) {
  const [row] = await tx<{ project_id: string | null; variant_index: number; spec: unknown }[]>`
    SELECT rr.project_id, o.variant_index, s.spec
      FROM ai_run_outputs o
      JOIN ai_runs a ON a.id = o.run_id
      LEFT JOIN room_redesigns rr ON rr.run_id = o.run_id
      LEFT JOIN workspace_specs s ON s.id = a.spec_id
     WHERE o.id = ${outputId}`;
  if (!row?.project_id) return null;
  const spec = GenerationSpec.safeParse(json(row.spec));
  if (!spec.success) return null;
  const d = spec.data.directions[Number(row.variant_index)];
  return {
    projectId: row.project_id,
    slug: d?.style_slug ?? spec.data.style_slug ?? null,
    materials: d?.materials ?? [],
  };
}

async function update(
  tx: Sql | TransactionSql,
  projectId: string,
  change: (p: SpecPreferences) => WorkspacePreferences,
) {
  const [row] = await tx<{ workspace_settings: unknown }[]>`
    SELECT workspace_settings FROM design_projects WHERE id = ${projectId} AND kind = 'workspace' FOR UPDATE`;
  if (!row) return;
  const next = change(storedPreferences(json(row.workspace_settings)));
  await tx`
    UPDATE design_projects
       SET workspace_settings = coalesce(workspace_settings, '{}'::jsonb)
             || jsonb_build_object('preferences', ${JSON.stringify(next)}::jsonb)
     WHERE id = ${projectId}`;
}

/** Keep: in the same transaction as the keep itself. */
export async function rememberKeep(tx: TransactionSql, outputId: string): Promise<void> {
  const c = await conceptOf(tx, outputId);
  if (!c) return;
  if (!c.slug && c.materials.length === 0) return;
  await update(tx, c.projectId, (p) => learnKeep(p, c.slug, c.materials));
}

/** "Wrong style" feedback: in the same transaction as the feedback update. */
export async function rememberWrongStyle(tx: TransactionSql, outputId: string): Promise<void> {
  const c = await conceptOf(tx, outputId);
  if (!c?.slug) return;
  const slug = c.slug;
  await update(tx, c.projectId, (p) => learnDislike(p, slug));
}

export const VASTU_PHOTO_LINE =
  'Tatva cannot tell directions from a photo, so this is not checked.';

/**
 * ARD 07 (task 13): the optional Vastu panel. Entries of `VASTU_PREFERENCES` for this room (Auto:
 * the reading's guess) as "Commonly cited in Vastu: <text>.", then the photo line. Never part of
 * an image instruction; never moves walls or openings.
 */
export function vastuPanel(roomType: WorkspaceRoomType, guess: RoomType | null): WorkspaceVastu {
  const room: RoomType | null = roomType === 'auto' ? guess : toRoomType(roomType);
  const lines = room
    ? VASTU_PREFERENCES.filter((v) => (v.types as readonly string[]).includes(room)).map(
        (v) => `Commonly cited in Vastu: ${v.text}.`,
      )
    : [];
  return { lines: lines.length ? [...lines, VASTU_PHOTO_LINE] : [], footer: VASTU_GUIDANCE_LINE };
}
