import { getRandomValues, randomUUID } from 'expo-crypto';

/**
 * React Native (Hermes) has no Web Crypto. Request ids and idempotency keys come from
 * `uuidV4` in @tatva/core, which needs `crypto.randomUUID` or `crypto.getRandomValues` and
 * refuses to fall back to Math.random. expo-crypto supplies both from the platform's secure
 * random source. Imported first by the root layout, before anything can make a request.
 */
type WebCrypto = { getRandomValues?: unknown; randomUUID?: unknown };
const g = globalThis as { crypto?: WebCrypto };
if (!g.crypto?.getRandomValues || !g.crypto.randomUUID) {
  g.crypto = { ...(g.crypto ?? {}), getRandomValues, randomUUID };
}
