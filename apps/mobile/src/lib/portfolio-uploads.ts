import { PORTFOLIO_LIMITS, type PortfolioImage } from '@tatva/contracts';
import { uuidV4 } from '@tatva/core';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { z } from 'zod';
import { TILE_FOR_STAGE, type GridPhoto } from '@/components/ImageGrid';
import { useToast } from '@/components/Overlays';
import { api, ApiError, NetworkError } from './api';
import { useIsOffline } from './connection';
import {
  PORTFOLIO_COPY,
  pickerDropped,
  portfolioApi,
  rateLimitCopy,
  rateLimitMinutes,
} from './portfolio';
import {
  pickImage,
  pickImages,
  refuseOnPhone,
  uploadFile,
  UploadFailed,
  type PickedImage,
  type PreparedImage,
} from './upload';

/**
 * The portfolio upload queue (P6-PLAN T25, media-upload 22.1 and the P-14 upload frames):
 * - at most 3 photos move at a time; the rest wait as "Queued";
 * - tiles keep the order they were chosen in: a failed tile keeps its place, a cancelled one
 *   disappears without a Toast, a finished one is replaced in place by its attached photo;
 * - going offline stops running uploads ("Upload stopped") and leaves queued ones queued;
 *   nothing restarts by itself after a drop until "Try again" or "Try all again" (sheet
 *   "Connection lost, after reconnect"); without a drop, queued photos carry on;
 * - a photo already in this project (same checksum) is skipped with the sheet's Toast;
 * - each finished file is attached to the project at once with its own Idempotency-Key;
 * - a failed transfer is retried with a new file record; a failed attach retries the attach;
 * - a rate limit puts the photo back in the queue and holds the queue for the server's minutes.
 */
export const MAX_CONCURRENT_UPLOADS = 3;
/** "Slow connection. Still uploading." after 30 seconds of transfer (P-14 slow connection). */
export const SLOW_AFTER_MS = 30_000;

export type SlotPhase =
  | 'queued'
  | 'preparing'
  | 'uploading'
  | 'checking'
  | 'attached'
  | 'failed'
  | 'stopped'
  | 'too_large'
  | 'wrong_type';

export interface Slot {
  /** Local id: the React key until the photo is attached. */
  key: string;
  picked: PickedImage;
  phase: SlotPhase;
  /** 0 to 1 while uploading. */
  progress: number;
  slow: boolean;
  /** The completed file, kept so a failed attach is retried without uploading again. */
  fileId: string | null;
  /** One key per uploaded file: a repeated attach of the same file is answered once. */
  attachKey: string;
  /** The prepared bytes, reused by Try again (no second resize). */
  prepared: PreparedImage | null;
  /** The attached photo as the attach answered it (until the project read catches up). */
  image: PortfolioImage | null;
}

export interface QueueState {
  slots: Slot[];
  /** Epoch ms until which no new upload may start (429 `RATE_LIMITED`), else null. */
  rateLimitedUntil: number | null;
  rateLimitMinutes: number | null;
  /** True after a drop stopped uploads, until "Try again" or "Try all again". */
  paused: boolean;
}

export type QueueEvent =
  | { type: 'toast'; text: string }
  | { type: 'attached'; image: PortfolioImage }
  | { type: 'changed' };

export interface QueueDeps {
  uploadFile: typeof uploadFile;
  /** The project to attach to; may create it first (P-05 makes the draft on the first photo). */
  projectId?: () => Promise<string>;
  attach: (projectId: string, fileId: string, idempotencyKey: string) => Promise<PortfolioImage>;
  deleteFile: (fileId: string) => Promise<void>;
  newId?: () => string;
  now?: () => number;
}

class DuplicatePhoto extends Error {}

/**
 * Checksums of photos already in each project, for this app session. Photos attached before
 * the app started are not known (the API does not return checksums); the server still refuses
 * the same file twice.
 */
const checksums = new Map<string, Map<string, string>>();
const projectSums = (projectKey: string) => {
  let m = checksums.get(projectKey);
  if (!m) checksums.set(projectKey, (m = new Map<string, string>()));
  return m;
};

const RUNNING: SlotPhase[] = ['preparing', 'uploading', 'checking'];
/** Phases that hold one of the project's 20 places if they finish (or are tried again). */
const HOLDS_A_PLACE: SlotPhase[] = [...RUNNING, 'queued', 'failed', 'stopped'];

export class UploadQueue {
  private state: QueueState = {
    slots: [],
    rateLimitedUntil: null,
    rateLimitMinutes: null,
    paused: false,
  };
  private readonly listeners = new Set<() => void>();
  private readonly aborts = new Map<string, AbortController>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private rateTimer: ReturnType<typeof setTimeout> | null = null;
  private online = true;
  private active = true;
  private disposed = false;
  private readonly newId: () => string;
  private readonly now: () => number;

  private resolveProject: () => Promise<string>;

  constructor(
    /** Checksum scope: the project id, or a screen-session id until the project exists. */
    private projectKey: string,
    private readonly deps: QueueDeps,
    private onEvent: (e: QueueEvent) => void = () => undefined,
  ) {
    this.newId = deps.newId ?? uuidV4;
    this.now = deps.now ?? Date.now;
    this.resolveProject = deps.projectId ?? (() => Promise.reject(new Error('No project')));
  }

  /** The screen's current project resolver and event handler (set from an effect). */
  connect(resolveProject: () => Promise<string>, onEvent: (e: QueueEvent) => void): void {
    this.resolveProject = resolveProject;
    this.onEvent = onEvent;
    this.disposed = false;
  }

  /* ---- reading ---- */

  snapshot = (): QueueState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Photos chosen but not attached that will take a place if they finish. */
  pendingCount(): number {
    return this.state.slots.filter((s) => HOLDS_A_PLACE.includes(s.phase)).length;
  }

  /** Something is still moving: leaving the screen stops it (P-14 "Leaving with transfers"). */
  busy(): boolean {
    return this.state.slots.some((s) => s.phase === 'queued' || RUNNING.includes(s.phase));
  }

  /* ---- commands ---- */

  /** Adds photos in the order chosen; refusals decided on the phone are shown at once. */
  add(picked: PickedImage[]): void {
    const added: Slot[] = picked.map((p) => {
      const refused = refuseOnPhone(p);
      return {
        key: this.newId(),
        picked: p,
        phase: refused ?? 'queued',
        progress: 0,
        slow: false,
        fileId: null,
        attachKey: this.newId(),
        prepared: null,
        image: null,
      };
    });
    this.set({ slots: [...this.state.slots, ...added] });
    this.pump();
  }

  /** Cancel while queued or moving: the tile disappears, no confirmation and no Toast. */
  cancel(key: string): void {
    const slot = this.find(key);
    if (!slot || !(slot.phase === 'queued' || RUNNING.includes(slot.phase))) return;
    this.abort(key);
    this.drop(key);
    this.pump();
  }

  /** Remove a failed, stopped or refused tile. Returns false for a key the queue does not own. */
  remove(key: string): boolean {
    const slot = this.find(key);
    if (!slot || slot.phase === 'attached') return false;
    this.abort(key);
    this.drop(key);
    if (!this.state.slots.some((s) => s.phase === 'stopped')) this.set({ paused: false });
    this.pump();
    return true;
  }

  /** "Try again" on one tile: back in the queue at its place; restarts the queue after a drop. */
  retry(key: string): void {
    const slot = this.find(key);
    if (!slot || (slot.phase !== 'failed' && slot.phase !== 'stopped')) return;
    this.patch(key, { phase: 'queued', progress: 0, slow: false });
    this.set({ paused: false });
    this.pump();
  }

  /** "Try all again": every stopped and failed tile goes back in the queue. */
  retryAll(): void {
    this.set({
      paused: false,
      slots: this.state.slots.map((s) =>
        s.phase === 'failed' || s.phase === 'stopped'
          ? { ...s, phase: 'queued', progress: 0, slow: false }
          : s,
      ),
    });
    this.pump();
  }

  /** An attached photo was removed or refused: forget its tile and its checksum. */
  forgetImage(imageId: string): void {
    const slot = this.state.slots.find((s) => s.image?.id === imageId);
    if (slot) this.drop(slot.key);
  }

  /** The project now exists (P-05): checksums move from the screen-session scope to it. */
  setProjectKey(projectKey: string): void {
    if (projectKey === this.projectKey) return;
    const from = checksums.get(this.projectKey);
    if (from) {
      const to = projectSums(projectKey);
      from.forEach((v, k) => to.set(k, v));
      checksums.delete(this.projectKey);
    }
    this.projectKey = projectKey;
  }

  /** A-15: offline stops running uploads; queued ones stay queued and nothing new starts. */
  setOnline(online: boolean): void {
    if (online === this.online) return;
    this.online = online;
    if (!online) {
      let stopped = false;
      for (const s of this.state.slots) {
        if (s.phase === 'preparing' || s.phase === 'uploading') {
          this.abort(s.key);
          this.patch(s.key, { phase: 'stopped', slow: false });
          stopped = true;
        }
      }
      if (stopped) this.set({ paused: true });
      return;
    }
    this.pump();
  }

  /** The app left the foreground: a transfer that fails meanwhile reads "Upload stopped". */
  setActive(active: boolean): void {
    this.active = active;
  }

  /** Leaving the screen: running transfers stop; finished photos are saved already. */
  dispose(): void {
    this.disposed = true;
    for (const key of [...this.aborts.keys()]) this.abort(key);
    for (const t of this.timers.values()) clearTimeout(t);
    if (this.rateTimer) clearTimeout(this.rateTimer);
    this.listeners.clear();
  }

  /* ---- the queue ---- */

  private pump(): void {
    if (this.disposed || !this.online || this.state.paused) return;
    if (this.state.rateLimitedUntil !== null) return;
    let running = this.state.slots.filter((s) => RUNNING.includes(s.phase)).length;
    for (const s of this.state.slots) {
      if (running >= MAX_CONCURRENT_UPLOADS) break;
      if (s.phase !== 'queued') continue;
      running += 1;
      void this.run(s.key);
    }
  }

  private async run(key: string): Promise<void> {
    const controller = new AbortController();
    this.aborts.set(key, controller);
    const live = () => !controller.signal.aborted && !this.disposed && !!this.find(key);
    const slot = this.find(key)!;
    const created: { id: string | null } = { id: null };
    try {
      let fileId = slot.fileId;
      if (!fileId) {
        this.patch(key, { phase: 'preparing', progress: 0 });
        const sums = projectSums(this.projectKey);
        const uploaded = await this.deps.uploadFile(slot.picked, 'portfolio', {
          signal: controller.signal,
          prepared: slot.prepared ?? undefined,
          onPhase: (phase) => {
            if (!live()) return;
            this.patch(key, { phase });
            if (phase === 'uploading') this.watchSlow(key);
          },
          onProgress: (progress) => live() && this.patch(key, { progress }),
          onPrepared: (p) => {
            const owner = sums.get(p.sha256);
            if (owner && owner !== key) throw new DuplicatePhoto();
            sums.set(p.sha256, key);
            this.patch(key, { prepared: p });
          },
          onCreated: (id) => {
            created.id = id;
          },
        });
        if (!live()) return this.discard(uploaded.fileId);
        fileId = uploaded.fileId;
        this.patch(key, { fileId, phase: 'checking', progress: 1, slow: false });
        if (uploaded.status.scan_status === 'blocked') {
          this.drop(key);
          this.onEvent({ type: 'toast', text: PORTFOLIO_COPY.blocked });
          return;
        }
      } else {
        this.patch(key, { phase: 'checking' });
      }
      const projectId = await this.resolveProject();
      this.setProjectKey(projectId);
      const image = await this.deps.attach(projectId, fileId, this.find(key)?.attachKey ?? key);
      if (!this.find(key)) return;
      this.patch(key, { phase: 'attached', image });
      this.onEvent({ type: 'attached', image });
    } catch (err) {
      // A file record made by a transfer that did not finish is abandoned (J-15 purges it too).
      if (created.id && created.id !== this.find(key)?.fileId) this.discard(created.id);
      if (!live()) return;
      this.fail(key, err);
    } finally {
      this.aborts.delete(key);
      this.stopWatch(key);
      this.pump();
    }
  }

  private fail(key: string, err: unknown): void {
    const toast = (text: string) => this.onEvent({ type: 'toast', text });
    if (err instanceof DuplicatePhoto) {
      this.drop(key, false);
      toast(PORTFOLIO_COPY.duplicate);
      return;
    }
    if (err instanceof UploadFailed && err.kind === 'too_large') {
      this.patch(key, { phase: 'too_large' });
      return;
    }
    if (err instanceof ApiError) {
      const rule = typeof err.details.rule === 'string' ? err.details.rule : null;
      if (err.code === 'FILE_TOO_LARGE') return void this.patch(key, { phase: 'too_large' });
      if (err.code === 'FILE_TYPE_NOT_ALLOWED')
        return void this.patch(key, { phase: 'wrong_type' });
      if (err.code === 'RATE_LIMITED') {
        this.patch(key, { phase: 'queued', progress: 0, slow: false });
        this.holdFor(rateLimitMinutes(err) ?? 1);
        return;
      }
      if (err.code === 'LIMIT_REACHED') {
        this.drop(key);
        toast(PORTFOLIO_COPY.limit);
        return;
      }
      if (err.code === 'FILE_NOT_READY' && (rule === 'blocked' || rule === 'removed')) {
        this.drop(key);
        toast(PORTFOLIO_COPY.blocked);
        return;
      }
      if (err.code === 'INVALID_STATE' && rule === 'already_attached') {
        // The file is in the project already: keep it, only the tile goes.
        this.patch(key, { fileId: null });
        this.drop(key);
        toast(PORTFOLIO_COPY.duplicate);
        return;
      }
    }
    // The tile keeps its place with Try again. A transfer that never completed restarts with a
    // new file record; a completed file whose attach failed is attached again (same key).
    const dropped =
      err instanceof NetworkError || (err instanceof UploadFailed && err.kind === 'transfer');
    const stopped = dropped && (!this.online || !this.active);
    this.patch(key, { phase: stopped ? 'stopped' : 'failed', slow: false });
  }

  private holdFor(minutes: number): void {
    const until = this.now() + minutes * 60_000;
    this.set({ rateLimitedUntil: until, rateLimitMinutes: minutes });
    if (this.rateTimer) clearTimeout(this.rateTimer);
    this.rateTimer = setTimeout(
      () => {
        this.rateTimer = null;
        this.set({ rateLimitedUntil: null, rateLimitMinutes: null });
        this.pump();
      },
      Math.max(0, until - this.now()),
    );
  }

  private watchSlow(key: string): void {
    this.stopWatch(key);
    this.timers.set(
      key,
      setTimeout(() => {
        if (this.find(key)?.phase === 'uploading') this.patch(key, { slow: true });
      }, SLOW_AFTER_MS),
    );
  }

  private stopWatch(key: string): void {
    const t = this.timers.get(key);
    if (t) clearTimeout(t);
    this.timers.delete(key);
  }

  private abort(key: string): void {
    this.aborts.get(key)?.abort();
    this.aborts.delete(key);
    this.stopWatch(key);
  }

  /** Removes a tile and its checksum; deletes a finished but unattached file record. */
  private drop(key: string, forgetSum = true): void {
    const slot = this.find(key);
    if (!slot) return;
    if (forgetSum) {
      const sums = projectSums(this.projectKey);
      for (const [sum, owner] of sums) if (owner === key) sums.delete(sum);
    }
    if (slot.fileId && slot.phase !== 'attached') this.discard(slot.fileId);
    this.state = { ...this.state, slots: this.state.slots.filter((s) => s.key !== key) };
    this.emit();
  }

  private discard(fileId: string): void {
    void this.deps.deleteFile(fileId).catch(() => undefined);
  }

  private find(key: string): Slot | undefined {
    return this.state.slots.find((s) => s.key === key);
  }

  private patch(key: string, patch: Partial<Slot>): void {
    if (!this.find(key)) return;
    this.state = {
      ...this.state,
      slots: this.state.slots.map((s) => (s.key === key ? { ...s, ...patch } : s)),
    };
    this.emit();
  }

  private set(patch: Partial<QueueState>): void {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  private emit(): void {
    if (this.disposed) return;
    this.listeners.forEach((l) => l());
    this.onEvent({ type: 'changed' });
  }
}

/* -------------------------------------------------------------------------------------------- */
/* The grid's view model                                                                         */
/* -------------------------------------------------------------------------------------------- */

const LOCAL_TILE: Record<Exclude<SlotPhase, 'attached'>, GridPhoto['phase']> = {
  queued: 'queued',
  preparing: 'preparing',
  uploading: 'uploading',
  checking: 'checking',
  failed: 'failed',
  stopped: 'stopped',
  too_large: 'too_large',
  wrong_type: 'wrong_type',
};

/** An attached photo as a tile: stage to tile (addendum B1), owner thumb, display-time crop. */
export function photoFromImage(image: PortfolioImage): GridPhoto | null {
  const phase = TILE_FOR_STAGE[image.file_state.stage];
  if (!phase) return null;
  return {
    key: image.id,
    phase,
    uri: image.thumb_url,
    crop: image.crop,
    cover: image.is_cover,
    caption: image.caption,
  };
}

/**
 * The grid's photos: the project's photos in their order, then this session's chosen photos in
 * the order they were chosen. A finished one is drawn from the newest project read (or its
 * attach answer) at the same place, keyed by its image id. Blocked photos are left out.
 */
export function gridPhotos(images: PortfolioImage[], slots: Slot[]): GridPhoto[] {
  const byId = new Map(images.map((i) => [i.id, i]));
  const mine = new Set(slots.flatMap((s) => (s.image ? [s.image.id] : [])));
  const out: GridPhoto[] = [];
  for (const image of images) {
    if (mine.has(image.id)) continue;
    const photo = photoFromImage(image);
    if (photo) out.push(photo);
  }
  for (const s of slots) {
    if (s.phase === 'attached' && s.image) {
      const photo = photoFromImage(byId.get(s.image.id) ?? s.image);
      if (photo) out.push(photo);
      continue;
    }
    if (s.phase === 'attached') continue;
    const refused = s.phase === 'too_large' || s.phase === 'wrong_type';
    out.push({
      key: s.key,
      phase: LOCAL_TILE[s.phase],
      uri: refused ? null : s.picked.uri,
      progress: s.progress,
      slow: s.slow,
    });
  }
  return out;
}

/** Blocked photos already announced in this app session (one Toast per photo). */
const announcedBlocked = new Set<string>();

/** The blocked photos not yet announced; marks them announced. */
export function newlyBlocked(images: PortfolioImage[]): PortfolioImage[] {
  const fresh = images.filter(
    (i) => i.file_state.stage === 'blocked' && !announcedBlocked.has(i.id),
  );
  fresh.forEach((i) => announcedBlocked.add(i.id));
  return fresh;
}

/** Test hook: forget the session's checksums and announcements. */
export function resetUploadSession(): void {
  checksums.clear();
  announcedBlocked.clear();
}

/* -------------------------------------------------------------------------------------------- */
/* The hook                                                                                      */
/* -------------------------------------------------------------------------------------------- */

export type AddBlock = 'offline' | 'rate_limited' | 'limit' | null;

export interface UsePortfolioUploadsOptions {
  /** The project's id, or null on P-05 before the draft exists. */
  projectId: string | null;
  /** Creates the draft when the first photo needs it (P-05). Required when `projectId` is null. */
  ensureProject?: () => Promise<string>;
  /** The project's photos as last read (`useProject`). */
  images: PortfolioImage[];
  /** A photo was attached: merge it into the project (`useProject().mergeImage`). */
  onAttached?: (image: PortfolioImage) => void;
  /** A blocked photo was taken out of the project (`useProject().dropImage`). */
  onBlockedRemoved?: (imageId: string) => void;
}

const deleteFile = (fileId: string) =>
  api
    .request(`/files/${encodeURIComponent(fileId)}`, { method: 'DELETE', schema: z.undefined() })
    .then(() => undefined);

/**
 * P-05 and P-14 Photos: the queue, its grid photos and the Add tile's state. Running uploads
 * stop when the screen goes (the leave dialog says so); finished photos are already attached.
 */
export function usePortfolioUploads(options: UsePortfolioUploadsOptions) {
  const toast = useToast();
  const offline = useIsOffline();
  const { projectId, ensureProject, images, onAttached, onBlockedRemoved } = options;
  const [queue] = useState(
    () =>
      new UploadQueue(projectId ?? `session:${uuidV4()}`, {
        uploadFile,
        attach: (id, fileId, key) => portfolioApi.addImage(id, { file_id: fileId }, key),
        deleteFile,
      }),
  );
  useEffect(() => {
    queue.connect(
      async () => {
        if (projectId) return projectId;
        if (!ensureProject) throw new Error('No project to attach to');
        return ensureProject();
      },
      (e) => {
        if (e.type === 'toast') toast(e.text);
        if (e.type === 'attached') onAttached?.(e.image);
      },
    );
    if (projectId) queue.setProjectKey(projectId);
  }, [queue, projectId, ensureProject, onAttached, toast]);
  useEffect(() => () => queue.dispose(), [queue]);
  useEffect(() => queue.setOnline(!offline), [queue, offline]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => queue.setActive(s === 'active'));
    return () => sub.remove();
  }, [queue]);

  const state = useSyncExternalStore(queue.subscribe, queue.snapshot, queue.snapshot);

  // Blocked photos leave the grid with one Toast each and are taken out of the project.
  useEffect(() => {
    for (const image of newlyBlocked(images)) {
      toast(PORTFOLIO_COPY.blocked);
      queue.forgetImage(image.id);
      if (projectId) {
        void portfolioApi
          .removeImage(projectId, image.id)
          .then(() => onBlockedRemoved?.(image.id))
          .catch(() => undefined);
      }
    }
  }, [images, projectId, onBlockedRemoved, queue, toast]);

  const photos = useMemo(() => gridPhotos(images, state.slots), [images, state.slots]);

  const localKeys = new Set(state.slots.filter((s) => s.phase !== 'attached').map((s) => s.key));
  const attached = photos.filter((p) => !localKeys.has(p.key)).length;
  // Every tile but a refused one takes (or will take) one of the project's 20 places.
  const freeSlots = Math.max(
    0,
    PORTFOLIO_LIMITS.images_per_project_max -
      photos.filter((p) => p.phase !== 'too_large' && p.phase !== 'wrong_type').length,
  );

  const block: AddBlock = offline
    ? 'offline'
    : state.rateLimitedUntil !== null
      ? 'rate_limited'
      : freeSlots === 0
        ? 'limit'
        : null;

  const chooseFromLibrary = useCallback(async () => {
    const result = await pickImages(freeSlots);
    if (!result) return;
    queue.add(result.picked);
    if (result.dropped > 0) toast(pickerDropped(result.picked.length));
  }, [freeSlots, queue, toast]);

  /** "Take a photo": `'denied'` when the camera is not allowed (the screen shows the notice). */
  const takePhoto = useCallback(async (): Promise<'denied' | void> => {
    if (freeSlots === 0) return;
    const picked = await pickImage('camera');
    if (picked === 'denied') return 'denied';
    if (picked) queue.add([picked]);
  }, [freeSlots, queue]);

  const notUploaded = state.slots.filter(
    (s) => s.phase === 'failed' || s.phase === 'stopped',
  ).length;

  const inFlight = state.slots.filter(
    (s) => s.phase === 'queued' || RUNNING.includes(s.phase),
  ).length;

  return {
    photos,
    /** Photos attached to the project (any stage but blocked), as the count lines use. */
    attachedCount: attached,
    inFlight,
    notUploaded,
    freeSlots,
    /** Something is still queued or moving: leaving asks first ("Uploads in progress will stop"). */
    busy: inFlight > 0,
    paused: state.paused,
    /** Why the Add tile is off: offline, rate limited (with `rateLimit`) or at 20 photos. */
    addBlock: block,
    rateLimit: state.rateLimitMinutes !== null ? rateLimitCopy(state.rateLimitMinutes) : null,
    add: (picked: PickedImage[]) => queue.add(picked),
    chooseFromLibrary,
    takePhoto,
    cancel: (key: string) => queue.cancel(key),
    retry: (key: string) => queue.retry(key),
    /** Removes a local tile; false when the key is an attached photo (the screen removes it). */
    remove: (key: string) => queue.remove(key),
    retryAll: () => queue.retryAll(),
    forgetImage: (imageId: string) => queue.forgetImage(imageId),
  };
}
