import { Inject, Injectable } from '@nestjs/common';
import { BRIEF_ROOM_LABEL, type ConceptDesignReport, type RoomType } from '@tatva/contracts';
import { hexToLab, MATERIAL_CARDS, materialNote, paletteWhy, type NoteSection } from '@tatva/core';
import { type DbHandle } from '@tatva/db';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { BoardsService } from '../boards/boards.service';
import { ownProject } from './workspace-sql';
import { WorkspaceService } from './workspace.service';

const NAME_MAX = 60;

/** The first material card whose name appears in a report line ("Light oak storage" -> oak). */
function cardFor(line: string): string | null {
  const text = line.toLowerCase();
  for (const [slug, card] of Object.entries(MATERIAL_CARDS)) {
    if (new RegExp(`\\b(${card.name.toLowerCase()}|${slug})\\b`).test(text)) return slug;
  }
  return null;
}

/**
 * T2-3: "Make the moodboard" from one workspace concept. Built from the stored design report
 * (AIA-5: palette, materials, lighting, proposed changes) and the design knowledge module (why the
 * palette works, material cards). No AI call, no price. The board is private, marked made with
 * AI, and opens composed (T2-2), never blank. T2-3b: the concept's Tatva AI picture is the board's first
 * item (`ai_design`), the hero of the page under the title; it stays private (the owner loads it
 * through `GET /boards/{id}/ai-pictures` and the picture link; a share shows "Private picture").
 */
@Injectable()
export class WorkspaceMoodboardService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly workspace: WorkspaceService,
    private readonly boards: BoardsService,
  ) {}

  async create(
    actor: UserActor,
    projectId: string,
    outputId: string,
    key: string | undefined,
  ): Promise<{ status: number; body: { board_id: string }; replayed: boolean }> {
    const report = await this.workspace.conceptReport(actor, projectId, outputId);
    const project = await ownProject(this.db.sql, actor.userId, projectId);
    if (!project) throw new ApiError('NOT_FOUND');
    const roomType = (
      project.room_type in BRIEF_ROOM_LABEL ? project.room_type : null
    ) as RoomType | null;
    // T2-3b: the concept's own picture, when it is still there (the run is live, the file is the
    // caller's, not deleted and not held by moderation, D-ARD-20). `conceptReport` above already proved the output is the caller's.
    const [pic] = await this.db.sql<{ width: number | null; height: number | null }[]>`
      SELECT coalesce((f.variants_meta->'display'->>'w')::int, f.width) AS width,
             coalesce((f.variants_meta->'display'->>'h')::int, f.height) AS height
        FROM ai_run_outputs o
        JOIN ai_runs a ON a.id = o.run_id AND a.deleted_at IS NULL AND a.user_id = ${actor.userId}
        JOIN files f ON f.id = o.file_id AND f.deleted_at IS NULL AND f.owner_user_id = ${actor.userId}
                    AND f.moderation_status::text NOT IN ('flagged', 'removed')
       WHERE o.id = ${outputId}`;
    return this.boards.createFromAiMoodboard(
      actor,
      {
        name: boardName(roomType, report),
        room_type: roomType,
        colours: swatchNames(report.palette),
        notes: notesFor(report),
        source_run_id: outputId,
        picture: pic
          ? { output_id: outputId, width: pic.width ?? null, height: pic.height ?? null }
          : null,
      },
      key,
    );
  }
}

/**
 * Swatch names: capitalised, and a repeated name ("white", "white") told apart as lighter or
 * deeper than the first, so the board and the palette note never say the same name twice.
 */
export function swatchNames(palette: readonly { hex: string; name: string }[]) {
  const seen = new Map<string, number>();
  return palette.map((c) => {
    const hex = c.hex.toLowerCase();
    const base = c.name.trim().charAt(0).toUpperCase() + c.name.trim().slice(1);
    const key = base.toLowerCase();
    const L = hexToLab(hex)[0];
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, L);
      return { hex, name: base.slice(0, 40) };
    }
    return { hex, name: `${base} (${L > first ? 'lighter' : 'deeper'})`.slice(0, 40) };
  });
}

export function boardName(roomType: RoomType | null, report: ConceptDesignReport): string {
  const room = roomType ? BRIEF_ROOM_LABEL[roomType] : 'Room';
  const style = report.style_name ?? report.concept_label;
  const name = style ? `${room} moodboard: ${style}` : `${room} moodboard`;
  return name.length <= NAME_MAX ? name : `${room} moodboard`.slice(0, NAME_MAX);
}

/** Notes in board order with their sections; each within the 500-character note limit. */
export function notesFor(report: ConceptDesignReport): { text: string; section: NoteSection }[] {
  const notes: { text: string; section: NoteSection }[] = [];
  // The summary and the first three changes; the full list stays in Design details.
  const changes = report.changes
    .slice(0, 3)
    .map((c) => c.text.replace(/\s*\(#[0-9a-f]{6}\)/gi, ''));
  const head = report.summary;
  notes.push({
    text: (changes.length ? `${head} Main changes: ${changes.join('; ')}.` : head).slice(0, 360),
    section: 'other',
  });
  if (report.palette.length > 0)
    notes.push({ text: paletteWhy(swatchNames(report.palette)), section: 'palette' });
  const seen = new Set<string>();
  for (const m of report.materials.slice(0, 4)) {
    const slug = cardFor(m.text);
    if (slug && seen.has(slug)) continue;
    if (slug) seen.add(slug);
    const card = slug ? materialNote(slug, m.text) : null;
    // The concept's own line first when it says more than the name, then the card.
    const same =
      slug !== null && m.text.trim().toLowerCase() === MATERIAL_CARDS[slug]!.name.toLowerCase();
    const text = card ? (same ? card : `${m.text}. ${card}`) : m.text;
    notes.push({ text: text.slice(0, 500), section: 'material' });
  }
  const light = [
    report.lighting.ambient.length ? `Ambient: ${report.lighting.ambient.join('; ')}.` : null,
    report.lighting.task.length ? `Task: ${report.lighting.task.join('; ')}.` : null,
    report.lighting.accent.length ? `Accent: ${report.lighting.accent.join('; ')}.` : null,
  ].filter(Boolean);
  if (light.length)
    notes.push({
      text: `Lighting in layers. ${light.join(' ')}`.slice(0, 500),
      section: 'direction',
    });
  return notes;
}
