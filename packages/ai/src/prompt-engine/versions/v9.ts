import type { GenerationSpec, ProviderFeatures } from '@tatva/contracts';
import type { CompilerFragmentsV9 } from '../fragments';
import { preservationV9, roomLogicV9 } from '../sections-v9';
import { INSTRUCTION_MAX } from './v2';
import { compileV4, type V4Options } from './v4';
import type { SectionIdV3 } from './v3';
import type { CompileWarning } from './v2';

export interface V9Options extends Omit<V4Options, 'fragments'> {
  fragments: CompilerFragmentsV9;
  /** RR-5: what the member asked in the chat to keep unchanged (as v6 to v8). */
  keepList?: readonly string[] | null;
}

/**
 * Compiler v9 (AIA-6, after c8 on staging): v8 with
 * - a `preservation` section where strict keeps each main piece's type, size and place and only
 *   restyles it (a fabric wardrobe never becomes a built-in), flexible replaces a piece only with one
 *   of the same type and footprint, conceptual may change furniture types (the room keeps its use),
 *   and personal and sentimental items (photo walls, family photos, posters, banners, certificates,
 *   children's drawings, wall hangings, trophies) stay like sacred objects in every mode unless the
 *   member's words name one (`preservationV9`);
 * - a `room_logic` section from the reading's room kind (a bed makes a bedroom, a projector screen a
 *   seminar room or office), with no "nothing personal on display" and, in strict and flexible, no
 *   built-in storage or "fewer pieces" lines (`roomLogicV9`).
 * Records `compiler_version = 9`, prompt `c9`. v1 to v8 stay byte-identical. Trimming as v8: the
 * compact section (no furniture or fixed-element lists) when the full one would cut the member's
 * words or still be too long, then the room logic lines as a last resort.
 */
export function compileV9(
  spec: GenerationSpec,
  features: ProviderFeatures,
  o: V9Options,
): { sections: { id: SectionIdV3; text: string }[]; warnings: CompileWarning[] } {
  const roomLogic = roomLogicV9(o.fragments, spec, o.roomFacts ?? null);
  const run = (named: boolean) =>
    compileV4(spec, features, {
      ...o,
      overrides: {
        ...o.overrides,
        room_logic: roomLogic,
        preservation: preservationV9(o.fragments, spec, o.roomFacts ?? null, o.keepList, {
          named,
        }),
      },
    });
  const length = (r: { sections: { text: string }[] }) =>
    r.sections.filter((y) => y.text).reduce((n, y) => n + y.text.length + 1, -1);
  const full = run(true);
  if (!full.warnings.includes('trimmed')) return full;
  const words = (r: typeof full) =>
    r.sections.find((x) => x.id === 'user_instruction')?.text.length ?? 0;
  const compact = run(false);
  const best =
    words(compact) > words(full) ||
    (length(full) > INSTRUCTION_MAX && length(compact) < length(full))
      ? compact
      : full;
  if (length(best) <= INSTRUCTION_MAX) return best;
  return {
    ...best,
    sections: best.sections.map((x) => (x.id === 'room_logic' ? { ...x, text: '' } : x)),
  };
}
