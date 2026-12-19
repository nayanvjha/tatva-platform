import {
  MoodboardFromBoardResult,
  MoodboardList,
  type CanvasDocument,
  type MoodboardBoardStub,
  type MoodboardPreview,
} from '@tatva/contracts';
import { api } from './api';
import { readCache, writeCache } from './offline-cache';

/**
 * MB-01 (`mvx_moodboard_entry`): one Moodboard list. A moodboard is a canvas document; an old board
 * that has not been opened as one yet is a stub until its first open, when the server makes it once.
 */
const S = 'B-04' as const;
const CACHE_KEY = 'moodboards-v1';

export const moodboardsApi = {
  list: () =>
    api.request('/canvas/documents?include=boards', { schema: MoodboardList, screenId: S }),
  /** Idempotent on the server (`source_board_id` is unique): a retry answers the same document. */
  fromBoard: (boardId: string) =>
    api.request('/canvas/documents/from-board', {
      method: 'POST',
      body: { board_id: boardId },
      schema: MoodboardFromBoardResult,
      screenId: S,
    }),
};

/** The list, written for offline reading on every good answer; offline it answers the last copy. */
export async function loadMoodboards(offline: boolean): Promise<{
  list: MoodboardList;
  cachedAt: string | null;
}> {
  if (!offline) {
    try {
      const list = await moodboardsApi.list();
      writeCache(CACHE_KEY, list);
      return { list, cachedAt: null };
    } catch (e) {
      const copy = await readCache(CACHE_KEY, MoodboardList);
      if (copy) return { list: copy.value, cachedAt: copy.savedAt };
      throw e;
    }
  }
  const copy = await readCache(CACHE_KEY, MoodboardList);
  if (!copy) throw new Error('offline');
  return { list: copy.value, cachedAt: copy.savedAt };
}

export type MoodboardFilter = 'all' | 'project' | 'shared';

export type MoodboardCard =
  | {
      kind: 'document';
      key: string;
      id: string;
      title: string;
      projectId: string | null;
      count: number;
      updatedAt: string;
      shared: boolean;
      preview: MoodboardPreview | null;
    }
  | {
      kind: 'board';
      key: string;
      boardId: string;
      title: string;
      room: MoodboardBoardStub['room_type'];
      count: number;
      updatedAt: string;
    };

/**
 * Documents and stubs as one card type, newest first. "This project" keeps the project's documents;
 * "Shared with me" keeps documents the member does not own. Stubs are the member's own boards with
 * no project, so they show under "All" only.
 */
export function moodboardCards(
  list: MoodboardList,
  filter: MoodboardFilter = 'all',
  projectId: string | null = null,
): MoodboardCard[] {
  const previews = new Map((list.previews ?? []).map((p) => [p.document_id, p]));
  const docs = list.data
    .filter((d: CanvasDocument) =>
      filter === 'project'
        ? projectId !== null && d.project_id === projectId
        : filter === 'shared'
          ? d.role !== 'owner'
          : true,
    )
    .map((d): MoodboardCard => ({
      kind: 'document',
      key: `d:${d.id}`,
      id: d.id,
      title: d.title,
      projectId: d.project_id,
      count: d.element_count,
      updatedAt: d.updated_at,
      shared: d.role !== 'owner',
      preview: previews.get(d.id) ?? null,
    }));
  const stubs =
    filter === 'all'
      ? (list.board_stubs ?? []).map((b): MoodboardCard => ({
          kind: 'board',
          key: `b:${b.board_id}`,
          boardId: b.board_id,
          title: b.title,
          room: b.room_type,
          count: b.item_count,
          updatedAt: b.updated_at,
        }))
      : [];
  return [...docs, ...stubs].sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.key.localeCompare(b.key),
  );
}

/** "Edited just now", "Edited 5 minutes ago", "Edited 2 days ago", "Edited on 3 Dec". */
export function editedAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'Edited just now';
  const m = Math.round(s / 60);
  if (m < 60) return `Edited ${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `Edited ${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `Edited ${d} day${d === 1 ? '' : 's'} ago`;
  const date = new Date(iso);
  const month = date.toLocaleString('en-IN', { month: 'short' });
  return `Edited on ${date.getDate()} ${month}`;
}
