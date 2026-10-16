import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import type { UploadRowState } from '@/components/UploadRow';
import { api } from './api';
import {
  failureMessage,
  pollUntilSettled,
  refuseOnPhone,
  uploadFile,
  type PickedImage,
  type UploadState,
} from './upload';
import type { DraftPhoto } from './verification';

/** One photo of one document on P-06: the row state plus what is needed to try again. */
export interface DocPhoto extends UploadRowState {
  key: number;
  picked: PickedImage | null;
}

const BLANK: Omit<UploadState, 'phase'> = {
  progress: 0,
  fileId: null,
  previewUri: null,
  size: null,
  message: null,
};

const MOVING = new Set(['queued', 'preparing', 'uploading']);
const WORKING = new Set(['queued', 'preparing', 'uploading', 'checking']);

const deleteFile = (id: string) =>
  api.request(`/files/${id}`, { method: 'DELETE', schema: z.undefined() }).catch(() => undefined);

/**
 * The P-06 upload queue (P7-PLAN T28): photos per slot, the front first and an optional second
 * (D-P7-06). Each photo goes through the 08 §2.7 pipeline at full size (D-P7-33) with purpose
 * `verification` and is polled until the scan decides; there is no moderation step for
 * documents. Type and size are refused on the phone before anything is sent. Removing a photo
 * deletes its file record; a cancelled upload deletes the record it made.
 */
export function useDocumentUploads() {
  const [slots, setSlots] = useState<Record<string, DocPhoto[]>>({});
  const current = useRef(slots);
  useEffect(() => {
    current.current = slots;
  }, [slots]);
  const aborts = useRef(new Map<number, AbortController>());
  const nextKey = useRef(1);

  useEffect(() => {
    const running = aborts.current;
    return () => running.forEach((c) => c.abort());
  }, []);

  const patch = useCallback((slot: string, key: number, change: Partial<DocPhoto>) => {
    setSlots((all) => ({
      ...all,
      [slot]: (all[slot] ?? []).map((p) => (p.key === key ? { ...p, ...change } : p)),
    }));
  }, []);

  const drop = useCallback((slot: string, key: number) => {
    setSlots((all) => ({ ...all, [slot]: (all[slot] ?? []).filter((p) => p.key !== key) }));
  }, []);

  const run = useCallback(
    async (slot: string, key: number, picked: PickedImage) => {
      aborts.current.get(key)?.abort();
      const controller = new AbortController();
      aborts.current.set(key, controller);
      const live = () => !controller.signal.aborted;
      try {
        const uploaded = await uploadFile(picked, 'verification', {
          signal: controller.signal,
          fullSize: true,
          onPhase: (phase) => live() && patch(slot, key, { phase }),
          onPrepared: (prepared) => live() && patch(slot, key, { size: prepared.size }),
          onCreated: (fileId) => live() && patch(slot, key, { fileId }),
          onProgress: (progress) => live() && patch(slot, key, { progress }),
        });
        if (!live()) return;
        const phase = await pollUntilSettled(uploaded.fileId, uploaded.status, controller.signal);
        if (!live()) return;
        patch(slot, key, { phase: phase ?? 'checking', fileId: uploaded.fileId });
      } catch (err) {
        if (!live()) return;
        patch(slot, key, { phase: 'failed', message: failureMessage(err) });
      } finally {
        if (aborts.current.get(key) === controller) aborts.current.delete(key);
      }
    },
    [patch],
  );

  /**
   * Adds a photo to a slot at `index` (0 the front, 1 the second photo), replacing whatever was
   * there. Returns the refusal decided on the phone, when there is one: nothing is sent then.
   */
  const add = useCallback(
    (slot: string, index: number, picked: PickedImage): 'wrong_type' | 'too_large' | null => {
      const refused = refuseOnPhone(picked);
      if (refused) return refused;
      const key = nextKey.current++;
      const old = (current.current[slot] ?? [])[index];
      if (old) {
        aborts.current.get(old.key)?.abort();
        if (old.fileId) void deleteFile(old.fileId);
      }
      const entry: DocPhoto = { ...BLANK, key, picked, phase: 'preparing', previewUri: picked.uri };
      setSlots((all) => {
        const list = [...(all[slot] ?? [])];
        if (index < list.length) list[index] = entry;
        else list.push(entry);
        return { ...all, [slot]: list };
      });
      void run(slot, key, picked);
      return null;
    },
    [run],
  );

  const find = (slot: string, index: number) => (current.current[slot] ?? [])[index];

  /** Stops a moving upload and forgets the row (its file record is deleted). */
  const cancel = useCallback(
    (slot: string, index: number) => {
      const p = find(slot, index);
      if (!p) return;
      aborts.current.get(p.key)?.abort();
      if (p.fileId) void deleteFile(p.fileId);
      drop(slot, p.key);
    },
    [drop],
  );

  /** "Try again" resends the same photo with a new file record. */
  const retry = useCallback(
    (slot: string, index: number) => {
      const p = find(slot, index);
      if (!p?.picked) return;
      if (p.fileId) void deleteFile(p.fileId);
      patch(slot, p.key, { ...BLANK, phase: 'preparing', previewUri: p.picked.uri });
      void run(slot, p.key, p.picked);
    },
    [patch, run],
  );

  /** Removes a photo from the phone and from Tatva (P-06 "Remove document, confirm"). */
  const remove = useCallback(
    async (slot: string, index: number) => {
      const p = find(slot, index);
      if (!p) return;
      aborts.current.get(p.key)?.abort();
      if (p.fileId) await deleteFile(p.fileId);
      drop(slot, p.key);
    },
    [drop],
  );

  /** Empties a slot: a changed document kind, or "Upload another" after a refusal. */
  const clearSlot = useCallback((slot: string) => {
    for (const p of current.current[slot] ?? []) {
      aborts.current.get(p.key)?.abort();
      if (p.fileId) void deleteFile(p.fileId);
    }
    setSlots((all) => ({ ...all, [slot]: [] }));
  }, []);

  /** Puts the files of a device draft back as Ready (no local preview: the owner view opens). */
  const restore = useCallback((slot: string, photos: DraftPhoto[]) => {
    const list = photos.map<DocPhoto>((d) => ({
      ...BLANK,
      key: nextKey.current++,
      picked: null,
      phase: 'ready',
      fileId: d.fileId,
      size: d.size,
    }));
    setSlots((all) => ({ ...all, [slot]: list }));
  }, []);

  const all = Object.values(slots).flat();
  return {
    slots,
    photos: (slot: string) => slots[slot] ?? [],
    add,
    cancel,
    retry,
    remove,
    clearSlot,
    restore,
    /** Transfers that would stop if the screen closed ("Leaving while uploading"). */
    moving: all.filter((p) => MOVING.has(p.phase)).length,
    busy: all.some((p) => WORKING.has(p.phase)),
  };
}

export type DocumentUploads = ReturnType<typeof useDocumentUploads>;

/**
 * One pill per slot (main sheet PL): "Not added" until every photo is Ready; a refused file reads
 * "Not accepted"; a failed upload keeps "Not added" (PROPOSED: nothing was added).
 */
export function slotPillFor(photos: UploadRowState[]): {
  key: 'not_added' | 'uploading' | 'checking' | 'ready' | 'system_refused';
  percent?: number;
} {
  if (photos.some((p) => p.phase === 'blocked')) return { key: 'system_refused' };
  const moving = photos.find((p) => MOVING.has(p.phase));
  if (moving) return { key: 'uploading', percent: Math.round(moving.progress * 100) };
  if (photos.some((p) => p.phase === 'checking')) return { key: 'checking' };
  if (photos.length > 0 && photos.every((p) => p.phase === 'ready')) return { key: 'ready' };
  return { key: 'not_added' };
}

/** Every photo of the slot is in and accepted by the scan. */
export const slotReady = (photos: UploadRowState[]) =>
  photos.length > 0 && photos.every((p) => p.phase === 'ready' && !!p.fileId);
