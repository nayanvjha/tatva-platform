import type { AiOutputChecksSetting, ConceptChecks, PreservationMode } from '@tatva/contracts';
import sharp from 'sharp';
import phash from 'sharp-phash';
import { bitsToSigned64, hamming } from '../media/features';

/**
 * ARD 06 (task 14, R-11): the inline output checks of one generated concept. Starting thresholds
 * (seed 063) are ESTIMATES, not measured; P12 calibrates them. J-43 quality checks are separate.
 */
export const DEFAULT_OUTPUT_CHECKS: AiOutputChecksSetting = {
  min_short_edge: 512,
  aspect_tolerance: 0.03,
  blank_stddev_min: 4,
  // ARD 12 (decision 25 Nov 2026, 06-EVALUATION/02-BASELINE-2026-11-25): re-encodes of the Tatva
  // samples move the hash 0 to 2 bits, a recolour that keeps the layout 3 to 6 bits, so 6 would
  // discard Strict designs as "unchanged"; 3 still catches the photo sent back. Synthetic evidence.
  min_change_hamming: 3,
};

export interface OutputCheckResult {
  checks: ConceptChecks;
  ok: boolean;
  /** The output's perceptual hash (signed 64-bit), for logs and the next comparison. */
  phash: bigint | null;
  width: number;
  height: number;
}

/** The perceptual hash of an image (the MB-2 `sharp-phash` helper). */
export async function perceptualHash(bytes: Uint8Array): Promise<bigint> {
  return bitsToSigned64(await phash(Buffer.from(bytes)));
}

/**
 * Decodes the provider's bytes with sharp and checks: short edge >= `min_short_edge`; for strict and
 * flexible, |aspect_out / aspect_asked - 1| <= `aspect_tolerance` (the input's own shape when no
 * aspect was asked); not blank (luminance standard
 * deviation >= `blank_stddev_min`); not the input (phash hamming distance to the input display >=
 * `min_change_hamming`; skipped, and passed, when no input hash could be made). Undecodable bytes
 * fail every check.
 */
export async function checkOutput(
  bytes: Uint8Array,
  input: {
    width: number;
    height: number;
    phash: bigint | null;
    /**
     * ARD 12: the width over height the request asked for (the supported aspect nearest the photo).
     * The aspect check compares with it, because a provider can only return supported shapes: a
     * 644 by 1000 photo asked for 2:3 is 3.5 percent off its own shape by design, not a fault.
     */
    requestedAspect?: number | null;
  },
  mode: PreservationMode,
  s: AiOutputChecksSetting = DEFAULT_OUTPUT_CHECKS,
): Promise<OutputCheckResult> {
  const fail: OutputCheckResult = {
    checks: { size: false, aspect: false, blank: false, unchanged: false },
    ok: false,
    phash: null,
    width: 0,
    height: 0,
  };
  let width: number;
  let height: number;
  let stdev: number;
  let hash: bigint | null = null;
  try {
    const buf = Buffer.from(bytes);
    const meta = await sharp(buf).metadata();
    width = meta.width ?? 0;
    height = meta.height ?? 0;
    if (!width || !height) return fail;
    const stats = await sharp(buf).greyscale().stats();
    stdev = stats.channels[0]?.stdev ?? 0;
    hash = await perceptualHash(buf);
  } catch {
    return fail;
  }
  const size = Math.min(width, height) >= s.min_short_edge;
  const target = input.requestedAspect ?? input.width / input.height;
  const aspect =
    mode === 'conceptual' || Math.abs(width / height / target - 1) <= s.aspect_tolerance;
  const blank = stdev >= s.blank_stddev_min;
  const unchanged = input.phash === null || hamming(hash, input.phash) >= s.min_change_hamming;
  const checks = { size, aspect, blank, unchanged };
  return { checks, ok: size && aspect && blank && unchanged, phash: hash, width, height };
}

/** ARD 08: `ai.workspace.reference_copy_hamming` default (seed 065; an estimate, P12 calibrates). */
export const DEFAULT_REFERENCE_COPY_HAMMING = 12;

/**
 * ARD 08 (task 16): an output closer than `minHamming` bits to any reference picture is a copy of it.
 * Catches whole and near copies only; a copied sofa in a new room is not caught (known limit).
 */
export function copiedReference(
  output: bigint | null,
  references: readonly bigint[],
  minHamming: number,
): boolean {
  if (output === null) return false;
  return references.some((r) => hamming(output, r) < minHamming);
}
