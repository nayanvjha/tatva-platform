import type { GenerationSpec, ProviderFeatures } from '@tatva/contracts';
import type { CompilerFragmentsV6 } from '../fragments';
import { preservationV6 } from '../sections-v6';
import { compileV4, type V4Options } from './v4';
import type { SectionIdV3 } from './v3';
import type { CompileWarning } from './v2';

export interface V6Options extends Omit<V4Options, 'fragments'> {
  fragments: CompilerFragmentsV6;
  /** RR-5: what the member asked in the chat to keep unchanged (empty: the v5 section). */
  keepList?: readonly string[] | null;
}

/**
 * Compiler v6 (RR-5): v5 with the chat keep list added to the `preservation` section
 * (`preservationV6`). Records `compiler_version = 6`, prompt `c6`. v5 stays byte-identical for runs
 * that recorded it. Section order and trimming are v3's; preservation is never trimmed.
 */
export function compileV6(
  spec: GenerationSpec,
  features: ProviderFeatures,
  o: V6Options,
): { sections: { id: SectionIdV3; text: string }[]; warnings: CompileWarning[] } {
  return compileV4(spec, features, {
    ...o,
    overrides: {
      ...o.overrides,
      preservation: preservationV6(o.fragments, spec, o.roomFacts ?? null, o.keepList),
    },
  });
}
