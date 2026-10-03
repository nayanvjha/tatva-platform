/**
 * Magic-byte type check (10 §6.2 step 4; T-4 MVP-D-096): the server, not the client, decides
 * what a file is. Only JPEG, PNG and WebP are accepted; anything else, including SVG, GIF, HEIC,
 * PDF, HTML and archives, is `null`.
 */
export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export const ALLOWED_IMAGE_MIME: readonly ImageMime[] = ['image/jpeg', 'image/png', 'image/webp'];

export function sniffImage(bytes: Uint8Array): ImageMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((b, i) => bytes[i] === b)) return 'image/png';
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}
