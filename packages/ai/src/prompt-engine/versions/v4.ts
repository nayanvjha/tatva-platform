import type { GenerationSpec, ImageRole, ProviderFeatures } from '@tatva/contracts';
import type { CompilerFragmentsV4 } from '../fragments';
import { providerFormatV4, referenceGuidanceV4 } from '../sections-v4';
import { compileV3, type SectionIdV3, type V3Options } from './v3';
import type { CompileWarning } from './v2';

export interface V4Options extends Omit<V3Options, 'fragments'> {
  fragments: CompilerFragmentsV4;
  /** The reference pictures sent after the room and the products, by role (`reference_<role>`). */
  referenceRoles: readonly ImageRole[];
}

/**
 * Compiler v4 (ARD 08): v3 plus the `reference_guidance` section (from the member references'
 * readings and roles, never the pictures' own words) and a provider format that names each
 * inspiration picture by position and role. Records `compiler_version = 4`, prompt `c4`. v3 stays
 * for runs that recorded it. The section order and the 3800-character trimming are v3's; reference
 * guidance is never trimmed before the person's words.
 */
export function compileV4(
  spec: GenerationSpec,
  features: ProviderFeatures,
  o: V4Options,
): { sections: { id: SectionIdV3; text: string }[]; warnings: CompileWarning[] } {
  const guidance = referenceGuidanceV4(o.fragments, spec);
  const format = providerFormatV4(
    o.fragments,
    o.provider,
    features,
    o.productCount ?? 0,
    spec.preservation,
    o.referenceRoles,
  );
  const { sections, warnings } = compileV3(spec, features, {
    ...o,
    overrides: { ...o.overrides, reference_guidance: guidance, provider_format: format },
  });
  return { sections, warnings };
}
