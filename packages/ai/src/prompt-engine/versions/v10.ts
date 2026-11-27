import type { GenerationSpec, ProviderFeatures } from '@tatva/contracts';
import type { CompilerFragmentsV10 } from '../fragments';
import { NAMED_LEVELS_V10, preservationV10 } from '../sections-v10';
import { roomLogicV9 } from '../sections-v9';
import { INSTRUCTION_MAX } from './v2';
import { compileV4, type V4Options } from './v4';
import type { SectionIdV3 } from './v3';
import type { CompileWarning } from './v2';

export interface V10Options extends Omit<V4Options, 'fragments'> {
  fragments: CompilerFragmentsV10;
  /** RR-5: what the member asked in the chat to keep unchanged (as v6 to v9). */
  keepList?: readonly string[] | null;
}

/**
 * Compiler v10 (AIA-7, after c9 on staging): v9 with
 * - each door the reading saw named by wall, side and covering ("the door on the back wall at the
 *   right, with its laminate marble-pattern covering") and kept exactly as it is in strict and
 *   flexible (shape, panels or flush face, covering, colour, handle); with no covering known it
 *   keeps its present face and style; conceptual keeps its place and size, the finish may change;
 * - small wall-mounted and hanging items (mirrors, wall clocks, wall shelves, hooks and hanging
 *   rails, switchboards) kept in place in strict (finish restyled only) and flexible (replaced only
 *   by the same type and size), named from the reading at any confidence; conceptual may change them.
 * Records `compiler_version = 10`, prompt `c10`. v1 to v9 stay byte-identical.
 *
 * Trimming: the first form that fits 3800 characters without cutting more of the member's words
 * than the most compact form does, trying in order every named list, then without the furniture
 * list, without the fixed-element list (v9's compact form), without the wall items, without the
 * doors (`NAMED_LEVELS_V10`). The general door and wall item rules, sacred and personal items are
 * never dropped. The room logic lines go only as a last resort, as in v9.
 */
export function compileV10(
  spec: GenerationSpec,
  features: ProviderFeatures,
  o: V10Options,
): { sections: { id: SectionIdV3; text: string }[]; warnings: CompileWarning[] } {
  const roomLogic = roomLogicV9(o.fragments, spec, o.roomFacts ?? null);
  const run = (level: number) =>
    compileV4(spec, features, {
      ...o,
      overrides: {
        ...o.overrides,
        room_logic: roomLogic,
        preservation: preservationV10(
          o.fragments,
          spec,
          o.roomFacts ?? null,
          o.keepList,
          NAMED_LEVELS_V10[level],
        ),
      },
    });
  const length = (r: { sections: { text: string }[] }) =>
    r.sections.filter((y) => y.text).reduce((n, y) => n + y.text.length + 1, -1);
  const words = (r: { sections: { id: SectionIdV3; text: string }[] }) =>
    r.sections.find((x) => x.id === 'user_instruction')?.text.length ?? 0;
  // T2 (compiler v12): the locks block's characters are kept free (`reserve`, 0 for v10 and v11).
  const max = INSTRUCTION_MAX - (o.reserve ?? 0);
  const full = run(0);
  if (!full.warnings.includes('trimmed')) return full;
  const last = NAMED_LEVELS_V10.length - 1;
  const tries = [full, ...Array.from({ length: last }, (_, i) => run(i + 1))];
  const most = words(tries[last]!);
  const best = tries.find((r) => length(r) <= max && words(r) >= most) ?? tries[last]!;
  if (length(best) <= max) return best;
  return {
    ...best,
    sections: best.sections.map((x) => (x.id === 'room_logic' ? { ...x, text: '' } : x)),
  };
}
