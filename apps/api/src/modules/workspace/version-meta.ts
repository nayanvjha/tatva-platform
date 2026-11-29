import { VERSION_SUMMARY_MAX, type RedesignVersion } from '@tatva/contracts';
import type { Sql } from 'postgres';

/**
 * G-12 gap: the history line of each workspace version. Built from what is already stored, never
 * invented: the member's words (a region edit's `workspace_edits.instruction`, else the spec's
 * `prompt_text`, else the run's `params.instruction` for the G-11 tools) and the model of the run
 * that made it (`ai_runs.model_id`, `provider`). An original photo and a copy get neither.
 */

/** Whitespace collapsed; cut at a word near `max` characters with an ellipsis; null when empty. */
export function summariseInstruction(text: unknown, max = VERSION_SUMMARY_MAX): string | null {
  if (typeof text !== 'string') return null;
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length === 0) return null;
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  // Cut at the last word break when it keeps most of the line; a long single word is cut as is.
  const head = (space >= max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?-]+$/, '');
  return `${head}…`;
}

export interface VersionMeta {
  instruction_summary: string | null;
  model: { provider: string | null; model_id: string } | null;
}

interface MetaRow {
  id: string;
  kind: string;
  made_with_ai: boolean;
  provider: string | null;
  model_id: string | null;
  edit_instruction: string | null;
  prompt_text: string | null;
  run_instruction: string | null;
}

/** One query for every version of `projectId` (the caller has checked the owner). */
export async function versionMeta(sql: Sql, projectId: string): Promise<Map<string, VersionMeta>> {
  const rows = await sql<MetaRow[]>`
    SELECT v.id, v.kind, v.made_with_ai, r.provider, r.model_id,
           (SELECT e.instruction FROM workspace_edits e
             WHERE e.project_id = v.project_id
               AND (e.id = v.edit_id OR (v.edit_id IS NULL AND e.result_version_id = v.id))
             ORDER BY (e.id = v.edit_id) DESC NULLS LAST LIMIT 1) AS edit_instruction,
           s.spec ->> 'prompt_text' AS prompt_text,
           r.params ->> 'instruction' AS run_instruction
      FROM redesign_versions v
      LEFT JOIN ai_runs r ON r.id = v.run_id
      LEFT JOIN workspace_specs s ON s.id = coalesce(v.spec_id, r.spec_id)
     WHERE v.project_id = ${projectId}`;
  const out = new Map<string, VersionMeta>();
  for (const r of rows) {
    if (r.kind === 'original' || r.kind === 'copy') {
      out.set(r.id, { instruction_summary: null, model: null });
      continue;
    }
    const words =
      summariseInstruction(r.edit_instruction) ??
      summariseInstruction(r.prompt_text) ??
      summariseInstruction(r.run_instruction);
    out.set(r.id, {
      instruction_summary: words,
      model:
        r.made_with_ai && r.model_id
          ? {
              provider: r.provider ? r.provider.slice(0, 80) : null,
              model_id: r.model_id.slice(0, 160),
            }
          : null,
    });
  }
  return out;
}

/** The timeline items with their history line (a version the query did not see is unchanged). */
export function withMeta(
  versions: readonly RedesignVersion[],
  meta: Map<string, VersionMeta>,
): RedesignVersion[] {
  return versions.map((v) => {
    const m = meta.get(v.id);
    return m ? { ...v, instruction_summary: m.instruction_summary, model: m.model } : v;
  });
}
