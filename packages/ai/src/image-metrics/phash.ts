import type { MetricValue } from '@tatva/contracts';

/**
 * ARD 12 `phash_v1`: the Hamming distance of two 64-bit perceptual hashes made by the MB-2 function
 * (`sharp-phash` on the display image, `apps/worker/src/media/features.ts`). The hashing stays in
 * the caller (it needs sharp); this is the distance. 0 identical; high in Conceptual by design.
 */
export const PHASH_METHOD = 'phash_v1';

export function hamming64(a: bigint, b: bigint): number {
  let x = BigInt.asUintN(64, a ^ b);
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

export function phashDistance(a: bigint, b: bigint): MetricValue {
  return { value: hamming64(a, b), method_version: PHASH_METHOD };
}
