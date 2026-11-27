import type { GenerationSpec, ProviderFeatures, RoomReadingV3 } from '@tatva/contracts';
import type { CompilerFragmentsV3 } from '../fragments';
import { sanitizeUserWords } from '../sanitize';
import {
  preservation,
  providerFormat,
  referenceGuidance,
  roomFactLines,
  roomFacts,
  systemRules,
  userInstruction,
} from '../sections';
import {
  conceptStyle,
  negativeV3,
  preferencesSection,
  roomLogic,
  specRoomLogic,
  styleV3,
  type SECTION_IDS_V3,
} from '../sections-v3';
import { INSTRUCTION_MAX, type CompileWarning } from './v2';

export type SectionIdV3 = (typeof SECTION_IDS_V3)[number];

export interface V3Options {
  fragments: CompilerFragmentsV3;
  concept: number;
  roomFacts?: RoomReadingV3 | null;
  provider: string;
  styleName?: string | null;
  promptMax?: number;
  productCount?: number;
  /**
   * ARD 08 (compiler v4) and LIVE-02 (v5): replace these sections; v3 itself never sets it. AIA-6
   * (compiler v9) also replaces `room_logic`.
   */
  overrides?: Partial<
    Record<'reference_guidance' | 'provider_format' | 'preservation' | 'room_logic', string>
  >;
  /**
   * T2-5 (compiler v11): builds the `style` section instead of `styleV3`, given whether the style
   * textures are kept (the v3 trimming still drops them). Compilers 3 to 10 never set it.
   */
  styleSection?: (withTextures: boolean) => string;
  /**
   * T2 lock elements (compiler v12): characters kept free of the 3800 limit for a block added after
   * this compiler runs (the locks). Compilers 3 to 11 never set it, so their limit stays 3800.
   */
  reserve?: number;
}

/**
 * Compiler v3 (ARD 07): v2 plus the room logic, the full style spec, the per-project preferences
 * and a longer negative. Records `compiler_version = 3`, prompt `c3`. v2 stays for runs that
 * recorded it. Trimmed to 3800 characters in the v2 order (unsure facts, textures, then words).
 */
export function compileV3(
  spec: GenerationSpec,
  features: ProviderFeatures,
  o: V3Options,
): { sections: { id: SectionIdV3; text: string }[]; warnings: CompileWarning[] } {
  const warnings: CompileWarning[] = [];
  const said = sanitizeUserWords(spec.prompt_text, o.promptMax ?? 1000);
  if (said.dropped) warnings.push('injection_dropped');
  if (said.pii_removed > 0) warnings.push('pii_removed');
  const direction =
    spec.directions.find((d) => d.index === o.concept) ?? spec.directions[o.concept - 1];
  const s = conceptStyle(direction, spec);
  const facts = roomFactLines(o.roomFacts);
  const logic = specRoomLogic(spec, o.roomFacts ?? null);
  const build = (withUnsure: boolean, withTextures: boolean) => {
    const sections: { id: SectionIdV3; text: string }[] = [
      { id: 'system_rules', text: systemRules(o.fragments) },
      { id: 'room_facts', text: roomFacts(facts, withUnsure) },
      { id: 'room_logic', text: o.overrides?.room_logic ?? roomLogic(o.fragments, logic) },
      {
        id: 'style',
        text: o.styleSection
          ? o.styleSection(withTextures)
          : styleV3(direction, s, o.styleName ?? null, spec, withTextures),
      },
      { id: 'preferences', text: preferencesSection(spec.preferences, spec, s?.slug ?? null) },
      { id: 'user_instruction', text: userInstruction(said.text) },
      {
        id: 'preservation',
        text: o.overrides?.preservation ?? preservation(o.fragments, spec.preservation),
      },
      { id: 'reference_guidance', text: o.overrides?.reference_guidance ?? referenceGuidance() },
      { id: 'negative', text: negativeV3(o.fragments, s, spec.preferences) },
      {
        id: 'provider_format',
        text:
          o.overrides?.provider_format ??
          providerFormat(o.fragments, o.provider, features, o.productCount ?? 0, spec.preservation),
      },
    ];
    return sections;
  };
  const length = (x: { text: string }[]) =>
    x.filter((y) => y.text).reduce((n, y) => n + y.text.length + 1, -1);
  const max = INSTRUCTION_MAX - (o.reserve ?? 0);
  let sections = build(true, true);
  if (length(sections) > max) {
    warnings.push('trimmed');
    sections = build(false, true);
    if (length(sections) > max) sections = build(false, false);
    if (length(sections) > max) {
      const over = length(sections) - max;
      sections = sections.map((x) =>
        x.id === 'user_instruction' && x.text
          ? { ...x, text: `${x.text.slice(0, Math.max(0, x.text.length - over - 1))}"` }
          : x,
      );
    }
  }
  return { sections, warnings };
}
