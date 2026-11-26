import type { GenerationSpec, ProviderFeatures } from '@tatva/contracts';
import type { CompilerFragmentsV7 } from '../fragments';
import { preservationV7 } from '../sections-v7';
import { compileV4, type V4Options } from './v4';
import type { SectionIdV3 } from './v3';
import type { CompileWarning } from './v2';

export interface V7Options extends Omit<V4Options, 'fragments'> {
  fragments: CompilerFragmentsV7;
  /** RR-5: what the member asked in the chat to keep unchanged (as v6). */
  keepList?: readonly string[] | null;
}

/**
 * Compiler v7 (AIA-2, W3 to W5): v6 with a `preservation` section that also keeps the room's
 * function and main furniture types, keeps the fixed elements (doors, windows with grilles, vents,
 * AC units, fans, switchboards, mounted equipment, beams, columns, the ceiling profile), holds the
 * framing in every mode, and names the room, furniture and fixed elements the room reading saw
 * (`preservationV7`). When the 3800-character limit would cut the member's words, the named lists
 * are dropped first. Records `compiler_version = 7`, prompt `c7`. v6 and older stay byte-identical
 * for runs that recorded them. Section order and trimming are v3's; preservation is never trimmed.
 */
export function compileV7(
  spec: GenerationSpec,
  features: ProviderFeatures,
  o: V7Options,
): { sections: { id: SectionIdV3; text: string }[]; warnings: CompileWarning[] } {
  const run = (named: boolean) =>
    compileV4(spec, features, {
      ...o,
      overrides: {
        ...o.overrides,
        preservation: preservationV7(o.fragments, spec, o.roomFacts ?? null, o.keepList, {
          named,
        }),
      },
    });
  const full = run(true);
  if (!full.warnings.includes('trimmed')) return full;
  // The member's words come before the reading's lists: when the full section cuts them, the
  // compact section (rules without the named lists) is used if it keeps more of their words.
  const words = (r: typeof full) =>
    r.sections.find((x) => x.id === 'user_instruction')?.text.length ?? 0;
  const compact = run(false);
  return words(compact) > words(full) ? compact : full;
}
