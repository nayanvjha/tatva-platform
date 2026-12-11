import type {
  PartCheckFinding,
  PartFamily,
  PartRole,
  PartSpecParams,
  PartSpecPart,
} from '@tatva/contracts';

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
  /**
   * The parts for resolved params. AHS-P03.1 stable id rule: an id comes from the part's role and
   * semantic position (`leg_fl`, `drawer_1`), never from an array index, so adding a drawer
   * appends `drawer_2` without renaming `drawer_1`, and removing one removes only its subtree.
   * A child names its `parent`, which comes earlier in the list.
   */
  parts(params: P): PartSpecPart[];
  /**
   * AHS-P03.1 (PS-14): roles whose parts must lie inside their parent's subtree (the parent and
   * its other descendants), for example a drawer inside its carcass. `error` only when the
   * family marks the containment a load path; otherwise a warning. Absent: nothing declared.
   */
  contains?: Readonly<Partial<Record<PartRole, 'warning' | 'error'>>>;
}
