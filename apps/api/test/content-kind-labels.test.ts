import { contentKind, tagFor, type ContentFacts } from '@tatva/core';
import { describe, expect, it } from 'vitest';
import { labelFor } from '../src/modules/library/library-shared';

/**
 * TC5-PLAN 4.1 (D-TC-77, X-7): the detail's tag (`tagFor`, in core) and the frozen tile label
 * (`labelFor`, served by `GET /studio/feed`) agree for every library row except a designer concept,
 * which the tile calls "Licensed" and the detail calls "Concept". Core cannot import the API, so the
 * agreement is proved here.
 */

const CHANNELS = [
  'licensed_provider',
  'professional',
  'manufacturer',
  'creator_direct',
  'tatva_editorial',
];
// D-AIC-01: a Tatva-owned AI concept is now a library row too; its tile and detail both say AI.
const KINDS = ['editorial', 'product_photo', 'designer_concept', 'ai_concept'] as const;
const FILES = ['licensed', 'tatva_owned'] as const;

describe('tagFor against labelFor', () => {
  it('agree for every non-seed library row except designer_concept', () => {
    let compared = 0;
    for (const channel of CHANNELS) {
      for (const libraryKind of KINDS) {
        for (const fileSource of FILES) {
          const facts: ContentFacts = {
            studioSource: 'licensed',
            fileSource,
            projectAiEdited: null,
            libraryKind,
            channel,
            postKind: null,
          };
          const kind = contentKind(facts)!;
          const tag = tagFor(kind, { ...facts, isSample: false });
          const label = labelFor(channel, libraryKind, fileSource);
          const row = `${channel} ${libraryKind} ${fileSource}`;
          if (kind === 'designer_concept') {
            expect(tag, row).toBe('concept');
            expect(label, row).not.toBe('concept');
          } else {
            expect(tag, row).toBe(label);
            compared += 1;
          }
        }
      }
    }
    // A manufacturer concept is a product photo on both sides, so it is compared too.
    expect(compared).toBe(32);
  });
});
