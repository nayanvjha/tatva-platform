import type { GenerationSpec, ProviderFeatures } from '@tatva/contracts';
import type { CompilerFragmentsV11 } from '../fragments';
import { styleV11, wallsLocked, type MaterialDetail } from '../knowledge';
import { NAMED_LEVELS_V10, preservationV10 } from '../sections-v10';
import { conceptStyle } from '../sections-v3';
import { compileV10, type V10Options } from './v10';
import type { SectionIdV3 } from './v3';
import type { CompileWarning } from './v2';

export interface V11Options extends Omit<V10Options, 'fragments'> {
  fragments: CompilerFragmentsV11;
  /**
   * T2 lock elements (compiler v12): true when a lock keeps the walls of the chosen design, so the
   * main colour goes on the largest surfaces except the walls. v11 never sets it.
   */
  lockedWalls?: boolean;
}

/** The material detail levels tried in order: where and local, where only, names only. */
export const MATERIAL_DETAIL_LEVELS_V11: readonly MaterialDetail[] = [2, 1, 0];

/**
 * Compiler v11 (T2-5, Tatva 2.0): v10 with the design knowledge in the `style` section
 * (`styleV11`): each palette colour's job from the core `paletteRoles` (walls about 60%, curtains,
 * upholstery and rugs about 30%, small accents about 10%; the walls job moves to "the largest surfaces
 * except the walls" when the member keeps the walls), and for up to three concept materials with
 * a material card, where each goes (only parts that cannot contradict the preservation rules) and
 * the local Indian option. Records `compiler_version = 11`, prompt `c11`. v1 to v10 stay
 * byte-identical.
 *
 * Trimming (3800 characters): the design knowledge gives way first, so it never costs an unsure
 * room fact, a named list, the room logic or the member's words. In order: material places and
 * the local option with the style textures, without the textures, then one place each for up to
 * two materials with and without the textures; the first that needs no trimming at all wins. Else
 * the names-only form goes to v10's own trimming (unsure facts and textures as v3, then named
 * lists in v10's order, then the room logic). The palette jobs are always stated.
 */
export function compileV11(
  spec: GenerationSpec,
  features: ProviderFeatures,
  o: V11Options,
): { sections: { id: SectionIdV3; text: string }[]; warnings: CompileWarning[] } {
  const direction =
    spec.directions.find((d) => d.index === o.concept) ?? spec.directions[o.concept - 1];
  const s = conceptStyle(direction, spec);
  const lockedWalls = o.lockedWalls === true || wallsLocked(spec, o.keepList);
  const run = (detail: MaterialDetail, textures: boolean) =>
    compileV10(spec, features, {
      ...o,
      styleSection: (withTextures) =>
        styleV11(o.fragments, direction, s, o.styleName ?? null, spec, withTextures && textures, {
          detail,
          lockedWalls,
        }),
    });
  // With material places: accepted only when nothing at all is trimmed (no unsure room fact, room
  // logic or member word is lost) and v10 kept its full preservation section (v10 picks a shorter
  // named level without a `trimmed` warning, so the section itself is compared); the style
  // textures may give way to the places.
  const fullPreservation = preservationV10(
    o.fragments,
    spec,
    o.roomFacts ?? null,
    o.keepList,
    NAMED_LEVELS_V10[0],
  );
  for (const detail of MATERIAL_DETAIL_LEVELS_V11.slice(0, -1))
    for (const textures of [true, false]) {
      const r = run(detail, textures);
      const kept = r.sections.find((x) => x.id === 'preservation')?.text === fullPreservation;
      if (kept && !r.warnings.includes('trimmed')) return r;
    }
  return run(MATERIAL_DETAIL_LEVELS_V11[MATERIAL_DETAIL_LEVELS_V11.length - 1]!, true);
}
