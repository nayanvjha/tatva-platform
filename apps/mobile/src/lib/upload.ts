import { CreateFileResult, FileStatus, MAX_UPLOAD_BYTES, type FilePurpose } from '@tatva/contracts';
import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import { File, UploadType } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useRef, useState } from 'react';
import { z } from 'zod';
import { api, ApiError, NetworkError } from './api';

/** Client resize before upload (spec P5): long edge 3000 px, JPEG 0.85; HEIC becomes JPEG. */
const MAX_EDGE = 3000;
const COMPRESS = 0.85;
/** 08 §2.7: the client polls status every 2 seconds while a tile shows "Checking". */
const POLL_MS = 2_000;
const POLL_LIMIT_MS = 90_000;

export interface PickedImage {
  uri: string;
  width: number;
  height: number;
}

export interface PreparedImage {
  uri: string;
  size: number;
  sha256: string;
  mime: 'image/jpeg';
}

export type UploadPhase =
  'idle' | 'preparing' | 'uploading' | 'checking' | 'ready' | 'held' | 'blocked' | 'failed';

export interface UploadState {
  phase: UploadPhase;
  /** 0 to 1 while uploading. */
  progress: number;
  fileId: string | null;
  /** Local preview of the picked image. */
  previewUri: string | null;
  size: number | null;
  /** Why it failed, in the user's words (06 §12.39 failed reasons). */
  message: string | null;
}

const IDLE: UploadState = {
  phase: 'idle',
  progress: 0,
  fileId: null,
  previewUri: null,
  size: null,
  message: null,
};

const hex = (buf: ArrayBuffer) =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

/** Resizes, re-encodes as JPEG (dropping the camera's metadata) and hashes the bytes. */
export async function prepareImage(picked: PickedImage): Promise<PreparedImage> {
  const context = ImageManipulator.manipulate(picked.uri);
  const longEdge = Math.max(picked.width, picked.height);
  if (longEdge > MAX_EDGE) {
    context.resize(picked.width >= picked.height ? { width: MAX_EDGE } : { height: MAX_EDGE });
  }
  const rendered = await context.renderAsync();
  const saved = await rendered.saveAsync({ compress: COMPRESS, format: SaveFormat.JPEG });
  const file = new File(saved.uri);
  const bytes = await file.arrayBuffer();
  return {
    uri: saved.uri,
    size: bytes.byteLength,
    // The native digest takes a typed array; an ArrayBuffer is refused at runtime.
    sha256: hex(await digest(CryptoDigestAlgorithm.SHA256, new Uint8Array(bytes))),
    mime: 'image/jpeg',
  };
}

export class UploadFailed extends Error {
  constructor(readonly userMessage: string) {
    super(userMessage);
  }
}

function failureMessage(err: unknown): string {
  if (err instanceof UploadFailed) return err.userMessage;
  if (err instanceof NetworkError)
    return 'The upload stopped. Check your connection and try again.';
  if (err instanceof ApiError) {
    if (err.code === 'FILE_TOO_LARGE') return 'This photo is over 15 MB. Choose a smaller one.';
    if (err.code === 'FILE_TYPE_NOT_ALLOWED') return 'Use a JPEG, PNG or WebP photo.';
    if (err.code === 'UPLOAD_MISSING') return 'The upload did not finish. Try again.';
    if (err.code === 'RATE_LIMITED') return 'Too many uploads in the last hour. Try again later.';
  }
  return "We couldn't upload this photo. Try again.";
}

const settle = (s: FileStatus): UploadPhase | null =>
  s.scan_status === 'blocked'
    ? 'blocked'
    : s.moderation_status === 'flagged' || s.moderation_status === 'removed'
      ? 'held'
      : s.ready
        ? 'ready'
        : null;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One image through the pipeline (08 §2.7): POST /files, presigned multipart POST straight to
 * storage with progress, POST /files/{id}/complete, then status polling until the worker has
 * decided. Retry starts again with a new file record; the abandoned one is purged by J-15.
 */
export function useImageUpload(purpose: Exclude<FilePurpose, 'data_export'>) {
  const [state, setState] = useState<UploadState>(IDLE);
  const abort = useRef<AbortController | null>(null);
  const last = useRef<PickedImage | null>(null);

  const run = useCallback(
    async (picked: PickedImage): Promise<UploadState> => {
      last.current = picked;
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      let current: UploadState = { ...IDLE, phase: 'preparing', previewUri: picked.uri };
      const update = (patch: Partial<UploadState>) => {
        current = { ...current, ...patch };
        if (!controller.signal.aborted) setState(current);
      };
      update({});
      try {
        const prepared = await prepareImage(picked);
        if (prepared.size > MAX_UPLOAD_BYTES) {
          throw new UploadFailed('This photo is over 15 MB. Choose a smaller one.');
        }
        update({ size: prepared.size, phase: 'uploading' });
        const created = await api.request('/files', {
          method: 'POST',
          body: {
            purpose,
            mime: prepared.mime,
            size_bytes: prepared.size,
            sha256: prepared.sha256,
          },
          schema: CreateFileResult,
        });
        update({ fileId: created.file_id });
        const task = new File(prepared.uri).createUploadTask(created.upload.url, {
          httpMethod: 'POST',
          uploadType: UploadType.MULTIPART,
          fieldName: 'file',
          mimeType: prepared.mime,
          parameters: created.upload.fields,
          signal: controller.signal,
          onProgress: ({ bytesSent, totalBytes }) => {
            if (totalBytes > 0) update({ progress: Math.min(1, bytesSent / totalBytes) });
          },
        });
        const sent = await task.uploadAsync();
        if (sent.status < 200 || sent.status >= 300) {
          throw new UploadFailed('The upload stopped. Check your connection and try again.');
        }
        update({ progress: 1, phase: 'checking' });
        let status = await api.request(`/files/${created.file_id}/complete`, {
          method: 'POST',
          schema: FileStatus,
        });
        const started = Date.now();
        while (settle(status) === null && Date.now() - started < POLL_LIMIT_MS) {
          await wait(POLL_MS);
          if (controller.signal.aborted) return current;
          status = await api.request(`/files/${created.file_id}/status`, { schema: FileStatus });
        }
        update({ phase: settle(status) ?? 'checking' });
      } catch (err) {
        if (controller.signal.aborted) return current;
        update({ phase: 'failed', message: failureMessage(err) });
      }
      return current;
    },
    [purpose],
  );

  const retry = useCallback(
    () => (last.current ? run(last.current) : Promise.resolve(IDLE)),
    [run],
  );

  /** Cancels an upload in flight, or forgets a finished one (and deletes its record). */
  const reset = useCallback(async () => {
    abort.current?.abort();
    const id = state.fileId;
    setState(IDLE);
    if (id && state.phase !== 'ready') {
      await api
        .request(`/files/${id}`, { method: 'DELETE', schema: z.undefined() })
        .catch(() => undefined);
    }
  }, [state.fileId, state.phase]);

  return { state, run, retry, reset };
}

/** Opens the photo library or the camera; `null` when the person cancels or denies access. */
export async function pickImage(
  source: 'library' | 'camera',
): Promise<PickedImage | 'denied' | null> {
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    quality: 1,
    exif: false,
    allowsEditing: false,
  };
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return 'denied';
  }
  const result =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync(options);
  const asset = result.canceled ? null : result.assets[0];
  return asset ? { uri: asset.uri, width: asset.width, height: asset.height } : null;
}
