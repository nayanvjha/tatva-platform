import type { PartCheckFinding, PartFamily, PartSpecParams, PartSpecPart } from '@tatva/contracts';

/**
 * A parametric family generator (doc 21 section 2): params in, parts out, written by code only.
 * `version` (`table@1`) is stored as `family_version`; a new version is a new generator, and a
 * stored spec keeps the version that wrote it until an `upgrade: true` edit.
 */
export interface FamilyGenerator<P extends PartSpecParams = PartSpecParams> {
  family: PartFamily;
  version: string;
  /** Every key the family takes. An unknown key is refused (PS-01). */
  keys: readonly string[];
  /** Params with defaults filled, or the findings that refuse them (PS-01, PS-03, G-12, PS-12). */
  resolve(params: PartSpecParams): { params: P | null; findings: PartCheckFinding[] };
  /** The parts for resolved params; ids are stable for the same params shape. */
  parts(params: P): PartSpecPart[];
}
