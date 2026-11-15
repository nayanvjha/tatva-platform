import type { HomeRequirements } from '@tatva/contracts';
import { applyRequirementPatch, cityAnswerPatch, cityRuleSetSentence } from '@tatva/design';
import { isGiven } from './requirement-flow';

/**
 * BF-121 (D-BF-1212, REVIEW): a typed answer to the optional city question. The words become the
 * city as typed (plain text, at most 60 characters, the answer label being the quote); the engine
 * sets the matched rule set by its fixed alias table. Returns the new requirements and what Tatva
 * says next ("We use ..." or "We do not have checked rules for ... yet ..."), or null when the
 * words leave no city. Pure. The city text is never sent in an event.
 */
export function typedCityAnswer(
  requirements: HomeRequirements,
  words: string,
): { requirements: HomeRequirements; reply: string; matched: boolean } | null {
  const patch = cityAnswerPatch(words);
  if (!patch) return null;
  const applied = applyRequirementPatch(requirements, patch, 'answered');
  if (applied.dropped.length > 0 || !isGiven(applied.requirements, 'city')) return null;
  const reply = cityRuleSetSentence(applied.requirements.city);
  if (!reply) return null;
  return {
    requirements: applied.requirements,
    reply,
    matched: Boolean(applied.requirements.city_rule_set_id),
  };
}
