import type { PartSpec, PartSpecPart } from '@tatva/contracts';
import { CODE_FINISHES } from '../finishes';
import { canonicalJson } from '../generate-v2/rng';

/** The compiler that turns a spec into an executor program (AHS-P02.3 owns it; bumped there). */
export const COMPILER_VERSION = 'parts-compiler@1';
/**
 * The finish table a program takes its colours from. Bump it when `CODE_FINISHES` changes ids
 * or colours; `spec-hash.test.ts` pins the fingerprint so a change cannot slip through.
 */
export const FINISH_TABLE_VERSION = 'code-finishes@1';

/** The fingerprint `FINISH_TABLE_VERSION` names (ids and colours, in order). */
export const finishTableFingerprint = () => canonicalJson(CODE_FINISHES.map((f) => [f.id, f.hex]));

async function sha256Hex(text: string): Promise<string> {
  const d = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface SpecHashVersions {
  compiler_version?: string;
  finish_table_version?: string;
}

/**
 * The content address of a part spec's geometry (doc 19 section 8): sha256 of the canonical JSON
 * of the spec, its family version, the compiler version and the finish table version. Any of the
 * four changing changes the hash, so a cached artefact is never reused for a different program.
 */
export function specHash(spec: PartSpec, v: SpecHashVersions = {}): Promise<string> {
  return sha256Hex(
    canonicalJson({
      part_spec: spec,
      family_version: spec.family_version,
      compiler_version: v.compiler_version ?? COMPILER_VERSION,
      finish_table_version: v.finish_table_version ?? FINISH_TABLE_VERSION,
    }),
  );
}

/**
 * A part's geometry in canonical form (frame and operations), for the `preserve` check. AHS-P02.3
 * may replace this with per-part program text (`emitPart`); the compiler is deterministic, so both
 * answer the same question.
 */
export const partGeometryKey = (p: PartSpecPart): string =>
  canonicalJson({ frame: p.frame, ops: p.ops });
