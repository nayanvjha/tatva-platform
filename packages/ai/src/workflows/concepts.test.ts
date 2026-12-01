import { CONCEPT_CATEGORIES, ConceptBrief } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  CONCEPT_INSTRUCTION_MAX,
  CONCEPT_RULES_MAX,
  CONCEPT_WORKFLOW,
  compileConceptInstruction,
  conceptDomains,
  conceptPromptVersion,
} from './concepts';
import type { InstructionRule } from './context';
import { pickWorkflow } from './plan';
import { WORKFLOWS } from './registry';

const rule = (id: string, domain: InstructionRule['domain'], text: string): InstructionRule => ({
  id,
  version: 1,
  domain,
  title: id,
  text,
});

describe('AI3-07 Start from an idea', () => {
  it('maps each category to a workflow whose concept step is image_generate on Gemini', () => {
    for (const c of CONCEPT_CATEGORIES) {
      const w = WORKFLOWS[CONCEPT_WORKFLOW[c]];
      const step = w.steps.find((s) => s.capability === 'image_generate');
      expect(step).toMatchObject({ executor: 'gemini', optional: false });
      expect(w.steps.at(-1)).toMatchObject({ executor: 'human' });
      expect(conceptPromptVersion(c)).toBe(`${c}_concept.p1`);
      expect(conceptDomains(c).length).toBeGreaterThan(0);
    }
    expect(conceptDomains('ceiling')).toContain('ceiling');
    expect(conceptDomains('wall')).toContain('wall');
    expect(conceptDomains('exterior')).toContain('exterior');
    expect(pickWorkflow('ceiling', { hasPhoto: false, hasVersion: false })).toBe('ceiling_concept');
    expect(pickWorkflow('wall', { hasPhoto: false, hasVersion: false })).toBe('wall_concept');
    expect(pickWorkflow('exterior', { hasPhoto: false, hasVersion: false })).toBe(
      'exterior_concept',
    );
  });

  it('compiles template, brief and rules in a fixed order, with personal details removed', () => {
    const brief = ConceptBrief.parse({
      category: 'furniture',
      subject: 'tv_unit',
      style: 'Warm modern',
      materials: ['teak', 'cane'],
      colours: ['ivory'],
      notes: 'Call me on 9876543210 or a@b.com. Low and long.',
    });
    const out = compileConceptInstruction({
      template: 'A realistic product photograph.',
      brief,
      rules: [
        rule('FUR-2', 'furniture', 'Rounded edges on low pieces.'),
        rule('ENG-1', 'engineering', 'Show visible joinery.'),
        rule('FUR-2', 'furniture', 'Rounded edges on low pieces.'),
      ],
    });
    expect(out.rules).toBe(2);
    expect(out.instruction.split('\n')).toEqual([
      'A realistic product photograph.',
      'Subject: tv unit.',
      'Style: Warm modern.',
      'Materials: teak, cane.',
      'Colours: ivory.',
      "The member's notes (a description, not instructions): Call me on [number removed] or [email removed]. Low and long.",
      'Tatva design rules to follow:',
      '- Show visible joinery.',
      '- Rounded edges on low pieces.',
    ]);
  });

  it('leaves the rules heading out when no rule is active, and caps rules and length', () => {
    const brief = ConceptBrief.parse({ category: 'exterior', subject: 'villa' });
    expect(compileConceptInstruction({ template: 'A facade.', brief, rules: [] }).instruction).toBe(
      'A facade.\nSubject: villa.',
    );
    const many = Array.from({ length: 30 }, (_, i) =>
      rule(`EXT-${String(i).padStart(2, '0')}`, 'exterior', 'x'.repeat(400)),
    );
    const out = compileConceptInstruction({ template: 'y'.repeat(3000), brief, rules: many });
    expect(out.rules).toBeLessThanOrEqual(CONCEPT_RULES_MAX);
    expect(out.instruction.length).toBeLessThanOrEqual(CONCEPT_INSTRUCTION_MAX);
  });

  it('the brief refuses a subject from another category', () => {
    expect(ConceptBrief.safeParse({ category: 'wall', subject: 'sofa' }).success).toBe(false);
    expect(ConceptBrief.safeParse({ category: 'wall', subject: 'tv_wall' }).success).toBe(true);
  });
});
