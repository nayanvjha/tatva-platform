const HEX = /^#[0-9a-fA-F]{6}$/;

/** "#efe6d6" to "#EFE6D6"; anything that is not a six-digit hex gives null. */
export function normaliseHex(hex: string | null | undefined): string | null {
  if (!hex || !HEX.test(hex)) return null;
  return hex.toUpperCase();
}
