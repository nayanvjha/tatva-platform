import type { WorkspaceConcept, WorkspaceRun } from '@tatva/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConceptStrip, stripGroups } from './ConceptStrip';
import { WS } from './workspace-copy';
import { errorLine, reviewOf } from './workspace-model';

/** ARD 13 (D-ARD-20): an Tatva AI image being checked, or held, in the web workspace. Fixtures only. */

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const concept = (n: number, over: Partial<WorkspaceConcept> = {}): WorkspaceConcept => ({
  output_id: ID(n),
  file_id: ID(n + 100),
  concept_label: null,
  kept: false,
  version_id: ID(n + 200),
  why: [],
  style_slug: null,
  palette: [],
  preservation: null,
  checks: null,
  ...over,
});
const run = (concepts: WorkspaceConcept[]): WorkspaceRun => ({
  run_id: ID(1),
  status: 'done',
  stage: 'done',
  concept: null,
  of: concepts.length,
  error_code: null,
  use_returned: false,
  concepts,
  spec_id: null,
  seed: null,
  seed_applied: null,
  brief_source: null,
  description_dropped: false,
  references_as_words: 0,
  created_at: '2026-11-25T09:00:00.000Z',
});

const CHECKING = 'This image is being checked. You can share it once the check is done.';
const HELD = 'This image was held by our safety check. Nothing was used up.';

describe('image check copy (ARD 13)', () => {
  it('copy is the specified wording', () => {
    expect(WS['ws.review.checking']).toBe(CHECKING);
    expect(WS['ws.review.held']).toBe(HELD);
  });

  it('AI_OUTPUT_UNDER_REVIEW from share, send or download answers the checking line (or held)', () => {
    expect(errorLine({ code: 'AI_OUTPUT_UNDER_REVIEW', details: { state: 'checking' } })).toBe(
      CHECKING,
    );
    expect(errorLine({ code: 'AI_OUTPUT_UNDER_REVIEW', details: {} })).toBe(CHECKING);
    expect(errorLine({ code: 'AI_OUTPUT_UNDER_REVIEW', details: { state: 'held' } })).toBe(HELD);
  });

  it('a held concept is a held tile with no image; a checking one shows its image', () => {
    const p = {
      runs: [
        run([concept(1, { review: 'checking' }), concept(2, { review: 'held', file_id: null })]),
      ],
    };
    const items = stripGroups(p)[0]!.items;
    expect(items.map((i) => i.state)).toEqual(['ready', 'held']);
    expect(items[0]!.review).toBe('checking');
    const out = renderToStaticMarkup(
      <ConceptStrip project={p} selectedOutputId={null} onSelect={() => undefined} />,
    ).replace(/&#x27;/g, "'");
    expect(out).toContain(HELD);
    expect(out.match(/<img/g)).toHaveLength(1);
    expect(out).toContain(ID(101));
    expect(out).not.toContain(ID(102));
  });

  it('reviewOf finds the check by concept or by the version made from it', () => {
    const p = { runs: [run([concept(1, { review: 'checking' }), concept(2)])] };
    expect(reviewOf(p, { outputId: ID(1) })).toBe('checking');
    expect(reviewOf(p, { versionId: ID(201) })).toBe('checking');
    expect(reviewOf(p, { versionId: ID(202) })).toBeUndefined();
    expect(reviewOf(p, { versionId: ID(999) })).toBeUndefined();
  });
});
