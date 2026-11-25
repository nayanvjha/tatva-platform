import type { GenerationSpec, ProviderFeatures } from '@tatva/contracts';
import type { CompilerFragmentsV5 } from '../fragments';
import { preservationV5 } from '../sections-v5';
import { compileV4, type V4Options } from './v4';
import type { SectionIdV3 } from './v3';
import type { CompileWarning } from './v2';

export interface V5Options extends Omit<V4Options, 'fragments'> {
  fragments: CompilerFragmentsV5;
}

/**
 * Compiler v5 (LIVE-02, F-2): v4 with a stronger `preservation` section: the camera rule and the
 * sacred object rule (`preservationV5`). Records `compiler_version = 5`, prompt `c5`. v4 stays for
 * runs that recorded it. Section order and trimming are v3's; preservation is never trimmed.
 */
export function compileV5(
  spec: GenerationSpec,
  features: ProviderFeatures,
  o: V5Options,
): { sections: { id: SectionIdV3; text: string }[]; warnings: CompileWarning[] } {
  return compileV4(spec, features, {
    ...o,
    overrides: {
      ...o.overrides,
      preservation: preservationV5(o.fragments, spec, o.roomFacts ?? null),
    },
  });
}
