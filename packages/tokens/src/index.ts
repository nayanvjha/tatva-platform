export { tokens, type Tokens } from './generated';
export { contrastRatio, relativeLuminance } from './contrast';

/**
 * Converts a token letter-spacing such as "-0.02em" into points for a given font size.
 * React Native has no `em` unit; the web uses the token string as is.
 */
export function emToPx(letterSpacing: string, fontSize: number): number {
  const match = /^(-?\d*\.?\d+)em$/.exec(letterSpacing);
  if (!match?.[1]) {
    throw new Error(`Unsupported letter-spacing token: ${letterSpacing}`);
  }
  return Number((Number(match[1]) * fontSize).toFixed(3));
}
