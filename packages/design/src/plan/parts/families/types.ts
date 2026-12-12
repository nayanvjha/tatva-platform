import type {
  PartCheckFinding,
  PartFamily,
  PartRole,
  PartSpecParams,
  PartSpecPart,
} from '@tatva/contracts';

/**
 * AHS-P03.2 (doc 21 `ParamDef.drives`): one measure of the parts a param drives. `part_id_pattern`
 * is a regular expression over part ids; `axis` is in the piece's local frame (x width, y depth,
 * z up); `size` is the part box's extent on that axis, `position` its minimum corner. Declared by
 * the family, and `dimension.test.ts` checks every declaration against the generator both ways
 * (each declared measure moves when the param moves, and nothing undeclared does).
 */
export interface ParamDrive {
  part_id_pattern: string;
  axis: 'x' | 'y' | 'z';
  measure: 'size' | 'position';
}

/**
 * AHS-P02.8 (doc 20 G-06, G-07): a pair of parts the family declares as meeting. `a` and `b` are
 * regular expressions over part ids; every pair of distinct parts matching them is declared.
 * `contact`: the two parts must share a face (gap at most the G-07 tolerance, with area);
 * `load_path` makes a missing contact an error instead of a warning. `joint`: the two parts may
 * intersect (a dowel in a hole), so G-06 skips them.
 */
export interface PartJoin {
  a: string;
  b: string;
  kind: 'contact' | 'joint';
  load_path?: boolean;
}

/**
 * AHS-P04.1 (doc 21 section 3): where a param's range and default come from. `S` a sourced
 * standard (cited), `A` a Tatva assumption already in code, `TBS` to be sourced. Every `A` and
 * `TBS` figure is labelled `estimate`; Tatva AI never proposes a value, the person types it.
 */
export type ParamBasis = 'S' | 'A' | 'TBS';

/**
 * AHS-P04.1 (doc 21 `ParamDef`): one param of a family. `min`/`max` are the range the generator
 * refuses outside (PS-03); `advised` is a narrower sourced or assumed range that only warns
 * (PS-12), with the rule id that owns it. `choices` lists the words of a word-valued param.
 */
export interface ParamDef {
  key: string;
  unit: 'mm' | 'count' | 'choice';
  min: number | null;
  max: number | null;
  default: number | string | null;
  choices?: readonly string[];
  advised?: { min: number | null; max: number | null; rule: string };
  basis: ParamBasis;
  source: string;
  label: 'sourced' | 'estimate';
}

/**
 * AHS-P04.1 (doc 21 section 8): the room in front of the piece needed to open its drawers or
 * pull out a chair, in mm, with findings for what is not sourced (a warning, never an error).
 */
export interface FrontSwing {
  mm: number;
  basis: string;
  findings: PartCheckFinding[];
}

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
  /**
   * AHS-P04.4: keys that are whole counts (`shelves`, `drawers`), not lengths. Every other key is
   * a length in millimetres, and the lengths of all families make up `PartParamName` (a design
   * test keeps them equal). Absent: every key is a length.
   */
  counts?: readonly string[];
  /**
   * AHS-P04.1: keys whose values are words (`pedestal: 'left'`), not lengths. Like `counts`, they
   * stay out of `PartParamName`, so Tatva AI never proposes them. Absent: none.
   */
  choices?: readonly string[];
  /** AHS-P04.1: every key's range, default and basis (doc 21 `ParamDef`). Absent: not declared. */
  params?: readonly ParamDef[];
  /** AHS-P04.1: room needed in front of the piece (doc 21 section 8). Absent: not declared. */
  frontSwing?(params: P): FrontSwing;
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
  /**
   * AHS-P03.2: what each param drives, by param key. `set_part_dimension` edits a part's size
   * only through the single param declared to drive that part, axis and size; none or several is
   * refused (`part.no_driving_param`), so there is no free per-part geometry edit. Absent: none.
   */
  drives?: Readonly<Record<string, readonly ParamDrive[]>>;
  /**
   * AHS-P02.8: the contacts and joints the family declares (G-06, G-07). Absent: none declared,
   * so G-07 has nothing to check and every overlap is unintended.
   */
  joins?: readonly PartJoin[];
  /**
   * AHS-P04.6 (AS-04): the roles a piece of this family cannot be without, with the least count
   * (a table's four legs). A spec with fewer is an assembly error. Absent: nothing required, so a
   * family that declares none (or is not registered) never raises AS-04.
   */
  requires?: readonly RoleRequirement[];
  /**
   * AHS-P09.4 (PS-16): what the compiler does with a profile op (`sweep`, `loft`, `revolve`) the
   * executor lacks. `bbox`: the family's profiles are decoration, so the op is drawn as its box
   * and the part is labelled "profile not shown" (a warning). Absent: refused (an error), because
   * the profile is the part's shape (a turned leg).
   */
  profileFallback?: 'bbox';
}

/** AHS-P04.6: at least `min` parts of `role` (AS-04). */
export interface RoleRequirement {
  role: PartRole;
  min: number;
}
