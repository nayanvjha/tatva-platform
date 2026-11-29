import { CanvasElement, CanvasOp } from '@tatva/contracts';
import { File, Paths } from 'expo-file-system';
import { z } from 'zod';
import { cacheFileName } from '../offline-cache';

/**
 * G-17: the phone's copy of an open canvas (as the A4 editor's `canvas-store.ts`): the elements, the
 * server version they are based on, and the ops not yet accepted. In the documents directory with no
 * expiry, because it may hold unsaved work; element JSON and file ids only, never a signed link.
 * Removed on sign-out with the rest of the documents copies (`dropAllKeptCanvases`).
 */
export const KeptDocSchema = z
  .object({
    version: z.number().int().min(1),
    elements: z.array(CanvasElement),
    pending: z.array(CanvasOp),
  })
  .strict();
export type KeptDoc = z.infer<typeof KeptDocSchema>;

const PREFIX = 'canvasdoc:';
const fileFor = (docId: string) =>
  new File(Paths.document, cacheFileName(`${PREFIX}${docId}`).replace('discovery', 'canvasdoc'));

export async function readKeptDoc(docId: string): Promise<KeptDoc | null> {
  try {
    const f = fileFor(docId);
    if (!f.exists) return null;
    const parsed = KeptDocSchema.safeParse(JSON.parse(await f.text()));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function writeKeptDoc(docId: string, value: KeptDoc): void {
  try {
    const f = fileFor(docId);
    if (!f.exists) f.create();
    f.write(JSON.stringify(value));
  } catch {
    // Nothing kept: never blocks the editor.
  }
}

export function dropKeptDoc(docId: string): void {
  try {
    const f = fileFor(docId);
    if (f.exists) f.delete();
  } catch {
    // Nothing to forget.
  }
}
