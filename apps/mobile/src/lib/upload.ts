import {
  CreateFileResult,
  FileStatus,
  MAX_UPLOAD_BYTES,
  type FilePurpose,
  type ImageCrop,
} from '@tatva/contracts';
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
  /** The picker's type when it reports one (checked on the phone before anything is sent). */
  mimeType?: string | null;
  /** The original file's size in bytes when the picker reports it. */
  fileSize?: number | null;
  /**
   * MVP-T5: a crop chosen on the phone, cut from the pixels before the resize (the profile photo
   * has nowhere to store a crop). Kept on the picked image so Try again sends the same crop.
   */
  crop?: ImageCrop | null;
}

/** A normalised crop as whole pixels, never past the photo's edge and at least one pixel. */
export function cropPixels(
  crop: ImageCrop,
  width: number,
  height: number,
): { originX: number; originY: number; width: number; height: number } {
  const originX = Math.min(Math.max(0, Math.round(crop.x * width)), width - 1);
  const originY = Math.min(Math.max(0, Math.round(crop.y * height)), height - 1);
  return {
    originX,
    originY,
    width: Math.max(1, Math.min(Math.round(crop.w * width), width - originX)),
    height: Math.max(1, Math.min(Math.round(crop.h * height), height - originY)),
  };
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

/**
 * Crops when a crop was chosen, resizes, re-encodes as JPEG (dropping the camera's metadata) and
 * hashes the bytes. `fullSize` keeps every pixel (verification documents are sent as taken, D-P7-33); HEIC still becomes JPEG.
 */
export async function prepareImage(picked: PickedImage, fullSize = false): Promise<PreparedImage> {
  const context = ImageManipulator.manipulate(picked.uri);
  let { width, height } = picked;
  if (picked.crop) {
    const rect = cropPixels(picked.crop, picked.width, picked.height);
    context.crop(rect);
    ({ width, height } = rect);
  }
  const longEdge = Math.max(width, height);
  if (!fullSize && longEdge > MAX_EDGE) {
    context.resize(width >= height ? { width: MAX_EDGE } : { height: MAX_EDGE });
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

/**
 * Why a single upload stopped short. `too_large` and `wrong_type` are decided on the phone and
 * nothing is sent; `transfer` is the storage POST not finishing; `rejected` is anything else.
 */
export type UploadFailureKind = 'too_large' | 'wrong_type' | 'transfer' | 'rejected';

export class UploadFailed extends Error {
  constructor(
    readonly userMessage: string,
    readonly kind: UploadFailureKind = 'rejected',
  ) {
    super(userMessage);
  }
}

/** Types the picker may hand over that the phone can convert to JPEG (media-upload 23.3). */
export const PICKABLE_MIME = ['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/webp'];

/** Refused on the phone before any request: wrong type first, then over 15 MB as picked. */
export function refuseOnPhone(picked: PickedImage): 'wrong_type' | 'too_large' | null {
  const mime = picked.mimeType?.toLowerCase();
  if (mime && !PICKABLE_MIME.includes(mime)) return 'wrong_type';
  if (picked.fileSize != null && picked.fileSize > MAX_UPLOAD_BYTES) return 'too_large';
  return null;
}

export function failureMessage(err: unknown): string {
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

export interface UploadFileOptions {
  signal?: AbortSignal;
  /** Already prepared bytes (a retry): preparing is skipped. */
  prepared?: PreparedImage;
  /** No resize: verification documents keep their full size (D-P7-33). */
  fullSize?: boolean;
  onPhase?: (phase: 'preparing' | 'uploading' | 'checking') => void;
  /** 0 to 1 during the transfer to storage. */
  onProgress?: (progress: number) => void;
  /** The bytes are ready and nothing is sent yet; throw to stop here (a duplicate photo). */
  onPrepared?: (prepared: PreparedImage) => void;
  /** The file record exists (so the caller can delete it if it gives up). */
  onCreated?: (fileId: string) => void;
}

export interface UploadedFile {
  fileId: string;
  prepared: PreparedImage;
  /** The answer of `POST /files/{id}/complete`: usually still being checked. */
  status: FileStatus;
}

/**
 * One file through the 08 §2.7 pipeline, without waiting for the worker: prepare on the phone
 * (resize, JPEG, checksum), `POST /files`, the presigned multipart POST straight to storage with
 * progress, then `POST /files/{id}/complete`. Used by the profile photo hook and the portfolio
 * upload queue. Every call makes a new file record; an abandoned one is purged by J-15.
 */
export async function uploadFile(
  picked: PickedImage,
  purpose: Exclude<FilePurpose, 'data_export'>,
  options: UploadFileOptions = {},
): Promise<UploadedFile> {
  const { signal } = options;
  let prepared = options.prepared;
  if (!prepared) {
    options.onPhase?.('preparing');
    prepared = await prepareImage(picked, options.fullSize);
  }
  if (prepared.size > MAX_UPLOAD_BYTES) {
    throw new UploadFailed('This photo is over 15 MB. Choose a smaller one.', 'too_large');
  }
  options.onPrepared?.(prepared);
  options.onPhase?.('uploading');
  const created = await api.request('/files', {
    method: 'POST',
    body: { purpose, mime: prepared.mime, size_bytes: prepared.size, sha256: prepared.sha256 },
    schema: CreateFileResult,
  });
  options.onCreated?.(created.file_id);
  const task = new File(prepared.uri).createUploadTask(created.upload.url, {
    httpMethod: 'POST',
    uploadType: UploadType.MULTIPART,
    fieldName: 'file',
    mimeType: prepared.mime,
    parameters: created.upload.fields,
    signal,
    onProgress: ({ bytesSent, totalBytes }) => {
      if (totalBytes > 0) options.onProgress?.(Math.min(1, bytesSent / totalBytes));
    },
  });
  let sent: { status: number } | null;
  try {
    sent = await task.uploadAsync();
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new UploadFailed('The upload stopped. Check your connection and try again.', 'transfer');
  }
  if (!sent || sent.status < 200 || sent.status >= 300) {
    throw new UploadFailed('The upload stopped. Check your connection and try again.', 'transfer');
  }
  options.onProgress?.(1);
  options.onPhase?.('checking');
  const status = await api.request(`/files/${created.file_id}/complete`, {
    method: 'POST',
    schema: FileStatus,
  });
  return { fileId: created.file_id, prepared, status };
}

export const settle = (s: FileStatus): UploadPhase | null =>
  s.scan_status === 'blocked'
    ? 'blocked'
    : s.moderation_status === 'flagged' || s.moderation_status === 'removed'
      ? 'held'
      : s.ready
        ? 'ready'
        : null;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Polls `GET /files/{id}/status` every 2 seconds until the worker has decided (08 §2.7), for at
 * most 90 seconds; null when it is still checking then, or when `signal` aborts.
 */
export async function pollUntilSettled(
  fileId: string,
  first: FileStatus,
  signal?: AbortSignal,
): Promise<UploadPhase | null> {
  let status = first;
  const started = Date.now();
  while (settle(status) === null && Date.now() - started < POLL_LIMIT_MS) {
    await wait(POLL_MS);
    if (signal?.aborted) return null;
    status = await api.request(`/files/${fileId}/status`, { schema: FileStatus });
  }
  return settle(status);
}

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
        const uploaded = await uploadFile(picked, purpose, {
          signal: controller.signal,
          onPhase: (phase) => update({ phase }),
          onPrepared: (prepared) => update({ size: prepared.size }),
          onCreated: (fileId) => update({ fileId }),
          onProgress: (progress) => update({ progress }),
        });
        let status = uploaded.status;
        const started = Date.now();
        while (settle(status) === null && Date.now() - started < POLL_LIMIT_MS) {
          await wait(POLL_MS);
          if (controller.signal.aborted) return current;
          status = await api.request(`/files/${uploaded.fileId}/status`, { schema: FileStatus });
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
  return asset ? toPicked(asset) : null;
}

const toPicked = (asset: ImagePicker.ImagePickerAsset): PickedImage => ({
  uri: asset.uri,
  width: asset.width,
  height: asset.height,
  mimeType: asset.mimeType ?? null,
  fileSize: asset.fileSize ?? null,
});

export interface PickedImages {
  picked: PickedImage[];
  /** Chosen beyond `limit` where the system picker could not enforce it (dropped here). */
  dropped: number;
}

/**
 * The system photo picker in multi-select, limited to the free slots (media-upload "System /
 * Photo picker", P-14 "1 Slot limit, system picker"); selection order is kept. The library needs
 * no permission. `null` when the person cancels or chooses nothing. Where the picker cannot
 * enforce the limit, the extra photos are dropped and counted ("1 Slot limit, fallback Toast").
 */
export async function pickImages(limit: number): Promise<PickedImages | null> {
  if (limit <= 0) return null;
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 1,
    exif: false,
    allowsEditing: false,
    allowsMultipleSelection: true,
    selectionLimit: limit,
    orderedSelection: true,
  });
  if (result.canceled || result.assets.length === 0) return null;
  const picked = result.assets.map(toPicked);
  return { picked: picked.slice(0, limit), dropped: Math.max(0, picked.length - limit) };
}
