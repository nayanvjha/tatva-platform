import { BoardCanvasView, Placement } from '@tatva/contracts';
import { File, Paths } from 'expo-file-system';
import { z } from 'zod';
import { cacheFileName } from '../offline-cache';

/**
 * B-04's copy on the phone (D-A4-16): the last canvas read, the document being edited, the server
 * version it is based on and whether it holds changes the server has not accepted, plus the last
 * zoom for "Returning, last zoom". Kept in the documents directory with no expiry, unlike the 24
 * hour read cache, because it may hold unsaved work. Removed when the board is deleted. Every
 * failure reads as "nothing kept"; a broken copy never blocks the editor.
 */
export const KeptCanvasSchema = z
  .object({
    view: BoardCanvasView,
    doc: z
      .object({
        orientation: z.enum(['landscape', 'portrait']),
        background: z.enum(['ivory', 'white', 'charcoal']),
        placements: z.array(Placement),
      })
      .strict(),
    base_version: z.number().int().min(0),
    dirty: z.boolean(),
    zoom: z
      .object({ fit: z.boolean(), scale: z.number(), x: z.number(), y: z.number() })
      .strict()
      .nullable(),
  })
  .strict();
export type KeptCanvas = z.infer<typeof KeptCanvasSchema>;

const fileFor = (boardId: string) =>
  new File(Paths.document, cacheFileName(`canvas:${boardId}`).replace('discovery', 'canvas'));

export async function readKept(boardId: string): Promise<KeptCanvas | null> {
  try {
    const file = fileFor(boardId);
    if (!file.exists) return null;
    const parsed = KeptCanvasSchema.safeParse(JSON.parse(await file.text()));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function writeKept(boardId: string, value: KeptCanvas): void {
  try {
    const file = fileFor(boardId);
    if (!file.exists) file.create();
    file.write(JSON.stringify(value));
  } catch {
    // A full or unavailable directory only means nothing is kept.
  }
}

export function dropKept(boardId: string): void {
  try {
    const file = fileFor(boardId);
    if (file.exists) file.delete();
  } catch {
    // Nothing to forget.
  }
}
