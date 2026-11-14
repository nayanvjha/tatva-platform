import { type DetectedWall, detectWalls, joinWallEnds, toGrey } from '@tatva/design';

/**
 * Uploaded plans stay in this browser (spec §3.2, §11): the file becomes an object URL used as the
 * canvas underlay, and nothing is sent anywhere. PDFs are drawn from their first page with pdf.js.
 * BF-080: the image is also kept in this browser's IndexedDB (`store.ts` `saveUnderlayImage`).
 */

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const ACCEPT = 'image/png,image/jpeg,application/pdf';
/** Before calibration, one image pixel is taken as 10 mm (labelled "not scaled yet"). */
export const UNCALIBRATED_MM_PER_PX = 10;

/** Every PDF step gives up after 30 seconds with a clear message, never a spinner for ever. */
function withTimeout<T>(p: Promise<T>, ms = 30_000): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

export interface LoadedPlanImage {
  url: string;
  /** BF-080: the image behind `url`, kept in the browser so a reopened plan shows it again. For a
   * PDF this is the drawn page (PNG), the image the plan is traced on. */
  blob: Blob;
  width: number;
  height: number;
  name: string;
}

export type LoadResult = { ok: true; image: LoadedPlanImage } | { ok: false; reason: string };

async function sniff(file: File): Promise<'png' | 'jpeg' | 'pdf' | null> {
  const b = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf';
  return null;
}

function imageSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error('decode'));
    img.src = url;
  });
}

export async function loadPlanFile(
  file: File,
  onStage: (s: string) => void = () => {},
): Promise<LoadResult> {
  if (file.size > MAX_UPLOAD_BYTES)
    return { ok: false, reason: 'That file is over 20 MB. Save a smaller copy and try again.' };
  onStage('Checking the file');
  const kind = await sniff(file);
  if (!kind)
    return {
      ok: false,
      reason:
        'Only PNG, JPG and PDF files can be used. DWG or DXF files: save the drawing as a PDF first.',
    };
  if (kind === 'pdf') {
    onStage('Loading the PDF reader');
    try {
      const pdfjs = await withTimeout(import('pdfjs-dist'));
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();
      onStage('Opening the PDF');
      const doc = await withTimeout(
        pdfjs.getDocument({
          data: new Uint8Array(await file.arrayBuffer()),
          isEvalSupported: false,
        }).promise,
      );
      onStage('Drawing page 1');
      const page = await withTimeout(doc.getPage(1));
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(4, 2_400 / Math.max(base.width, base.height));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) return { ok: false, reason: 'This browser could not draw the PDF page.' };
      // Print intent draws without animation frames, so a background tab does not stall it.
      await withTimeout(
        page.render({ canvas, canvasContext: ctx, viewport: vp, intent: 'print' }).promise,
      );
      const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      if (!blob) return { ok: false, reason: 'This browser could not draw the PDF page.' };
      const pages = doc.numPages;
      await doc.destroy();
      onStage(pages > 1 ? `Using page 1 of ${pages}` : 'Page ready');
      return {
        ok: true,
        image: {
          url: URL.createObjectURL(blob),
          blob,
          width: canvas.width,
          height: canvas.height,
          name: file.name,
        },
      };
    } catch {
      return {
        ok: false,
        reason:
          'The PDF could not be read in this browser. Save the plan page as a PNG or JPG and upload that.',
      };
    }
  }
  onStage('Opening the image');
  const url = URL.createObjectURL(file);
  try {
    const { width, height } = await imageSize(url);
    return { ok: true, image: { url, blob: file, width, height, name: file.name } };
  } catch {
    URL.revokeObjectURL(url);
    return { ok: false, reason: 'The image could not be opened. Try another file.' };
  }
}

/** Runs the experimental wall finder on the image; coordinates come back in image pixels. */
export async function findWalls(
  url: string,
  width: number,
  height: number,
): Promise<DetectedWall[]> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    const timer = setTimeout(() => reject(new Error('timeout')), 10_000);
    el.onload = () => {
      clearTimeout(timer);
      resolve(el);
    };
    el.onerror = () => {
      clearTimeout(timer);
      reject(new Error('decode'));
    };
    el.src = url;
  });
  const k = Math.min(1, 1_600 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * k));
  const h = Math.max(1, Math.round(height * k));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.drawImage(img, 0, 0, w, h);
  const grey = toGrey(ctx.getImageData(0, 0, w, h).data, w, h);
  const found = joinWallEnds(detectWalls(grey), Math.max(4, Math.round(Math.min(w, h) * 0.01)));
  return found.map((d) => ({
    ...d,
    x1: d.x1 / k,
    y1: d.y1 / k,
    x2: d.x2 / k,
    y2: d.y2 / k,
    thickness_px: d.thickness_px / k,
  }));
}
