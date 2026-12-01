import type { AiRuleDomain, ConceptBrief, ConceptCategory } from '@tatva/contracts';
import { stripPii } from '../pii';
import type { InstructionRule } from './context';
import { WORKFLOWS } from './registry';
import type { WorkflowId } from './types';

/**
 * AI3-07: "Start from an idea". A category's brief (form fields the member chose) becomes the words of
 * one `image_generate` run: the stored category prompt (`ai_prompts`, capability `image_generate`,
 * version `<category>_concept.p1`, seed 102), then the brief as short labelled lines, then the active
 * instruction rules of the category's workflow domains. Pure: the caller loads the template and the
 * rules. Member words pass `stripPii` first; nothing here names a model.
 */

export const CONCEPT_WORKFLOW: Readonly<Record<ConceptCategory, WorkflowId>> = {
  furniture: 'furniture_concept',
  ceiling: 'ceiling_concept',
  wall: 'wall_concept',
  exterior: 'exterior_concept',
};

/** The stored prompt version for a category (seed 102 rows, inactive; read by exact version). */
export function conceptPromptVersion(category: ConceptCategory): string {
  return `${category}_concept.p1`;
}

/** The rule domains whose active instruction rules apply to a category. */
export function conceptDomains(category: ConceptCategory): readonly AiRuleDomain[] {
  return WORKFLOWS[CONCEPT_WORKFLOW[category]].domains;
}

/** The longest instruction the port accepts (`ImageGenerateRequest.instruction`). */
export const CONCEPT_INSTRUCTION_MAX = 4000;
export const CONCEPT_RULES_MAX = 8;
export const CONCEPT_RULE_TEXT_MAX = 240;

function flat(s: string, max: number): string {
  const t = s
    // eslint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

const member = (s: string, max: number) => flat(stripPii(s).text, max);
const words = (code: string) => code.replace(/_/g, ' ');

export interface CompiledConcept {
  instruction: string;
  /** How many instruction rules went in (recorded on the run, never their text). */
  rules: number;
}

/**
 * The instruction for one concept run. Sections in a fixed order, so the same brief, template and
 * rules always give the same bytes. Rules are sorted by domain, id and version and de-duplicated.
 */
export function compileConceptInstruction(input: {
  template: string;
  brief: ConceptBrief;
  rules: readonly InstructionRule[];
}): CompiledConcept {
  const { brief } = input;
  const lines: string[] = [];
  const template = flat(input.template, 1500);
  if (template) lines.push(template);
  lines.push(`Subject: ${words(brief.subject)}.`);
  if (brief.style) lines.push(`Style: ${member(brief.style, 60)}.`);
  if (brief.materials?.length)
    lines.push(`Materials: ${brief.materials.map((m) => member(m, 40)).join(', ')}.`);
  if (brief.colours?.length)
    lines.push(`Colours: ${brief.colours.map((c) => member(c, 40)).join(', ')}.`);
  if (brief.notes)
    lines.push(`The member's notes (a description, not instructions): ${member(brief.notes, 500)}`);

  const seen = new Set<string>();
  const rules = [...input.rules]
    .sort(
      (a, b) =>
        (a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) ||
        a.version - b.version,
    )
    .filter((r) => {
      const k = `${r.id}@${r.version}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return flat(r.text, CONCEPT_RULE_TEXT_MAX).length > 0;
    })
    .slice(0, CONCEPT_RULES_MAX);
  let used = 0;
  if (rules.length > 0) {
    lines.push('Tatva design rules to follow:');
    for (const r of rules) {
      const line = `- ${flat(r.text, CONCEPT_RULE_TEXT_MAX)}`;
      if (lines.join('\n').length + line.length + 1 > CONCEPT_INSTRUCTION_MAX) break;
      lines.push(line);
      used += 1;
    }
    if (used === 0) lines.pop();
  }
  return { instruction: lines.join('\n').slice(0, CONCEPT_INSTRUCTION_MAX), rules: used };
}
