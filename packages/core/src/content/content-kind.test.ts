import { describe, expect, it } from 'vitest';
import { contentKind, tagFor, type ContentFacts, type ContentKind } from './content-kind';

/** TC5-PLAN.md section 4.1 (D-TC-76, D-TC-77): one case per row of the derivation table. */

const BASE: ContentFacts = {
  studioSource: 'licensed',
  fileSource: null,
  projectAiEdited: null,
  libraryKind: null,
  channel: null,
  postKind: null,
};
const facts = (o: Partial<ContentFacts>): ContentFacts => ({ ...BASE, ...o });
const IDEA = facts({ studioSource: 'idea', fileSource: 'user_upload', projectAiEdited: false });

describe('contentKind (D-TC-76)', () => {
  it('row 1: a Tatva AI fact gives ai_concept whatever else is set', () => {
    const ai: ContentFacts[] = [
      facts({ ...IDEA, fileSource: 'ai_output' }),
      facts({ studioSource: 'ai_concept' }),
      facts({ libraryKind: 'ai_concept', channel: 'tatva_editorial', fileSource: 'tatva_owned' }),
      facts({ libraryKind: 'ai_concept', channel: 'manufacturer' }),
      facts({ studioSource: 'member_post', postKind: 'ai_concept' }),
      facts({ studioSource: 'idea', fileSource: 'ai_output', projectAiEdited: true }),
    ];
    for (const f of ai) expect(contentKind(f), JSON.stringify(f)).toBe('ai_concept');
  });

  it('row 2: a photo from a Tatva AI-edited project is never a completed project (null)', () => {
    expect(contentKind(facts({ ...IDEA, projectAiEdited: true }))).toBeNull();
  });

  it('row 3: an idea design is a completed project', () => {
    expect(contentKind(IDEA)).toBe('completed_project');
    expect(contentKind(facts({ ...IDEA, projectAiEdited: null }))).toBe('completed_project');
  });

  it('row 4: a member post is a member post', () => {
    expect(contentKind(facts({ studioSource: 'member_post', postKind: 'photo' }))).toBe(
      'member_post',
    );
  });

  it('row 5: a product photo by kind or by manufacturer channel', () => {
    expect(contentKind(facts({ libraryKind: 'product_photo', channel: 'creator_direct' }))).toBe(
      'product_photo',
    );
    expect(contentKind(facts({ libraryKind: 'editorial', channel: 'manufacturer' }))).toBe(
      'product_photo',
    );
  });

  it('row 6: a designer concept', () => {
    expect(contentKind(facts({ libraryKind: 'designer_concept', channel: 'creator_direct' }))).toBe(
      'designer_concept',
    );
  });

  it('row 7: any other library design is editorial, licensed or Tatva-owned', () => {
    for (const f of [
      facts({ libraryKind: 'editorial', channel: 'creator_direct', fileSource: 'licensed' }),
      facts({ libraryKind: 'editorial', channel: 'tatva_editorial', fileSource: 'tatva_owned' }),
      facts({ libraryKind: 'editorial', channel: 'licensed_provider', fileSource: 'licensed' }),
    ]) {
      expect(contentKind(f)).toBe('editorial');
    }
  });
});

describe('tagFor (D-TC-77)', () => {
  const tag = (kind: ContentKind, o: Partial<ContentFacts> = {}, isSample = false) =>
    tagFor(kind, { ...facts(o), isSample });

  it('gives no tag to a completed project or a member post', () => {
    expect(tag('completed_project', IDEA)).toBeNull();
    expect(tag('member_post', { studioSource: 'member_post' })).toBeNull();
  });

  it('gives sample to any seed design except a Tatva AI concept', () => {
    for (const kind of [
      'completed_project',
      'editorial',
      'product_photo',
      'designer_concept',
      'member_post',
    ] as const) {
      expect(tag(kind, {}, true), kind).toBe('sample');
    }
    expect(tag('ai_concept', { studioSource: 'ai_concept' }, true)).toBe('ai_concept');
  });

  it('names each library kind', () => {
    expect(tag('designer_concept', { libraryKind: 'designer_concept' })).toBe('concept');
    expect(tag('product_photo', { libraryKind: 'product_photo' })).toBe('product_photo');
    expect(tag('ai_concept', { libraryKind: 'ai_concept' })).toBe('ai_concept');
    expect(tag('editorial', { channel: 'creator_direct', fileSource: 'licensed' })).toBe(
      'licensed',
    );
    expect(tag('editorial', { channel: 'tatva_editorial', fileSource: 'tatva_owned' })).toBe(
      'tatva_editorial',
    );
    // A Tatva-owned file under another channel is still Tatva editorial (as labelFor).
    expect(tag('editorial', { channel: 'creator_direct', fileSource: 'tatva_owned' })).toBe(
      'tatva_editorial',
    );
    expect(tag('editorial', { channel: 'tatva_editorial', fileSource: 'licensed' })).toBe(
      'tatva_editorial',
    );
  });
});
