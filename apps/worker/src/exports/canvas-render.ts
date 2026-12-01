import { scene } from '@tatva/core';
import { tokens } from '@tatva/tokens';

/** G-15: the export renderer lives in `@tatva/core` (shared with the web viewer); the worker draws on the light theme. */
const C = tokens.color;
export const EXPORT_PALETTE: scene.CanvasPalette = {
  ink: C['ink-1'],
  muted: C['ink-2'],
  accent: C.brand,
  sage: C['forest-hover'],
  clay: C['gold-deep'],
  sand: C['chalk-2'],
  sky: C['dark-info'],
  rose: C['err-soft'],
  white: C.surface,
  paper: C.white,
  badgeBg: C['ink-1'],
  badgeFg: C.white,
};
export const { wrap, exportPages, textRuns } = scene;
type SvgOpts = Omit<Parameters<typeof scene.canvasSvg>[2], 'palette'>;
export const canvasSvg = (
  els: Parameters<typeof scene.canvasSvg>[0],
  rect: scene.Rect,
  opts: SvgOpts,
) => scene.canvasSvg(els, rect, { ...opts, palette: EXPORT_PALETTE });
export const missingPageSvg = (rect: scene.Rect, scale: number) =>
  scene.missingPageSvg(rect, scale, EXPORT_PALETTE);
