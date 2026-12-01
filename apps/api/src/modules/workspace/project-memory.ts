import { stripPii } from '@tatva/ai';
import {
  PROJECT_MEMORY_CONTEXT,
  PROJECT_MEMORY_MAX,
  PROJECT_MEMORY_TEXT_MAX,
  type ProjectMemoryItem,
  type ProjectMemoryKind,
} from '@tatva/contracts';
import type { Sql, TransactionSql } from 'postgres';
import { iso } from '../ai/sql-values';
import { turnInjectionSuspected } from './workspace-turn';

/**
 * AI3-06: "What Tatva remembers" (`design_project_memory`, migration 0104). Plain functions over a
 * pool or a transaction, so the chat writes its row in the same transaction as its turns. A row is
 * approved only by a member action: their own "remember this" message or the list's add button.
 * The chat reads approved rows that were not removed.
 */

type Runner = Sql | TransactionSql;

interface MemoryRow {
  id: string;
  kind: string;
  text: string;
  source_turn_id: string | null;
  approved_by_member: boolean;
  created_at: Date | string;
}

const toItem = (r: MemoryRow): ProjectMemoryItem => ({
  id: r.id,
  kind: r.kind as ProjectMemoryKind,
  text: r.text,
  source_turn_id: r.source_turn_id,
  approved_by_member: r.approved_by_member,
  created_at: iso(r.created_at),
});

/** Code-owned copy the chat adds after it saves a line (no number, no em dash). */
export const MEMORY_SAVED_REPLY = 'Tatva AI will remember this for this project.';
export const MEMORY_FULL_REPLY =
  'Tatva AI already remembers as much as it can for this project. Remove a line from What Tatva remembers first.';

/**
 * "remember this: ...", "please remember that ...", "remember: ...", "yaad rakhna ..." at the start of
 * a message. The
 * words after it are the line; with none, the member's previous message is.
 */
const REMEMBER_RE =
  /^\s*(?:please\s+|pls\s+)?(?:remember\s+(?:this|that)\b|remember\s*:|yaad\s+rakh(?:na|o|iye)\b)\s*[:,.-]?\s*(.*)$/is;

export function rememberRequest(memberWords: string): { text: string | null } | null {
  const m = REMEMBER_RE.exec(memberWords);
  if (!m) return null;
  const rest = (m[1] ?? '').trim();
  return { text: rest ? rest : null };
}

/**
 * The line as stored: personal data stripped, no markup, cut to the column limit. Null when nothing
 * is left or the words try to steer Tatva AI (the line is replayed into every later prompt).
 */
export function cleanMemoryText(raw: string): string | null {
  const text = stripPii(raw)
    .text.replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PROJECT_MEMORY_TEXT_MAX);
  if (!text || turnInjectionSuspected(text)) return null;
  return text;
}

export async function listMemory(sql: Runner, projectId: string): Promise<ProjectMemoryItem[]> {
  const rows = await sql<MemoryRow[]>`
    SELECT id, kind, text, source_turn_id, approved_by_member, created_at
      FROM design_project_memory
     WHERE project_id = ${projectId} AND removed_at IS NULL
     ORDER BY created_at DESC, id DESC
     LIMIT ${PROJECT_MEMORY_MAX}`;
  return rows.map(toItem);
}

/** The approved lines the chat reads, newest first, as "kind: text". */
export async function approvedMemory(sql: Runner, projectId: string): Promise<string[]> {
  const rows = await sql<{ kind: string; text: string }[]>`
    SELECT kind, text FROM design_project_memory
     WHERE project_id = ${projectId} AND removed_at IS NULL AND approved_by_member
     ORDER BY created_at DESC, id DESC
     LIMIT ${PROJECT_MEMORY_CONTEXT}`;
  return rows.map((r) => `${r.kind}: ${r.text.slice(0, 200)}`);
}

/** Adds one line; 'full' when the project already keeps `PROJECT_MEMORY_MAX` lines. */
export async function addMemory(
  sql: Runner,
  row: {
    projectId: string;
    userId: string;
    kind: ProjectMemoryKind;
    text: string;
    sourceTurnId: string | null;
    approved: boolean;
  },
): Promise<ProjectMemoryItem | 'full'> {
  const [count] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM design_project_memory
     WHERE project_id = ${row.projectId} AND removed_at IS NULL`;
  if ((count?.n ?? 0) >= PROJECT_MEMORY_MAX) return 'full';
  const [saved] = await sql<MemoryRow[]>`
    INSERT INTO design_project_memory (project_id, user_id, kind, text, source_turn_id, approved_by_member)
    VALUES (${row.projectId}, ${row.userId}, ${row.kind}, ${row.text}, ${row.sourceTurnId}, ${row.approved})
    RETURNING id, kind, text, source_turn_id, approved_by_member, created_at`;
  return toItem(saved!);
}

/** Removes one line of this project; false when there is no such line. */
export async function removeMemory(
  sql: Runner,
  projectId: string,
  memoryId: string,
): Promise<boolean> {
  const rows = await sql`
    UPDATE design_project_memory SET removed_at = now()
     WHERE id = ${memoryId} AND project_id = ${projectId} AND removed_at IS NULL`;
  return rows.count > 0;
}
