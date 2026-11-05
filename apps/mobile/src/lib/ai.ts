import {
  AI_TERMINAL_STATUSES,
  AiRun,
  AiRunList,
  AiRunOutput,
  AiStatus,
  ConsentResult,
  Message,
  RoomPhotoCheck,
  SavedMoodboardBoard,
  type CreateDesignBrief,
  type CreateMoodboard,
  type PatchDesignBrief,
  type SwapMoodboardItem,
  type PatchRoomAnalysis,
  type AiCapability,
  type AiRunStatus,
  type AiRunsQuery,
  type AiRunSummary,
  type ReportAiOutput,
  type SaveAiOutputToBoard,
  type ShareAiOutput,
  type UpdateAiRunOutput,
} from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { api, ApiError } from './api';
import { readCache, writeCache } from './offline-cache';

/**
 * The app's AI data layer (MB-8 T17): the Batch A24 routes under `/ai` (prompt 09 section 8.4) and
 * the AI processing consent, which is the `ai_processing` purpose on its own notice through the
 * existing `/me/consents` flow (D-MB8-04). Every A24 route except `GET /ai/status` answers 503
 * `AI_DISABLED` while `features.ai` is off; the app never calls them then, because the `ai` route
 * group is not registered (AC-1). Batch A25 (TB-2): the room photo check, the room reading and its
 * corrections, for AI-02 and AI-03.
 */

const NoContent = z.undefined();
const enc = encodeURIComponent;

/** POST /ai/runs/:id/report answers with the report it filed (P10 model); only the id matters here. */
const ReportFiled = z.object({ id: z.string() }).loose();
const BoardSaved = z.object({ board_id: z.string(), item_id: z.string() }).strict();

export const AI_RUNS_CACHE = 'ai:runs';

/** The `ai_processing` purpose on the AI notice (D-MB8-04). */
export const AI_PURPOSE = 'ai_processing';

const reportKeys = new IdempotencyKeys();
const consentKeys = new IdempotencyKeys();
const roomKeys = new IdempotencyKeys();
const briefKeys = new IdempotencyKeys();

function runsPath(q: AiRunsQuery = {}): string {
  const params: string[] = [`limit=${q.limit ?? 50}`];
  if (q.capability) params.push(`capability=${enc(q.capability)}`);
  if (q.kept) params.push(`kept=${q.kept}`);
  if (q.cursor) params.push(`cursor=${enc(q.cursor)}`);
  return `/ai/runs?${params.join('&')}`;
}

export const aiApi = {
  /** Always answers, with `enabled: false` while the flag is off (21/08 C.3). */
  status: () => api.request('/ai/status', { schema: AiStatus, screenId: 'AI-01' }),
  runs: (q: AiRunsQuery = {}) => api.request(runsPath(q), { schema: AiRunList, screenId: 'AI-10' }),
  run: (id: string) => api.request(`/ai/runs/${enc(id)}`, { schema: AiRun }),
  /** 202 while queued, running or partial; 409 once finished. */
  cancel: (id: string) =>
    api.request(`/ai/runs/${enc(id)}/cancel`, { method: 'POST', schema: NoContent }),
  remove: (id: string) =>
    api.request(`/ai/runs/${enc(id)}`, { method: 'DELETE', schema: NoContent, screenId: 'AI-10' }),
  updateOutput: (id: string, outputId: string, body: UpdateAiRunOutput) =>
    api.request(`/ai/runs/${enc(id)}/outputs/${enc(outputId)}`, {
      method: 'PATCH',
      body,
      schema: AiRunOutput,
      screenId: 'AI-10',
    }),
  report: async (id: string, body: ReportAiOutput) => {
    const action = `ai-report:${id}:${body.output_id}`;
    const filed = await api.request(`/ai/runs/${enc(id)}/report`, {
      method: 'POST',
      body,
      schema: ReportFiled,
      idempotencyKey: reportKeys.keyFor(action),
    });
    reportKeys.release(action);
    markAiRunReported(id);
    return filed;
  },
  saveToBoard: (id: string, body: SaveAiOutputToBoard) =>
    api.request(`/ai/runs/${enc(id)}/save-to-board`, {
      method: 'POST',
      body,
      schema: BoardSaved,
    }),
  /** AI-02: the photo check on an uploaded `ai_input` photo (200 ok or warn; 422 refusals). */
  checkRoomPhoto: (fileId: string) =>
    api.request('/ai/room-photos', {
      method: 'POST',
      body: { file_id: fileId },
      schema: RoomPhotoCheck,
      idempotencyKey: roomKeys.keyFor(`room-photo:${fileId}`),
      screenId: 'AI-02',
    }),
  /** AI-02: starts the reading; 202 with the queued run. */
  readRoom: async (fileId: string, acceptWarnings: boolean) => {
    const action = `room-analysis:${fileId}:${acceptWarnings}`;
    const run = await api.request('/ai/room-analysis', {
      method: 'POST',
      body: { file_id: fileId, ...(acceptWarnings ? { accept_warnings: true } : {}) },
      schema: AiRun,
      idempotencyKey: roomKeys.keyFor(action),
      screenId: 'AI-02',
    });
    roomKeys.release(action);
    return run;
  },
  /** AI-02 "Stop uploading": the half-made file record goes at once (J-15 would purge it later). */
  removeFile: (id: string) =>
    api.request(`/files/${enc(id)}`, { method: 'DELETE', schema: NoContent, screenId: 'AI-02' }),
  /** AI-03: whether the room photo still exists (404 once deleted: "Photo deleted"). */
  fileGone: async (id: string) => {
    try {
      await api.request(`/files/${enc(id)}/status`, { schema: z.unknown(), screenId: 'AI-03' });
      return false;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return true;
      throw err;
    }
  },
  /** AI-03: the person's corrections, kept in `output.user_edits`. */
  correctRoom: (runId: string, body: PatchRoomAnalysis) =>
    api.request(`/ai/room-analysis/${enc(runId)}`, {
      method: 'PATCH',
      body,
      schema: AiRun,
      screenId: 'AI-03',
    }),
  /**
   * TB-3: posts a done brief into a conversation as a `brief` card (201, the message). Any other run
   * still answers 503 `AI_DISABLED` until TB-5 (D-MB8-10).
   */
  share: async (id: string, body: ShareAiOutput) => {
    const action = `share:${id}:${body.conversation_id}`;
    const message = await api.request(`/ai/runs/${enc(id)}/share`, {
      method: 'POST',
      body,
      schema: Message,
      idempotencyKey: briefKeys.keyFor(action),
      screenId: 'AI-05',
    });
    briefKeys.release(action);
    return message;
  },
  /** AI-05: the answers become a brief (202 with the queued run). No budget question (D-TB-24). */
  createBrief: async (body: CreateDesignBrief) => {
    const action = `brief:${JSON.stringify(body)}`;
    const run = await api.request('/ai/briefs', {
      method: 'POST',
      body,
      schema: AiRun,
      idempotencyKey: briefKeys.keyFor(action),
      screenId: 'AI-05',
    });
    briefKeys.release(action);
    return run;
  },
  /** AI-05: an edit of the latest version; `new_version` after a send (D-TB-25). */
  editBrief: (runId: string, body: PatchDesignBrief) =>
    api.request(`/ai/briefs/${enc(runId)}`, {
      method: 'PATCH',
      body,
      schema: AiRun,
      screenId: 'AI-05',
    }),
  /** AI-06: a moodboard from one brief or one room reading (202 with the queued run). */
  createMoodboard: async (body: CreateMoodboard) => {
    const action = `moodboard:${JSON.stringify(body)}`;
    const run = await api.request('/ai/moodboards', {
      method: 'POST',
      body,
      schema: AiRun,
      idempotencyKey: briefKeys.keyFor(action),
      screenId: 'AI-06',
    });
    briefKeys.release(action);
    return run;
  },
  /** AI-06: one replacement in one facet, a child run that counts as a use. */
  swapMoodboardItem: async (runId: string, body: SwapMoodboardItem) => {
    const action = `swap:${runId}:${body.facet}:${body.index}`;
    const run = await api.request(`/ai/moodboards/${enc(runId)}/swap`, {
      method: 'POST',
      body,
      schema: AiRun,
      idempotencyKey: briefKeys.keyFor(action),
      screenId: 'AI-06',
    });
    briefKeys.release(action);
    return run;
  },
  /** AI-06 "Save as board": a private board marked Made with AI (201 `{board_id}`). */
  saveMoodboardAsBoard: async (runId: string, name?: string) => {
    const action = `save-board:${runId}`;
    const saved = await api.request(`/ai/moodboards/${enc(runId)}/save-as-board`, {
      method: 'POST',
      body: name ? { name } : {},
      schema: SavedMoodboardBoard,
      idempotencyKey: briefKeys.keyFor(action),
      screenId: 'AI-06',
    });
    briefKeys.release(action);
    return saved;
  },
};

/** Gives or withdraws the AI processing consent on the notice `GET /ai/status` names. */
export async function setAiConsent(action: 'given' | 'withdrawn', noticeId: string) {
  const key = `ai-consent:${action}`;
  const result = await api.request('/me/consents', {
    method: 'POST',
    body: { action, consents: [{ notice_id: noticeId, purposes: [AI_PURPOSE] }] },
    idempotencyKey: consentKeys.keyFor(key),
    schema: ConsentResult,
  });
  consentKeys.release(key);
  return result;
}

// ---------------------------------------------------------------------------------------------
// Keep and discard (AI-10)

/** Keeps every output of a run (AI-10 "Keep" keeps the item; the result screens pick variants). */
export async function keepRun(id: string): Promise<void> {
  const run = await aiApi.run(id);
  await Promise.all(
    run.outputs.filter((o) => !o.kept).map((o) => aiApi.updateOutput(id, o.id, { kept: true })),
  );
}

// ---------------------------------------------------------------------------------------------
// Reported items ("Under review", prompt 68.1 edge case)

/**
 * `AiRunSummary` carries no moderation state yet, so the app marks the runs it reported in this
 * session as "Under review" until the API says more.
 */
const reported = new Set<string>();
export function markAiRunReported(id: string): void {
  reported.add(id);
}
export function isAiRunReported(id: string): boolean {
  return reported.has(id);
}
/** Tests only. */
export function resetAiReported(): void {
  reported.clear();
}

// ---------------------------------------------------------------------------------------------
// History list with the offline copy

export type RunsLoad =
  | { kind: 'loading' }
  | { kind: 'ready'; runs: AiRunSummary[]; cached: false }
  | { kind: 'ready'; runs: AiRunSummary[]; cached: true; savedAt: string }
  | { kind: 'failed' };

/** Reads the first page; a failed read falls back to the copy from the last good read. */
export async function loadAiRuns(now = Date.now()): Promise<RunsLoad> {
  try {
    const list = await aiApi.runs();
    writeCache(AI_RUNS_CACHE, list);
    return { kind: 'ready', runs: list.data, cached: false };
  } catch {
    const copy = await readCache(AI_RUNS_CACHE, AiRunList, now);
    if (copy) return { kind: 'ready', runs: copy.value.data, cached: true, savedAt: copy.savedAt };
    return { kind: 'failed' };
  }
}

/** `GET /ai/status` for a screen: null while loading or when it cannot be read. */
export function useAiStatus(): {
  status: AiStatus | null;
  failed: boolean;
  reload: () => void;
  setStatus: (s: AiStatus) => void;
} {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    aiApi
      .status()
      .then((s) => {
        if (!active) return;
        setStatus(s);
        setFailed(false);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [attempt]);
  const reload = useCallback(() => setAttempt((a) => a + 1), []);
  return { status, failed, reload, setStatus };
}

// ---------------------------------------------------------------------------------------------
// Names

/** Image capabilities show as tiles with the corner AITag; the rest are document rows. */
export const IMAGE_CAPABILITIES: readonly AiCapability[] = ['room_redesign', 'moodboard'];

export function isTerminalShown(run: AiRunSummary): boolean {
  return run.status === 'done' || run.status === 'partial';
}

/** Discard waits this long for "Undo" before the run is removed from the server (prompt 68.1). */
export const AI_UNDO_MS = 4_000;

/** Rewrites the offline copy after a change, so an offline read matches what the screen showed. */
export function rememberAiRuns(runs: AiRunSummary[]): void {
  writeCache(AI_RUNS_CACHE, { data: runs, next_cursor: null });
}

/** The offline copy of one room reading (AI-03 "Offline, cached"). */
export const roomRunCacheKey = (id: string) => `ai:room:${id}`;

/** "Test answer" shows while every region is the fake adapter's `local` (D-TB-17). */
export function isTestAnswer(status: AiStatus | null): boolean {
  const r = status?.data_processing_regions ?? [];
  return r.length === 1 && r[0] === 'local';
}

/** How often a screen re-reads a run that is still working (as AI-03). */
export const RUN_POLL_MS = 2_000;

export type RunLoad =
  { k: 'loading' } | { k: 'ready'; run: AiRun; working: boolean } | { k: 'failed' };

/**
 * One run for a screen (TB-3: AI-05 brief, AI-06 moodboard): re-reads it every 2 s until it ends,
 * then stops. `setRun` takes the answer of an edit so the screen shows it at once.
 */
export function useAiRun(id: string | null): {
  load: RunLoad;
  setRun: (run: AiRun) => void;
  reload: () => void;
} {
  const [load, setLoad] = useState<RunLoad>({ k: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!id) return;
    let active = true;
    const ended = (r: AiRun) => (AI_TERMINAL_STATUSES as readonly AiRunStatus[]).includes(r.status);
    void (async () => {
      try {
        let run = await aiApi.run(id);
        while (active && !ended(run)) {
          setLoad({ k: 'ready', run, working: true });
          await new Promise((r) => setTimeout(r, RUN_POLL_MS));
          if (!active) return;
          run = await aiApi.run(id);
        }
        if (active) setLoad({ k: 'ready', run, working: false });
      } catch {
        if (active) setLoad({ k: 'failed' });
      }
    })();
    return () => {
      active = false;
    };
  }, [id, attempt]);
  const setRun = useCallback((run: AiRun) => setLoad({ k: 'ready', run, working: false }), []);
  const reload = useCallback(() => setAttempt((a) => a + 1), []);
  return { load, setRun, reload };
}
