import { tokens } from '@tatva/tokens';

/**
 * G-17: the canvas colour names (the same names as the web editor and the export renderer) on the
 * light theme tokens. A swatch's own hex is the item's data and is drawn as it is.
 */
const C = tokens.color;
export const CANVAS_COLOURS: Record<string, string> = {
  ink: C['ink-1'],
  muted: C['ink-2'],
  accent: C.brand,
  sage: C['forest-hover'],
  clay: C['gold-deep'],
  sand: C['chalk-2'],
  sky: C['dark-info'],
  rose: C['err-soft'],
  white: C.surface,
};
export const PAPER = C['chalk-3'];
export const BADGE_BG = C['ink-1'];
export const BADGE_FG = C.white;

export function canvasColour(name: unknown, fallback: keyof typeof CANVAS_COLOURS): string {
  if (name === 'none') return 'transparent';
  return typeof name === 'string' && name in CANVAS_COLOURS
    ? CANVAS_COLOURS[name]!
    : CANVAS_COLOURS[fallback]!;
}

export const MATCH_WORDS: Record<string, string> = {
  exact: 'Exact product',
  similar: 'Similar product',
  ai_approximation: 'Tatva AI approximation',
  custom_concept: 'Custom concept',
};
