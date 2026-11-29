import {
  type DetectedWall,
  detectSketchWalls,
  detectWalls,
  DXF_READ_LIMITS,
  DxfReadError,
  joinWallEnds,
  type PlanReading,
  readDxfPlan,
  readPdfVector,
  segmentsFromPdfOperators,
  toGrey,
} from '@tatva/design';

/**
 * Uploaded plans stay in this browser (spec §3.2, §11): the file becomes an object URL used as the
 * canvas underlay, and nothing is sent anywhere. PDFs are drawn from their first page with pdf.js.
 * BF-080: the image is also kept in this browser's IndexedDB (`store.ts` `saveUnderlayImage`).
 */

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const ACCEPT = 'image/png,image/jpeg,application/pdf';
/** G-21: with `features.plan_input` on, DXF drawings are read too (DWG is refused with a reason). */
export const ACCEPT_WITH_DXF = `${ACCEPT},.dxf,application/dxf,image/vnd.dxf,.dwg`;
/** G-21 (D-AE-07): DWG needs a conversion vendor, so it is not read. */
export const DWG_NOT_AVAILABLE =
  'DWG: not available yet. Save as DXF or PDF from your drawing program.';
/** G-21: multi-page PDFs are offered page by page up to this many pages (`plans.input.max_pdf_pages`). */
export const MAX_PDF_PAGES = 50;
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
  /** G-21: walls read from the PDF page's drawn lines, in this image's pixels (null: none found). */
  vectorWalls?: DetectedWall[] | null;
  /** G-21: the PDF's page count and the page used. */
  pages?: number;
  page?: number;
}

export type LoadResult =
  | { ok: true; image: LoadedPlanImage }
  | { ok: true; dxf: PlanReading; name: string }
  | { ok: false; reason: string };

export async function sniff(file: Blob): Promise<'png' | 'jpeg' | 'pdf' | 'dxf' | 'dwg' | null> {
  const b = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf';
  const head = String.fromCharCode(...b);
  // DWG files start with their version, AC1009 to AC1032.
  if (/^AC10\d\d/.test(head)) return 'dwg';
  // ASCII DXF: a group code 0 then SECTION (comments with code 999 may come first).
  if (/^\s*(999\r?\n[^\n]*\r?\n\s*)?0\r?\nSECTION/.test(head)) return 'dxf';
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
  opts: { planInput?: boolean; page?: number } = {},
): Promise<LoadResult> {
  if (file.size > MAX_UPLOAD_BYTES)
    return { ok: false, reason: 'That file is over 20 MB. Save a smaller copy and try again.' };
  onStage('Checking the file');
  const kind = await sniff(file);
  if (opts.planInput && kind === 'dwg') return { ok: false, reason: DWG_NOT_AVAILABLE };
  if (opts.planInput && kind === 'dxf') {
    if (file.size > DXF_READ_LIMITS.maxBytes)
      return {
        ok: false,
        reason: 'That DXF is over 10 MB. Save only the plan layers and try again.',
      };
    onStage('Reading the drawing');
    try {
      const reading = readDxfPlan(await file.text());
      if (!reading.walls.length)
        return { ok: false, reason: 'We could not find walls. Try drawing them over the picture.' };
      return { ok: true, dxf: reading, name: file.name };
    } catch (e) {
      const code = e instanceof DxfReadError ? e.code : 'not_dxf';
      return {
        ok: false,
        reason:
          code === 'binary'
            ? 'This is a binary DXF. Save it as an ASCII DXF and try again.'
            : code === 'too_many_entities' || code === 'too_large'
              ? 'This drawing is too large to read here. Save only the plan layers and try again.'
              : 'This DXF could not be read. Save it again from your drawing program and try again.',
      };
    }
  }
  if (!kind || kind === 'dxf' || kind === 'dwg')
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
      const pages = doc.numPages;
      const pageNo = Math.max(1, Math.min(opts.page ?? 1, pages, MAX_PDF_PAGES));
      onStage(`Drawing page ${pageNo}`);
      const page = await withTimeout(doc.getPage(pageNo));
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
      // G-21: the page's drawn lines first (a CAD export has exact walls); the picture is read only
      // when none are found. Text on the page is never read as a dimension.
      let vectorWalls: DetectedWall[] | null = null;
      if (opts.planInput) {
        onStage('Reading the drawn lines');
        try {
          const list = await withTimeout(page.getOperatorList());
          const segs = segmentsFromPdfOperators(
            list.fnArray,
            list.argsArray,
            pdfjs.OPS,
            vp.transform as [number, number, number, number, number, number],
          );
          const reading = readPdfVector(segs, { width: canvas.width, height: canvas.height });
          vectorWalls = reading.walls.length
            ? reading.walls.map((w) => ({
                x1: w.a.x,
                y1: w.a.y,
                x2: w.b.x,
                y2: w.b.y,
                thickness_px: w.thickness,
                confidence: w.confidence,
              }))
            : null;
        } catch {
          vectorWalls = null;
        }
      }
      await doc.destroy();
      onStage(pages > 1 ? `Using page ${pageNo} of ${pages}` : 'Page ready');
      return {
        ok: true,
        image: {
          url: URL.createObjectURL(blob),
          blob,
          width: canvas.width,
          height: canvas.height,
          name: file.name,
          vectorWalls,
          pages,
          page: pageNo,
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
  /** G-21: a photo of a hand sketch (lighter, thinner lines; lower confidence). */
  sketch = false,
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
  const found = joinWallEnds(
    sketch ? detectSketchWalls(grey) : detectWalls(grey),
    Math.max(4, Math.round(Math.min(w, h) * 0.01)),
  );
  return found.map((d) => ({
    ...d,
    x1: d.x1 / k,
    y1: d.y1 / k,
    x2: d.x2 / k,
    y2: d.y2 / k,
    thickness_px: d.thickness_px / k,
  }));
}
