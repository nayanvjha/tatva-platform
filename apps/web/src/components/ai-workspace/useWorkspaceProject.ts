'use client';

import type {
  AddWorkspaceReference,
  CreateTurnRequest,
  CreateTurnResponse,
  WorkspaceTurnList,
  EditRegionRequest,
  StartEditResponse,
  StartSegmentsRequest,
  StartSegmentsResponse,
  GenerateConceptsRequest,
  PatchWorkspaceReading,
  PatchWorkspaceReference,
  RedesignVersionList,
  StartWorkspaceReading,
  WorkspacePreferences,
  WorkspaceProject,
  WorkspaceReading,
  WorkspaceSettings,
} from '@tatva/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MemberResult } from '@/lib/member-api';
import {
  addReference as postReference,
  cancelRun,
  deleteReference,
  duplicateVersion,
  editReading as patchReading,
  keepConcept,
  patchReference as sendReferencePatch,
  readProject,
  listTurns,
  renameVersion as patchVersionLabel,
  sendTurn as postTurn,
  restoreVersion,
  startGeneration,
  startReading as postReading,
  startEdit as postEdit,
  startSegments as postSegments,
  updateProject,
} from './workspace-client';
import {
  POLL_MAX_FAILURES,
  POLL_STALL_MS,
  nextPollDelay,
  pollBusy,
  pollSignature,
  sameDraft,
  withoutPreferences,
} from './workspace-model';

/**
 * One open AI Redesign project (04A E.State): it owns the only poller on the page.
 * - Reads `GET /workspace/projects/:id`; polls only while a run is active: 2 s, then doubling to
 *   15 s; back to 2 s when the run's stage or concept count changes; stops when no run is active.
 * - Pauses while the page is hidden (and while offline); on visible it reads at once and resumes.
 * - Every request has an AbortController; a newer read wins (sequence number); unmount aborts all
 *   and clears every timer, so no state is set afterwards.
 * - Network and 5xx answers retry on the same backoff; after 5 in a row it stops ("refresh
 *   stopped", with Retry). A 404 is the not-found state. One active run that does not change for
 *   10 minutes stops the poller ("stalled", with Refresh); nothing is shown as finished.
 * - The settings draft is saved with `PATCH` 800 ms after the last change; a newer change cancels
 *   the waiting one. A failed save tries again on the same backoff.
 * - ARD 07: `settings.preferences` is the server's. The draft never holds it, so routine saves and
 *   generations leave it out (the server keeps the stored value); `editPreferences` is the only
 *   write that sends it, with the latest draft, at once. Every PATCH answer brings the Vastu panel.
 * - ARD 08: the inspiration pictures are rows on the server (`references`), never in the draft.
 *   Add, change role, try again and remove each answer with the project (remove with 204); the
 *   same poller keeps reading while a picture is `pending` or `analysing`.
 * - ARD 09: a region edit and the tap-to-select search answer 202 and nothing else; their progress
 *   comes with the project (`edits[]`, `segments`), so a started one reads at once and the same
 *   poller keeps reading while an edit is queued or running or the objects are loading.
 */

type Fetcher = typeof fetch;
type Failed = Extract<MemberResult<unknown>, { ok: false }>;

export type LoadStatus = 'loading' | 'ready' | 'not_found' | 'failed';
export type RefreshStatus = 'idle' | 'live' | 'stopped' | 'stalled';
export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'failed';

export const DRAFT_DEBOUNCE_MS = 800;

export type Selection =
  | { kind: 'concept'; runId: string; outputId: string }
  | { kind: 'version'; versionId: string }
  | { kind: 'original' };

export interface WorkspaceProjectHook {
  status: LoadStatus;
  project: WorkspaceProject | null;
  /** The settings as the person has them now (saved or waiting to be saved). */
  draft: WorkspaceSettings;
  refresh: RefreshStatus;
  save: SaveStatus;
  /** The explicit selection, or null (the canvas then shows the default view). */
  selected: Selection | null;
  select: (s: Selection | null) => void;
  reload: () => void;
  saveDraft: (next: WorkspaceSettings) => void;
  setTitle: (title: string) => Promise<MemberResult<WorkspaceProject>>;
  generate: (body: GenerateConceptsRequest, key: string) => Promise<MemberResult<unknown>>;
  keep: (outputId: string) => Promise<MemberResult<WorkspaceProject>>;
  /** `expected` overrides the current version the caller thinks it moves from (Undo). */
  restore: (
    versionId: string,
    expected?: string | null,
  ) => Promise<MemberResult<RedesignVersionList>>;
  /** ARD 10: `sameProject` is Branch (the copy joins this project and becomes current). */
  duplicate: (
    versionId: string,
    sameProject?: boolean,
  ) => Promise<MemberResult<RedesignVersionList>>;
  /** ARD 10: the version's name (`label`). */
  rename: (versionId: string, label: string) => Promise<MemberResult<unknown>>;
  /** ARD 10: send a chat message; the two turns join the project and it is read again at once. */
  sendTurn: (body: CreateTurnRequest) => Promise<MemberResult<CreateTurnResponse>>;
  /** ARD 10: a page of older messages ("Show earlier messages"). */
  earlierTurns: (before: string | null) => Promise<MemberResult<WorkspaceTurnList>>;
  /** ARD 05: start the room reading, or read again (a new nonce). */
  startReading: (body: StartWorkspaceReading) => Promise<MemberResult<WorkspaceReading>>;
  /** ARD 05: the person's correction to the reading. */
  editReading: (body: PatchWorkspaceReading) => Promise<MemberResult<WorkspaceReading>>;
  /** ARD 05: Cancel while the room is being read. */
  cancelReading: () => Promise<MemberResult<unknown>>;
  /** ARD 07: the explicit preferences edit (remove a chip, or Clear), sent with the latest draft. */
  editPreferences: (next: WorkspacePreferences) => Promise<MemberResult<WorkspaceProject>>;
  /** ARD 08: attach an uploaded inspiration picture (its reading starts on the server). */
  addReference: (body: AddWorkspaceReference) => Promise<MemberResult<WorkspaceProject>>;
  /** ARD 08: change a picture's role, or read a failed picture again (`{ retry: true }`). */
  patchReference: (
    refId: string,
    body: PatchWorkspaceReference,
  ) => Promise<MemberResult<WorkspaceProject>>;
  /** ARD 08: remove a picture (the server deletes the file too). */
  removeReference: (refId: string) => Promise<MemberResult<unknown>>;
  /** ARD 09: start a region edit (the nonce is in the body). */
  startEdit: (body: EditRegionRequest) => Promise<MemberResult<StartEditResponse>>;
  /** ARD 09: find the tap-to-select objects of a version. */
  startSegments: (body: StartSegmentsRequest) => Promise<MemberResult<StartSegmentsResponse>>;
}

const transient = (r: Failed) => r.status === 0 || r.status >= 500;
const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

export function useWorkspaceProject(
  projectId: string,
  opts: { fetcher?: Fetcher } = {},
): WorkspaceProjectHook {
  const f = opts.fetcher;
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [project, setProject] = useState<WorkspaceProject | null>(null);
  const [draft, setDraft] = useState<WorkspaceSettings>({});
  const [refresh, setRefresh] = useState<RefreshStatus>('idle');
  const [save, setSave] = useState<SaveStatus>('idle');
  const [selected, select] = useState<Selection | null>(null);

  const alive = useRef(true);
  const seq = useRef(0);
  const readCtrl = useRef<AbortController | null>(null);
  const writes = useRef(new Set<AbortController>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const delay = useRef<number | null>(null);
  const failures = useRef(0);
  const signature = useRef('');
  const signatureSince = useRef(0);
  const refreshRef = useRef<RefreshStatus>('idle');
  const projectRef = useRef<WorkspaceProject | null>(null);
  const draftLoaded = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveCtrl = useRef<AbortController | null>(null);
  const saveDelay = useRef<number | null>(null);
  const pendingDraft = useRef<WorkspaceSettings | null>(null);
  const latestDraft = useRef<WorkspaceSettings>({});

  const setRefreshBoth = (r: RefreshStatus) => {
    refreshRef.current = r;
    setRefresh(r);
  };
  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  // `read` and `schedule` call each other; the ref keeps the latest `read` for the timer.
  const readRef = useRef<() => void>(() => undefined);
  const sendRef = useRef<() => void>(() => undefined);

  const schedule = useCallback(() => {
    clearTimer();
    const p = projectRef.current;
    // ARD 05: the reading keeps the same poller alive until it is terminal.
    const active = p ? pollBusy(p) : false;
    if (!active && failures.current === 0) {
      delay.current = null;
      setRefreshBoth('idle');
      return;
    }
    if (active && failures.current === 0 && Date.now() - signatureSince.current >= POLL_STALL_MS) {
      setRefreshBoth('stalled');
      return;
    }
    setRefreshBoth('live');
    if (hidden() || offline()) return; // resumed by the visibility or online listener
    delay.current = nextPollDelay(delay.current);
    timer.current = setTimeout(() => readRef.current(), delay.current);
  }, []);

  const apply = useCallback((p: WorkspaceProject) => {
    projectRef.current = p;
    setProject(p);
    setStatus('ready');
    if (!draftLoaded.current) {
      draftLoaded.current = true;
      latestDraft.current = withoutPreferences(p.settings);
      setDraft(latestDraft.current);
    }
    const sig = pollSignature(p);
    if (sig !== signature.current) {
      signature.current = sig;
      signatureSince.current = Date.now();
      delay.current = null;
    }
  }, []);

  const read = useCallback(async () => {
    clearTimer();
    readCtrl.current?.abort();
    const ctrl = new AbortController();
    readCtrl.current = ctrl;
    const mine = ++seq.current;
    const r = await readProject(projectId, { signal: ctrl.signal, f });
    if (!alive.current || ctrl.signal.aborted || mine !== seq.current) return;
    readCtrl.current = null;
    if (r.ok) {
      failures.current = 0;
      apply(r.data);
      schedule();
      return;
    }
    if (r.status === 404) {
      projectRef.current = null;
      setProject(null);
      setStatus('not_found');
      setRefreshBoth('idle');
      return;
    }
    if (transient(r)) {
      failures.current += 1;
      if (failures.current >= POLL_MAX_FAILURES) {
        if (!projectRef.current) setStatus('failed');
        setRefreshBoth('stopped');
        return;
      }
      schedule();
      return;
    }
    if (!projectRef.current) setStatus('failed');
    setRefreshBoth('stopped');
  }, [projectId, f, apply, schedule]);
  useEffect(() => {
    readRef.current = () => void read();
  }, [read]);

  const reload = useCallback(() => {
    failures.current = 0;
    delay.current = null;
    signatureSince.current = Date.now();
    void read();
  }, [read]);

  // Load on open. The page keys this hook's component by project id, so a new id starts afresh;
  // unmount drops everything in flight.
  useEffect(() => {
    alive.current = true;
    const live = writes.current;
    readRef.current();
    return () => {
      alive.current = false;
      clearTimer();
      readCtrl.current?.abort();
      saveCtrl.current?.abort();
      if (saveTimer.current) clearTimeout(saveTimer.current);
      for (const c of live) c.abort();
      live.clear();
    };
  }, [read]);

  // Hidden page or offline: no timers. Visible or back online: read at once and resume.
  useEffect(() => {
    const wake = () => {
      if (hidden() || offline()) {
        clearTimer();
        return;
      }
      if (refreshRef.current === 'live') {
        delay.current = null;
        void read();
      }
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    window.addEventListener('offline', wake);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      window.removeEventListener('offline', wake);
    };
  }, [read]);

  /** One write with its own controller, aborted on unmount. */
  const write = useCallback(
    async <T>(run: (signal: AbortSignal) => Promise<MemberResult<T>>): Promise<MemberResult<T>> => {
      const ctrl = new AbortController();
      writes.current.add(ctrl);
      try {
        return await run(ctrl.signal);
      } finally {
        writes.current.delete(ctrl);
      }
    },
    [],
  );

  const sendDraft = useCallback(async () => {
    const next = pendingDraft.current;
    if (!next) return;
    saveCtrl.current?.abort();
    const ctrl = new AbortController();
    saveCtrl.current = ctrl;
    setSave('saving');
    const r = await updateProject(
      projectId,
      { settings: withoutPreferences(next) },
      { signal: ctrl.signal, f },
    );
    if (!alive.current || ctrl.signal.aborted) return;
    saveCtrl.current = null;
    if (r.ok) {
      if (pendingDraft.current === next) pendingDraft.current = null;
      saveDelay.current = null;
      setSave(pendingDraft.current ? 'pending' : 'saved');
      const merged = projectRef.current
        ? {
            ...projectRef.current,
            settings: r.data.settings,
            updated_at: r.data.updated_at,
            vastu: r.data.vastu,
          }
        : r.data;
      projectRef.current = merged;
      setProject(merged);
      return;
    }
    setSave('failed');
    if (r.status === 0 || r.status >= 500 || r.status === 429) {
      saveDelay.current = nextPollDelay(saveDelay.current);
      saveTimer.current = setTimeout(() => sendRef.current(), saveDelay.current);
    }
  }, [projectId, f]);
  useEffect(() => {
    sendRef.current = () => void sendDraft();
  }, [sendDraft]);

  const saveDraft = useCallback((given: WorkspaceSettings) => {
    const next = withoutPreferences(given);
    latestDraft.current = next;
    setDraft(next);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveCtrl.current?.abort();
    const server = projectRef.current?.settings;
    if (server && sameDraft(withoutPreferences(server), next)) {
      pendingDraft.current = null;
      setSave((s) => (s === 'idle' ? 'idle' : 'saved'));
      return;
    }
    pendingDraft.current = next;
    setSave('pending');
    saveDelay.current = null;
    saveTimer.current = setTimeout(() => sendRef.current(), DRAFT_DEBOUNCE_MS);
  }, []);

  const setTitle = useCallback(
    async (title: string) => {
      const r = await write((signal) => updateProject(projectId, { title }, { signal, f }));
      if (r.ok && alive.current && projectRef.current) {
        const merged = {
          ...projectRef.current,
          title: r.data.title,
          updated_at: r.data.updated_at,
        };
        projectRef.current = merged;
        setProject(merged);
      }
      return r;
    },
    [projectId, f, write],
  );

  const generate = useCallback(
    async (body: GenerateConceptsRequest, key: string) => {
      const r = await write((signal) => startGeneration(projectId, body, key, { signal, f }));
      if (!r.ok || !alive.current) return r;
      // The server saved the draft with the run: nothing is waiting any more.
      if (saveTimer.current) clearTimeout(saveTimer.current);
      pendingDraft.current = null;
      const p = projectRef.current;
      if (p) {
        const runs = [r.data, ...p.runs.filter((x) => x.run_id !== r.data.run_id)];
        // The server keeps the stored preferences (the request never carries them).
        const preferences = p.settings.preferences;
        const settings = preferences ? { ...body.settings, preferences } : body.settings;
        apply({ ...p, settings, runs });
      }
      select(null);
      failures.current = 0;
      delay.current = null;
      signatureSince.current = Date.now();
      schedule();
      return r;
    },
    [projectId, f, write, apply, schedule],
  );

  const keep = useCallback(
    async (outputId: string) => {
      const r = await write((signal) => keepConcept(projectId, outputId, { signal, f }));
      if (r.ok && alive.current) {
        apply(r.data);
        setSave('saved');
      }
      return r;
    },
    [projectId, f, write, apply],
  );

  const withVersions = useCallback((list: RedesignVersionList) => {
    const p = projectRef.current;
    if (!p) return;
    const merged = { ...p, versions: list.items, current_version_id: list.current_version_id };
    projectRef.current = merged;
    setProject(merged);
  }, []);

  const restore = useCallback(
    async (versionId: string, expectedOverride?: string | null) => {
      const expected =
        expectedOverride !== undefined
          ? expectedOverride
          : (projectRef.current?.current_version_id ?? null);
      const r = await write((signal) => restoreVersion(versionId, expected, { signal, f }));
      if (!alive.current) return r;
      if (r.ok) withVersions(r.data);
      else if (r.code === 'DESIGN_VERSION_CONFLICT') reload();
      return r;
    },
    [f, write, withVersions, reload],
  );

  const duplicate = useCallback(
    async (versionId: string, sameProject = false) => {
      const r = await write((signal) => duplicateVersion(versionId, sameProject, { signal, f }));
      // A branch stays in this project: its answer is this project's versions.
      if (r.ok && sameProject && alive.current && r.data.project_id === projectRef.current?.id)
        withVersions(r.data);
      return r;
    },
    [f, write, withVersions],
  );

  const rename = useCallback(
    async (versionId: string, label: string) => {
      const r = await write((signal) => patchVersionLabel(versionId, label, { signal, f }));
      const p = projectRef.current;
      if (r.ok && alive.current && p) {
        const merged = { ...p, versions: p.versions.map((v) => (v.id === r.data.id ? r.data : v)) };
        projectRef.current = merged;
        setProject(merged);
      }
      return r;
    },
    [f, write],
  );

  const sendTurn = useCallback(
    async (body: CreateTurnRequest) => {
      const r = await write((signal) => postTurn(projectId, body, { signal, f }));
      const p = projectRef.current;
      if (r.ok && alive.current && p) {
        // Shown at once; the read that follows brings the run or edit the reply started.
        const fresh = [r.data.member_turn, r.data.assistant_turn];
        const ids = new Set(fresh.map((x) => x.id));
        apply({ ...p, turns: [...(p.turns ?? []).filter((x) => !ids.has(x.id)), ...fresh] });
        reload();
      }
      return r;
    },
    [projectId, f, write, apply, reload],
  );

  const earlierTurns = useCallback(
    (before: string | null) =>
      write((signal) => listTurns(projectId, { before, limit: 50 }, { signal, f })),
    [projectId, f, write],
  );

  const withReading = useCallback(
    (reading: WorkspaceReading) => {
      const p = projectRef.current;
      if (!p) return;
      apply({ ...p, reading });
    },
    [apply],
  );

  const startReading = useCallback(
    async (body: StartWorkspaceReading) => {
      const r = await write((signal) => postReading(projectId, body, { signal, f }));
      if (r.ok && alive.current) {
        withReading(r.data);
        failures.current = 0;
        delay.current = null;
        signatureSince.current = Date.now();
        schedule();
      }
      return r;
    },
    [projectId, f, write, withReading, schedule],
  );

  const editReading = useCallback(
    async (body: PatchWorkspaceReading) => {
      const r = await write((signal) => patchReading(projectId, body, { signal, f }));
      if (r.ok && alive.current) withReading(r.data);
      return r;
    },
    [projectId, f, write, withReading],
  );

  const cancelReading = useCallback(async () => {
    const runId = projectRef.current?.reading?.run_id;
    if (!runId) return { ok: false as const, status: 0, code: 'NOT_FOUND', details: {} };
    const r = await write((signal) => cancelRun(runId, { signal, f }));
    if (alive.current) reload();
    return r;
  }, [f, write, reload]);

  const editPreferences = useCallback(
    async (next: WorkspacePreferences) => {
      // PATCH replaces the settings whole: the latest draft goes with it, so a waiting save is folded in.
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveCtrl.current?.abort();
      const sent = latestDraft.current;
      setSave('saving');
      const r = await write((signal) =>
        updateProject(projectId, { settings: { ...sent, preferences: next } }, { signal, f }),
      );
      if (!alive.current) return r;
      if (r.ok) {
        // A change made while this was on its way has its own timer (saveDraft set it).
        if (pendingDraft.current === sent) pendingDraft.current = null;
        setSave(pendingDraft.current ? 'pending' : 'saved');
        const p = projectRef.current;
        const merged = p
          ? { ...p, settings: r.data.settings, updated_at: r.data.updated_at, vastu: r.data.vastu }
          : r.data;
        projectRef.current = merged;
        setProject(merged);
        return r;
      }
      // Not saved: a draft change that was folded in is sent again as a routine save.
      if (pendingDraft.current) {
        setSave('pending');
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => sendRef.current(), DRAFT_DEBOUNCE_MS);
      } else setSave('saved');
      return r;
    },
    [projectId, f, write],
  );

  /** A fresh project from a reference write: keep the draft, restart the poller from 2 s. */
  const withReferences = useCallback(
    (next: WorkspaceProject) => {
      apply(next);
      failures.current = 0;
      delay.current = null;
      signatureSince.current = Date.now();
      schedule();
    },
    [apply, schedule],
  );

  const addReference = useCallback(
    async (body: AddWorkspaceReference) => {
      const r = await write((signal) => postReference(projectId, body, { signal, f }));
      if (r.ok && alive.current) withReferences(r.data);
      return r;
    },
    [projectId, f, write, withReferences],
  );

  const patchReference = useCallback(
    async (refId: string, body: PatchWorkspaceReference) => {
      const r = await write((signal) => sendReferencePatch(projectId, refId, body, { signal, f }));
      if (r.ok && alive.current) withReferences(r.data);
      return r;
    },
    [projectId, f, write, withReferences],
  );

  const removeReference = useCallback(
    async (refId: string) => {
      const r = await write((signal) => deleteReference(projectId, refId, { signal, f }));
      const p = projectRef.current;
      if (alive.current && p && (r.ok || r.status === 404))
        withReferences({ ...p, references: p.references.filter((x) => x.id !== refId) });
      return r;
    },
    [projectId, f, write, withReferences],
  );

  const startEdit = useCallback(
    async (body: EditRegionRequest) => {
      const r = await write((signal) => postEdit(projectId, body, { signal, f }));
      if (r.ok && alive.current) reload();
      return r;
    },
    [projectId, f, write, reload],
  );

  const startSegments = useCallback(
    async (body: StartSegmentsRequest) => {
      const r = await write((signal) => postSegments(projectId, body, { signal, f }));
      if (r.ok && alive.current) reload();
      return r;
    },
    [projectId, f, write, reload],
  );

  return {
    sendTurn,
    earlierTurns,
    startEdit,
    startSegments,
    addReference,
    patchReference,
    removeReference,
    editPreferences,
    status,
    project,
    draft,
    refresh,
    save,
    selected,
    select,
    reload,
    saveDraft,
    setTitle,
    generate,
    keep,
    restore,
    duplicate,
    rename,
    startReading,
    editReading,
    cancelReading,
  };
}
