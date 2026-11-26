import type { scene } from '@tatva/core';
import { tokens } from '@tatva/tokens';

/** G-15: the shared viewer's light palette (the same colours as an export). */
const C = tokens.color;
export const SHARED_CANVAS_PALETTE: scene.CanvasPalette = {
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

/**
 * G-15 gap close: the dark palette, as the editor reads it under the dark tokens (G-01). Text, card,
 * page and badge follow `theme.dark`; the named fills (accent, sage, clay, sand, sky, rose) are fixed
 * colours in both themes, as on the editor's canvas. The page draws both and shows one by the same
 * rules as `tatva-dark.css`, so while `dark_theme` is off the light drawing always shows.
 */
const D = tokens.theme.dark;
export const SHARED_CANVAS_PALETTE_DARK: scene.CanvasPalette = {
  ...SHARED_CANVAS_PALETTE,
  ink: D.text.primary,
  muted: D.text.secondary,
  white: D.surface.card,
  paper: D.bg.page,
  badgeBg: D.surface.inverse,
  badgeFg: D.text['on-inverse'],
};

export const sharedFileSrc = (token: string, fileId: string) =>
  `/api/v1/shared/canvas/${encodeURIComponent(token)}/files/${encodeURIComponent(fileId)}?variant=display`;
