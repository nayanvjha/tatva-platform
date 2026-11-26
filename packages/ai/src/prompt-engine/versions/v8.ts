import type { GenerationSpec, ProviderFeatures } from '@tatva/contracts';
import type { CompilerFragmentsV8 } from '../fragments';
import { preservationV8 } from '../sections-v8';
import { INSTRUCTION_MAX } from './v2';
import { compileV4, type V4Options } from './v4';
import type { SectionIdV3 } from './v3';
import type { CompileWarning } from './v2';

export interface V8Options extends Omit<V4Options, 'fragments'> {
  fragments: CompilerFragmentsV8;
  /** RR-5: what the member asked in the chat to keep unchanged (as v6 and v7). */
  keepList?: readonly string[] | null;
}

/**
 * Compiler v8 (AIA, after AIA-1..3): v7 with a `preservation` section that keeps window grilles,
 * bars, their pattern and the frame material and colour, keeps window and wall AC units, coolers
 * and geysers (named from the reading), and in strict still makes the room look designed: soft and
 * movable things restyled, bedding made, floor decluttered, walls and floor refinished within the
 * style (`preservationV8`). Records `compiler_version = 8`, prompt `c8`. v7 and older stay
 * byte-identical. Trimming as v7 (the reading's named lists go before the member's words are cut),
 * and two more steps so the instruction always fits: the compact section is also used when the full
 * one is still too long with no words left to cut, and as a last resort the room logic lines (the
 * room's use is already in the preservation rules) are left out.
 */
export function compileV8(
  spec: GenerationSpec,
  features: ProviderFeatures,
  o: V8Options,
): { sections: { id: SectionIdV3; text: string }[]; warnings: CompileWarning[] } {
  const run = (named: boolean) =>
    compileV4(spec, features, {
      ...o,
      overrides: {
        ...o.overrides,
        preservation: preservationV8(o.fragments, spec, o.roomFacts ?? null, o.keepList, {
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
