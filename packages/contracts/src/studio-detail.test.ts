import { describe, expect, it } from 'vitest';
import { StudioContentLabel } from './community';
import { CLIENT_EVENT_ENTITY, CLIENT_EVENT_PROPS, EVENT_SCHEMA_VERSION } from './events';
import {
  StudioContentKind,
  type StudioDesign,
  StudioDesignAttribution,
  StudioDesignCommunity,
  StudioFeedSetting,
  StudioKindTag,
  StudioRightsLineSetting,
  StudioSameMakerList,
} from './studio';

/** TC-5b shapes and events (TC5-PLAN.md sections 5 and 9; D-TC-76 to D-TC-88). */

const uuid = '7a7e11b0-0000-4000-8000-000000000001';
const at = '2026-11-06T00:00:00.000Z';
const NO_BADGES = { reviewed: false, site_verified_sizes: false };

const attribution = (o: Record<string, unknown> = {}) => ({
  design_id: uuid,
  content_kind: 'completed_project',
  tag: null,
  credit: { kind: 'professional', role: 'photo', name: 'Meera Shah', slug: 'meera-shah' },
  rights_line: null,
  badges: NO_BADGES,
  ...o,
});

const design = (): StudioDesign => ({
  id: uuid,
  title: 'A warm living room',
  summary: null,
  category: { slug: 'living-rooms', name: 'Living rooms' },
  is_seed: false,
  published_at: at,
  idea: {
    id: uuid,
    project_id: uuid,
    project_title: 'Courtyard home',
    professional: { id: uuid, slug: 'meera-shah', display_name: 'Meera Shah', verified: true },
    image: {
      file_id: uuid,
      display: 'https://tatva.example/api/v1/public/images/x/display/1',
      thumb: null,
      w400: null,
      w800: null,
      width: null,
      height: null,
      placeholder_hash: null,
      alt: 'A living room',
    },
    room_type: 'living',
    styles: [],
    caption: null,
    is_main: true,
    pair: null,
    published_at: at,
    is_sample: false,
  },
});

describe('StudioDesignAttribution (D-TC-78 to D-TC-81)', () => {
  it('holds the six kinds and six tags', () => {
    expect(StudioContentKind.options).toEqual([
      'completed_project',
      'editorial',
      'product_photo',
      'designer_concept',
      'member_post',
      'ai_concept',
    ]);
    expect(StudioKindTag.options).toEqual([
      'sample',
      'licensed',
      'tatva_editorial',
      'product_photo',
      'concept',
      'ai_concept',
    ]);
  });

  it('accepts each credit variant', () => {
    expect(StudioDesignAttribution.safeParse(attribution()).success).toBe(true);
    expect(
      StudioDesignAttribution.safeParse(
        attribution({
          content_kind: 'editorial',
          tag: 'licensed',
          credit: {
            kind: 'source',
            source_name: 'Asha Creator Studio',
            text: 'Photo by Asha Creator Studio, used under licence',
            url: 'https://asha.example/portfolio',
          },
          rights_line: 'Licensed to Tatva',
        }),
      ).success,
    ).toBe(true);
    expect(
      StudioDesignAttribution.safeParse(
        attribution({
          credit: { kind: 'source', source_name: 'Tatva editorial', text: 'Photo', url: null },
        }),
      ).success,
    ).toBe(true);
    expect(
      StudioDesignAttribution.safeParse(
        attribution({ content_kind: 'ai_concept', tag: 'ai_concept', credit: { kind: 'ai' } }),
      ).success,
    ).toBe(true);
  });

  it('is strict, and a Tatva AI credit carries no person', () => {
    expect(StudioDesignAttribution.safeParse(attribution({ extra: 1 })).success).toBe(false);
    expect(
      StudioDesignAttribution.safeParse(attribution({ credit: { kind: 'ai', name: 'Someone' } }))
        .success,
    ).toBe(false);
    expect(
      StudioDesignAttribution.safeParse(
        attribution({ credit: { kind: 'professional', role: 'owner', name: 'A', slug: 'a' } }),
      ).success,
    ).toBe(false);
    expect(
      StudioDesignAttribution.safeParse(attribution({ badges: { ...NO_BADGES, other: true } }))
        .success,
    ).toBe(false);
  });

  it('keeps the rights line nullable and at most 120 characters', () => {
    expect(StudioDesignAttribution.safeParse(attribution({ rights_line: null })).success).toBe(
      true,
    );
    expect(StudioDesignAttribution.safeParse(attribution({ rights_line: '' })).success).toBe(false);
    expect(
      StudioDesignAttribution.safeParse(attribution({ rights_line: 'x'.repeat(121) })).success,
    ).toBe(false);
  });
});

describe('StudioDesignCommunity and StudioSameMakerList (D-TC-82, D-TC-86)', () => {
  it('community is four fields, strict', () => {
    const c = { likes_count: 0, liked: false, comments_count: 0, saved: true };
    expect(StudioDesignCommunity.parse(c)).toEqual(c);
    expect(StudioDesignCommunity.safeParse({ ...c, saved_in: [] }).success).toBe(false);
    expect(StudioDesignCommunity.safeParse({ ...c, likes_count: -1 }).success).toBe(false);
  });

  it('same-maker holds up to 12 designs, strict', () => {
    expect(StudioSameMakerList.safeParse({ data: [] }).success).toBe(true);
    expect(StudioSameMakerList.safeParse({ data: Array(12).fill(design()) }).success).toBe(true);
    expect(StudioSameMakerList.safeParse({ data: Array(13).fill(design()) }).success).toBe(false);
    expect(StudioSameMakerList.safeParse({ data: [], next_cursor: null }).success).toBe(false);
  });
});

describe('settings (D-TC-80, D-TC-86, D-TC-88)', () => {
  it('studio.rights_line has a switch and two strings', () => {
    const v = {
      enabled: false,
      licensed: 'Licensed to Tatva',
      portfolio: 'Shared by the professional under the Tatva portfolio terms',
    };
    expect(StudioRightsLineSetting.parse(v)).toEqual(v);
    expect(StudioRightsLineSetting.safeParse({ ...v, licensed: '' }).success).toBe(false);
    expect(StudioRightsLineSetting.safeParse({ ...v, portfolio: 'x'.repeat(121) }).success).toBe(
      false,
    );
  });

  it('studio.feed takes an optional same_maker_limit of 0 to 12', () => {
    const base = { page_size: 20, related_limit: 6 };
    expect(StudioFeedSetting.safeParse(base).success).toBe(true);
    expect(StudioFeedSetting.parse({ ...base, same_maker_limit: 6 }).same_maker_limit).toBe(6);
    expect(StudioFeedSetting.safeParse({ ...base, same_maker_limit: 13 }).success).toBe(false);
  });
});

describe('labels and events (D-TC-77, D-TC-85, D-TC-87)', () => {
  it('StudioContentLabel accepts concept_by', () => {
    expect(StudioContentLabel.parse('concept_by')).toBe('concept_by');
  });

  it('studio_carousel_swiped carries an index of 0 to 49 only', () => {
    const p = CLIENT_EVENT_PROPS.studio_carousel_swiped;
    expect(p.safeParse({ index: 0 }).success).toBe(true);
    expect(p.safeParse({ index: 49 }).success).toBe(true);
    expect(p.safeParse({ index: 50 }).success).toBe(false);
    expect(p.safeParse({ index: 1.5 }).success).toBe(false);
    expect(p.safeParse({ index: 2, design_id: uuid }).success).toBe(false);
    expect(EVENT_SCHEMA_VERSION.studio_carousel_swiped).toBe(1);
    expect(CLIENT_EVENT_ENTITY.studio_carousel_swiped).toBeUndefined();
  });

  it('studio_category_opened accepts detail and still the three old values (version 2)', () => {
    const p = CLIENT_EVENT_PROPS.studio_category_opened;
    for (const from of ['feed', 'search', 'link', 'detail']) {
      expect(p.safeParse({ category_id: uuid, from }).success, from).toBe(true);
    }
    expect(p.safeParse({ category_id: uuid, from: 'home' }).success).toBe(false);
    expect(EVENT_SCHEMA_VERSION.studio_category_opened).toBe(2);
  });
});
