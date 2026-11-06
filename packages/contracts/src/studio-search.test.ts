import { describe, expect, it } from 'vitest';
import {
  CLIENT_EVENT_ENTITY,
  CLIENT_EVENT_PROPS,
  EVENT_SCHEMA_VERSION,
  SERVER_EVENT_ACTOR,
  SERVER_EVENT_ENTITY,
  SERVER_EVENT_PROPS,
  SERVER_EVENTS_NEVER_FORWARDED,
} from './events';
import {
  ChipKey,
  StudioCategoryPage,
  StudioChipList,
  StudioFacets,
  StudioFacetsQuery,
  StudioFacetsSetting,
  StudioFindBody,
  StudioFindResult,
  StudioRelatedQuery,
  StudioSearchPopularSetting,
  StudioSearchSetting,
  StudioSuggestList,
  StudioSuggestQuery,
} from './studio';

const uuid = '7a7e11b0-0000-4000-8000-000000000001';
const at = '2026-11-06T00:00:00.000Z';

describe('StudioFindBody (D-TC-60, D-TC-61)', () => {
  it('takes text, chips or a category and defaults the scope to designs', () => {
    expect(StudioFindBody.parse({ q: '  Modern  Living ' })).toEqual({
      q: 'modern living',
      scope: 'designs',
    });
    expect(
      StudioFindBody.parse({ chips: [{ kind: 'room', slug: 'living' }], scope: 'people' }).scope,
    ).toBe('people');
    expect(StudioFindBody.safeParse({ category: 'pooja-corners' }).success).toBe(true);
  });

  it('refuses an empty request, more than 12 chips, unknown keys and malformed chips', () => {
    const empty = StudioFindBody.safeParse({ scope: 'designs' });
    expect(empty.success).toBe(false);
    expect(empty.error?.issues[0]?.message).toBe('empty');
    expect(StudioFindBody.safeParse({ chips: [] }).success).toBe(false);
    const thirteen = Array.from({ length: 13 }, (_, i) => ({ kind: 'furniture', slug: `f${i}` }));
    expect(StudioFindBody.safeParse({ chips: thirteen }).success).toBe(false);
    expect(StudioFindBody.safeParse({ q: 'sofa', filters: {} }).success).toBe(false);
    expect(StudioFindBody.safeParse({ q: 'sofa', scope: 'boards' }).success).toBe(false);
    for (const chip of [
      { kind: 'colour', slug: 'beige' },
      { kind: 'room', slug: 'Living Room' },
      { kind: 'room', slug: '9876543210 x' },
      { kind: 'room', slug: 'living', label: 'Living' },
    ]) {
      expect(StudioFindBody.safeParse({ chips: [chip] }).success, JSON.stringify(chip)).toBe(false);
    }
    expect(StudioFindBody.safeParse({ q: 'call 9876543210' }).success).toBe(false);
  });
});

describe('StudioFindResult (D-TC-60)', () => {
  it('parses both scopes and refuses keys from the other scope', () => {
    const designs = {
      scope: 'designs',
      data: [],
      next_cursor: null,
      meta: { interpreted: [], residual: '', result_count: 0, truncated: false, dropped_count: 1 },
    };
    expect(StudioFindResult.safeParse(designs).success).toBe(true);
    const people = { scope: 'people', data: [], next_cursor: null };
    expect(StudioFindResult.safeParse(people).success).toBe(true);
    expect(StudioFindResult.safeParse({ ...people, meta: designs.meta }).success).toBe(false);
    expect(
      StudioFindResult.safeParse({
        ...designs,
        meta: { ...designs.meta, dropped_count: undefined },
      }).success,
    ).toBe(false);
  });
});

describe('suggest, popular, related (D-TC-65 to D-TC-67)', () => {
  it('suggest takes letters, spaces and hyphens only', () => {
    expect(StudioSuggestQuery.safeParse({ q: 'jap' }).success).toBe(true);
    expect(StudioSuggestQuery.safeParse({ q: 'mid-century' }).success).toBe(true);
    expect(StudioSuggestQuery.safeParse({ q: 'पूजा' }).success).toBe(true);
    for (const q of ['', '98765', 'a@b', 'https://x', 'a'.repeat(41)]) {
      expect(StudioSuggestQuery.safeParse({ q }).success, q).toBe(false);
    }
    const r = StudioSuggestQuery.safeParse({ q: '9' });
    expect(r.error?.issues[0]?.message).toBe('letters_spaces_hyphens_only');
    expect(
      StudioSuggestList.safeParse({
        data: [
          { kind: 'style', slug: 'japandi', label: 'Japandi' },
          { kind: 'studio_category', slug: 'pooja-corners', label: 'Pooja corners' },
        ],
      }).success,
    ).toBe(true);
  });

  it('chip lists carry chips only, never counts', () => {
    const chip = { kind: 'style', slug: 'japandi', label: 'Japandi', source: 'exact' };
    expect(StudioChipList.safeParse({ data: [chip] }).success).toBe(true);
    expect(StudioChipList.safeParse({ data: [{ ...chip, count: 10 }] }).success).toBe(false);
  });

  it('related takes 1 to 12 chip keys, one or repeated', () => {
    expect(StudioRelatedQuery.parse({ chips: 'room:living' })).toEqual({ chips: ['room:living'] });
    expect(StudioRelatedQuery.safeParse({ chips: ['room:living', 'style:japandi'] }).success).toBe(
      true,
    );
    expect(StudioRelatedQuery.safeParse({ chips: [] }).success).toBe(false);
    expect(StudioRelatedQuery.safeParse({ chips: 'living room' }).success).toBe(false);
    expect(
      StudioRelatedQuery.safeParse({ chips: Array.from({ length: 13 }, (_, i) => `room:r${i}`) })
        .success,
    ).toBe(false);
  });

  it('chip keys refuse phone numbers, emails, URLs and free text', () => {
    for (const bad of [
      '9876543210',
      '+919876543210',
      'priya.mehta@example.com',
      'https://example.com/profile/priya',
      'I live at 14 Golf Course Road',
    ]) {
      expect(ChipKey.safeParse(bad).success, bad).toBe(false);
    }
    expect(ChipKey.safeParse('colour_family:beige').success).toBe(true);
  });
});

describe('category page and facets (D-TC-68, D-TC-69)', () => {
  it('serves id, slug, name, descriptor and rooms, strictly', () => {
    const page = {
      id: uuid,
      slug: 'pooja-corners',
      name: 'Pooja corners',
      descriptor: null,
      rooms: ['pooja'],
    };
    expect(StudioCategoryPage.safeParse(page).success).toBe(true);
    expect(StudioCategoryPage.safeParse({ ...page, count: 3 }).success).toBe(false);
  });

  it('facet groups are material and colour with a basis on every option, no empty group', () => {
    expect(StudioFacetsQuery.safeParse({ category: 'living-rooms' }).success).toBe(true);
    const ok = {
      groups: [{ kind: 'colour', options: [{ slug: 'beige', label: 'Beige', basis: 'measured' }] }],
    };
    expect(StudioFacets.safeParse(ok).success).toBe(true);
    expect(StudioFacets.safeParse({ groups: [{ kind: 'material', options: [] }] }).success).toBe(
      false,
    );
    expect(
      StudioFacets.safeParse({
        groups: [{ kind: 'budget', options: [{ slug: 'x', label: 'X', basis: 'tagged' }] }],
      }).success,
    ).toBe(false);
  });
});

describe('seed 024 settings parse (D-TC-73)', () => {
  it('parses the seeded values', () => {
    expect(
      StudioSearchSetting.safeParse({
        suggest_limit: 8,
        popular_limit: 12,
        popular_window_days: 30,
        min_count: 5,
        related_limit: 8,
      }).success,
    ).toBe(true);
    expect(StudioSearchPopularSetting.safeParse({ generated_at: null, chips: [] }).success).toBe(
      true,
    );
    expect(
      StudioSearchPopularSetting.safeParse({
        generated_at: at,
        chips: [{ key: 'style:japandi', count: 10 }],
      }).success,
    ).toBe(true);
    expect(
      StudioSearchPopularSetting.safeParse({
        generated_at: at,
        chips: [{ key: 'modern living room', count: 10 }],
      }).success,
    ).toBe(false);
    expect(
      StudioFacetsSetting.safeParse({
        material_words: false,
        colour_derived: true,
        colour_min_share: 0.25,
      }).success,
    ).toBe(true);
  });
});

describe('TC-4b events (D-TC-66, D-TC-71)', () => {
  it('search_chips_used carries a surface and 1 to 12 chip keys, kept inside Tatva', () => {
    const props = SERVER_EVENT_PROPS.search_chips_used;
    expect(props.safeParse({ surface: 'studio', chip_keys: ['room:pooja'] }).success).toBe(true);
    expect(props.safeParse({ surface: 'studio', chip_keys: [] }).success).toBe(false);
    expect(props.safeParse({ surface: 'studio', chip_keys: ['pooja'] }).success).toBe(false);
    expect(
      props.safeParse({ surface: 'ideas', chip_keys: ['room:pooja'], text: 'pooja' }).success,
    ).toBe(false);
    expect(SERVER_EVENT_ACTOR.search_chips_used).toBe('viewer');
    expect(SERVER_EVENT_ENTITY.search_chips_used).toBeNull();
    expect(SERVER_EVENTS_NEVER_FORWARDED.has('search_chips_used')).toBe(true);
  });

  it('studio_search_submitted accepts the old props and the new optional scope (version 2)', () => {
    const p = CLIENT_EVENT_PROPS.studio_search_submitted;
    expect(p.safeParse({ chip_count: 2, text_length: 10 }).success).toBe(true);
    expect(p.safeParse({ chip_count: 2, text_length: 10, scope: 'people' }).success).toBe(true);
    expect(p.safeParse({ chip_count: 2, text_length: 10, scope: 'boards' }).success).toBe(false);
    expect(EVENT_SCHEMA_VERSION.studio_search_submitted).toBe(2);
  });

  it('registers the client events with positions, ids and enums only', () => {
    expect(CLIENT_EVENT_PROPS.studio_suggest_used.safeParse({ position: 0 }).success).toBe(true);
    expect(CLIENT_EVENT_PROPS.studio_popular_used.safeParse({ position: 12 }).success).toBe(false);
    expect(CLIENT_EVENT_PROPS.studio_related_used.safeParse({ position: 3 }).success).toBe(true);
    expect(CLIENT_EVENT_PROPS.studio_people_opened.safeParse({ position: 3 }).success).toBe(true);
    expect(
      CLIENT_EVENT_PROPS.studio_category_opened.safeParse({ category_id: uuid, from: 'link' })
        .success,
    ).toBe(true);
    expect(
      CLIENT_EVENT_PROPS.studio_category_opened.safeParse({
        category_id: 'pooja-corners',
        from: 'link',
      }).success,
    ).toBe(false);
    expect(CLIENT_EVENT_PROPS.studio_facet_applied.safeParse({ kind: 'colour' }).success).toBe(
      true,
    );
    expect(CLIENT_EVENT_ENTITY.studio_category_opened).toBe('category_id');
  });
});
