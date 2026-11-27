import { describe, expect, it } from 'vitest';
import { fakeSpatialExplanation } from './fake';
import { OUTPUT_HOOKS, spatialExplainIssues } from './hooks';

/**
 * SI-008: the `spatial_explain` hook lets a model reword the engine's explanation of a Spatial finding,
 * and refuses anything else: an unknown finding id, a number the engine text does not hold, advice,
 * an invented source, or "professional assessment" wording. The fake echoes the engine text.
 */

const inputs =
  'Light and solar: room to improve. Few rooms get much direct sun. This is estimated, with medium confidence.';
const params = { finding_ids: ['finding-light_solar'], inputs_text: inputs };
const out = (text: string, id = 'finding-light_solar') => ({
  explanations: [{ finding_id: id, text }],
  flags: { injection_suspected: false },
});

describe('spatial_explain hook (SI-008)', () => {
  it('is the registered hook (with the AI3-02 certification guard after it)', () => {
    const hook = OUTPUT_HOOKS.spatial_explain!;
    for (const o of [
      out('Fine.'),
      out('Fine.', 'finding-vastu'),
      out('This room scores 9 out of 10.'),
    ])
      expect(hook(o, params)).toEqual(spatialExplainIssues(o, params));
    expect(hook(out('The room is structurally sound.'), params).map((i) => i.rule)).toContain(
      'certification_claim',
    );
  });

  it('accepts a plain rewording of the engine text', () => {
    expect(
      spatialExplainIssues(
        out('Not many rooms catch direct sun yet, so the light could be better.'),
        params,
      ),
    ).toEqual([]);
  });

  it('refuses a finding id it was not given', () => {
    expect(spatialExplainIssues(out('Fine.', 'finding-vastu'), params)[0]?.rule).toBe(
      'unknown_finding',
    );
  });

  it('refuses a number the engine text does not hold', () => {
    const issues = spatialExplainIssues(out('This room scores 9 out of 10.'), params);
    expect(issues.map((i) => i.rule)).toContain('unsourced_number');
  });

  it('refuses advice and assessment wording', () => {
    const rules = spatialExplainIssues(
      out('As a professional assessment, the wall is load-bearing and guaranteed.'),
      params,
    ).map((i) => i.rule);
    expect(rules).toContain('assessment_wording');
    expect(rules).toContain('advice');
  });

  it('refuses a malformed output', () => {
    expect(spatialExplainIssues({ explanations: 'no' }, params).length).toBeGreaterThan(0);
  });

  it('the fake echoes each engine explanation, which passes the hook', () => {
    const fake = fakeSpatialExplanation(`Reword this.\nFinding finding-light_solar: ${inputs}`);
    expect(fake).toEqual(out(inputs));
    expect(spatialExplainIssues(fake, params)).toEqual([]);
  });
});
