import { Inject, Injectable } from '@nestjs/common';
import { BRIEF_ROOM_LABEL, type ConceptDesignReport, type RoomType } from '@tatva/contracts';
import { MATERIAL_CARDS, materialNote, paletteWhy, type NoteSection } from '@tatva/core';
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
    if (new RegExp(`\\b${card.name.toLowerCase()}\\b`).test(text)) return slug;
  }
  return null;
}

/**
 * T2-3: "Make the moodboard" from one workspace concept. Built from the stored design report
 * (AIA-5: palette, materials, lighting, proposed changes) and the design knowledge module (why the
 * palette works, material cards). No AI call, no price. The board is private, marked made with
 * AI, and opens composed (T2-2), never blank. The concept picture stays in the workspace: a board
 * item for a private AI image needs a phone change (T2-3b).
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
    return this.boards.createFromAiMoodboard(
      actor,
      {
        name: boardName(roomType, report),
        room_type: roomType,
        colours: report.palette.map((c) => ({
          hex: c.hex.toLowerCase(),
          name: c.name.slice(0, 40),
        })),
        notes: notesFor(report),
        source_run_id: outputId,
      },
      key,
    );
  }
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
  if (report.palette.length > 0)
    notes.push({ text: paletteWhy(report.palette), section: 'palette' });
  const seen = new Set<string>();
  for (const m of report.materials.slice(0, 5)) {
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
  const changes = report.changes.map((c) => c.text);
  const head = `${report.summary}`;
  notes.push({
    text: (changes.length ? `${head} Changes: ${changes.join('; ')}.` : head).slice(0, 500),
    section: 'direction',
  });
  return notes;
}
