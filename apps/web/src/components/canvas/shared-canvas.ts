import type { scene } from '@tatva/core';
import { tokens } from '@tatva/tokens';

/** G-15: the shared viewer draws on the light theme (the same colours as an export). */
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

export const sharedFileSrc = (token: string, fileId: string) =>
  `/api/v1/shared/canvas/${encodeURIComponent(token)}/files/${encodeURIComponent(fileId)}?variant=display`;
