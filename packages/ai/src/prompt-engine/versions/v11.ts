import type { GenerationSpec, ProviderFeatures } from '@tatva/contracts';
import type { CompilerFragmentsV11 } from '../fragments';
import { styleV11, wallsLocked, type MaterialDetail } from '../knowledge';
import { sanitizeUserWords } from '../sanitize';
import { userInstruction } from '../sections';
import { NAMED_LEVELS_V10, preservationV10 } from '../sections-v10';
import { conceptStyle } from '../sections-v3';
import { roomLogicV9 } from '../sections-v9';
import { compileV10, type V10Options } from './v10';
import type { SectionIdV3 } from './v3';
import type { CompileWarning } from './v2';

export interface V11Options extends Omit<V10Options, 'fragments'> {
  fragments: CompilerFragmentsV11;
}

/** The material detail levels tried in order: where and local, where only, names only. */
export const MATERIAL_DETAIL_LEVELS_V11: readonly MaterialDetail[] = [2, 1, 0];

/**
 * Compiler v11 (T2-5, Tatva 2.0): v10 with the design knowledge in the `style` section
 * (`styleV11`): each palette colour's job from the core `paletteRoles` (walls about 60%, large
 * soft surfaces about 30%, small accents about 10%; the walls job moves to "the largest surfaces
 * except the walls" when the member keeps the walls), and for up to three concept materials with
 * a material card, where each goes (only parts that cannot contradict the preservation rules) and
 * the local Indian option. Records `compiler_version = 11`, prompt `c11`. v1 to v10 stay
 * byte-identical.
 *
 * Trimming (3800 characters): the design knowledge gives way first, so it never costs a named
 * list, the room logic or the member's words. The first material detail level whose v10 result
 * keeps every named list of the preservation section, the room logic and all of the member's
 * words wins; when none does, the names-only level goes to v10's own trimming (named lists in
 * v10's order, then the room logic). The palette jobs are always stated.
 */
export function compileV11(
  spec: GenerationSpec,
  features: ProviderFeatures,
  o: V11Options,
): { sections: { id: SectionIdV3; text: string }[]; warnings: CompileWarning[] } {
  const direction =
    spec.directions.find((d) => d.index === o.concept) ?? spec.directions[o.concept - 1];
  const s = conceptStyle(direction, spec);
  const lockedWalls = wallsLocked(spec, o.keepList);
  const run = (detail: MaterialDetail) =>
    compileV10(spec, features, {
      ...o,
      styleSection: (withTextures) =>
        styleV11(o.fragments, direction, s, o.styleName ?? null, spec, withTextures, {
          detail,
          lockedWalls,
        }),
    });
  const fullPreservation = preservationV10(
    o.fragments,
    spec,
    o.roomFacts ?? null,
    o.keepList,
    NAMED_LEVELS_V10[0],
  );
  const fullWords = userInstruction(sanitizeUserWords(spec.prompt_text, o.promptMax ?? 1000).text);
  const hasLogic = roomLogicV9(o.fragments, spec, o.roomFacts ?? null) !== '';
  const text = (r: { sections: { id: SectionIdV3; text: string }[] }, id: SectionIdV3) =>
    r.sections.find((x) => x.id === id)?.text ?? '';
  const last = MATERIAL_DETAIL_LEVELS_V11.length - 1;
  for (let i = 0; i < last; i++) {
    const r = run(MATERIAL_DETAIL_LEVELS_V11[i]!);
    if (
      text(r, 'preservation') === fullPreservation &&
      text(r, 'user_instruction') === fullWords &&
      (!hasLogic || text(r, 'room_logic') !== '')
    )
      return r;
  }
  return run(MATERIAL_DETAIL_LEVELS_V11[last]!);
}
