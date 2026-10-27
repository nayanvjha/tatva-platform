import { thumbHashToDataURL } from 'thumbhash';

/**
 * The blurred stand-in for a photo that has not loaded (resolution R12, prompt 39.14): the real
 * pixels of the photo at about 32 px, never a flat colour and never a shimmer. The server sends
 * the hash as base64 (`placeholder_hash`, `21/08`); this turns it into a data URI that React
 * Native's `Image` can show today. MB-2 passes the same hash to `expo-image` `placeholder`
 * without changing any caller. Anything undecodable gives null, and the sunken ground shows.
 */
export function decodeThumbhashToDataUri(hash: string | null | undefined): string | null {
  if (!hash) return null;
  try {
    const binary = globalThis.atob(hash);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    if (bytes.length < 5) return null;
    return thumbHashToDataURL(bytes);
  } catch {
    return null;
  }
}
