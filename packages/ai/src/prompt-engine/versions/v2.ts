import type { GenerationSpec, ProviderFeatures, RoomReadingV3 } from '@tatva/contracts';
import type { CompilerFragments } from '../fragments';
import { sanitizeUserWords } from '../sanitize';
import {
  negative,
  preservation,
  providerFormat,
  referenceGuidance,
  roomFactLines,
  roomFacts,
  style,
  systemRules,
  userInstruction,
  type SectionId,
} from '../sections';

export const INSTRUCTION_MAX = 3800;

export type CompileWarning = 'injection_dropped' | 'trimmed' | 'pii_removed';

export interface V2Options {
  fragments: CompilerFragments;
  /** 1-based concept index; its direction is `spec.directions[concept - 1]`. */
  concept: number;
  roomFacts?: RoomReadingV3 | null;
  provider: string;
  styleName?: string | null;
  promptMax?: number;
  productCount?: number;
}

/** Compiler v2 (ARD 06): the eight sections in order, trimmed to 3800 characters when needed. */
export function compileV2(
  spec: GenerationSpec,
  features: ProviderFeatures,
  o: V2Options,
): { sections: { id: SectionId; text: string }[]; warnings: CompileWarning[] } {
  const warnings: CompileWarning[] = [];
  const said = sanitizeUserWords(spec.prompt_text, o.promptMax ?? 1000);
  if (said.dropped) warnings.push('injection_dropped');
  if (said.pii_removed > 0) warnings.push('pii_removed');
  const direction =
    spec.directions.find((d) => d.index === o.concept) ?? spec.directions[o.concept - 1];
  const facts = roomFactLines(o.roomFacts);
  const build = (withUnsure: boolean, withTextures: boolean) => {
    const sections: { id: SectionId; text: string }[] = [
      { id: 'system_rules', text: systemRules(o.fragments) },
      { id: 'room_facts', text: roomFacts(facts, withUnsure) },
      { id: 'style', text: style(direction, o.styleName ?? null, spec, withTextures) },
      { id: 'user_instruction', text: userInstruction(said.text) },
      { id: 'preservation', text: preservation(o.fragments, spec.preservation) },
      { id: 'reference_guidance', text: referenceGuidance() },
      { id: 'negative', text: negative(o.fragments) },
      {
        id: 'provider_format',
        text: providerFormat(
          o.fragments,
          o.provider,
          features,
          o.productCount ?? 0,
          spec.preservation,
        ),
      },
    ];
    return sections;
  };
  const length = (s: { text: string }[]) =>
    s.filter((x) => x.text).reduce((n, x) => n + x.text.length + 1, -1);
  let sections = build(true, true);
  if (length(sections) > INSTRUCTION_MAX) {
    warnings.push('trimmed');
    sections = build(false, true);
    if (length(sections) > INSTRUCTION_MAX) sections = build(false, false);
    if (length(sections) > INSTRUCTION_MAX) {
      // Never system rules, preservation or negative: the person's words are cut last.
      const over = length(sections) - INSTRUCTION_MAX;
      sections = sections.map((s) =>
        s.id === 'user_instruction' && s.text
          ? { ...s, text: `${s.text.slice(0, Math.max(0, s.text.length - over - 1))}"` }
          : s,
      );
    }
  }
  return { sections, warnings };
}
