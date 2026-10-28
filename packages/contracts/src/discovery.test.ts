import { describe, expect, it } from 'vitest';
import {
  CreateLead,
  HomeFeed,
  isReservedSlug,
  ListProfessionalsQuery,
  normaliseSearchText,
  ProfessionalCard,
  ProfessionalProfile,
  SearchProfessionalsBody,
} from './discovery';

const ID = '6f1b7a52-0f7b-4d1e-9a5e-1c2d3e4f5a6b';
const NOTICE = '0e7a1b2c-3d4e-4f50-8a1b-2c3d4e5f6a7b';

describe('GET /professionals query (MVP-D-077, MVP-D-042)', () => {
  it('accepts structured filters and normalises a single locality to a list', () => {
    expect(
      ListProfessionalsQuery.parse({
        category: 'carpenter',
        locality: 'sector-56',
        years_min: '5',
        count_only: 'true',
        limit: '20',
      }),
    ).toEqual({
      category: 'carpenter',
      locality: ['sector-56'],
      years_min: 5,
      count_only: true,
      limit: 20,
    });
    expect(ListProfessionalsQuery.parse({ locality: [ID, 'dlf-phase-1'] }).locality).toEqual([
      ID,
      'dlf-phase-1',
    ]);
  });

  it('refuses free text, availability, six localities, other bands and pages over 50', () => {
    for (const bad of [
      { q: 'wardrobe' },
      { availability: 'now' },
      { locality: ['a', 'b', 'c', 'd', 'e', 'f'] },
      { years_min: '2' },
      { limit: '51' },
      { category: 'Carpenter' },
    ]) {
      expect(ListProfessionalsQuery.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('POST /professionals/search body (DISCOVERY-002)', () => {
  it('normalises the text: NFC, trim, lower case, collapsed spaces', () => {
    expect(normaliseSearchText('  False   CEILING\n')).toBe('false ceiling');
    expect(SearchProfessionalsBody.parse({ q: ' Wardrobe ' }).q).toBe('wardrobe');
  });

  it('refuses short or long text, phone numbers and unknown fields', () => {
    expect(SearchProfessionalsBody.safeParse({ q: ' a ' }).success).toBe(false);
    expect(SearchProfessionalsBody.safeParse({ q: 'x'.repeat(101) }).success).toBe(false);
    const digits = SearchProfessionalsBody.safeParse({ q: 'call 9876543210' });
    expect(digits.success).toBe(false);
    expect(digits.error?.issues[0]?.message).toBe('digits_not_allowed');
    expect(SearchProfessionalsBody.safeParse({ q: 'sector 56' }).success).toBe(true);
    expect(SearchProfessionalsBody.safeParse({ q: 'kitchen', sort: 'rating' }).success).toBe(false);
  });
});

describe('slugs (SEO-001)', () => {
  it('reserves me, search, requirements and former-*', () => {
    expect(isReservedSlug('me')).toBe(true);
    expect(isReservedSlug('search')).toBe(true);
    expect(isReservedSlug('former-sharma')).toBe(true);
    expect(isReservedSlug('requirements')).toBe(true);
    expect(isReservedSlug('sharma-interiors')).toBe(false);
  });
});

const card = {
  id: ID,
  slug: 'kavya-rao',
  display_name: 'Kavya Rao',
  business_name: 'Rao Design Studio',
  primary_category: { id: ID, slug: 'interior-designer', name: 'Interior Designer' },
  categories: [],
  localities: [{ id: ID, slug: 'sector-56', name: 'Sector 56' }],
  years_experience: 9,
  cover: {
    file_id: '00000000-0000-4000-8000-000000000077',
    url: 'https://x/y.jpg',
    width: 2048,
    height: 1536,
    alt: 'Work by Kavya Rao: Kitchen',
  },
  verified_at: '2026-08-12T05:00:00.000Z',
  first_reply_median_s: null,
  is_sample: false,
};

describe('public payloads carry public fields only (PROFILE-017)', () => {
  it('refuses a card with a phone, rating or price', () => {
    expect(ProfessionalCard.safeParse(card).success).toBe(true);
    for (const extra of [
      { phone: '+919800000000' },
      { rating: 4.5 },
      { price: 100 },
      { gstin: 'x' },
    ]) {
      expect(ProfessionalCard.safeParse({ ...card, ...extra }).success).toBe(false);
    }
  });

  it('refuses a profile carrying a COA number or an email', () => {
    const { verified_at: _verifiedAt, ...cardFields } = card;
    const profile = {
      ...cardFields,
      headline: null,
      bio: null,
      services: [],
      team_size: null,
      verification: {
        verified_at: '2026-08-12T05:00:00.000Z',
        checked_doc_types: ['gov_photo_id'],
        coa_checked_at: null,
        references_confirmed: 2,
        checks: [{ kind: 'gov_photo_id', doc_type: 'gov_photo_id', count: null, checked_at: null }],
      },
      projects: [],
      share_url: 'https://tatva.in/professionals/kavya-rao',
      viewer: null,
    };
    expect(ProfessionalProfile.safeParse(profile).success).toBe(true);
    expect(ProfessionalProfile.safeParse({ ...profile, coa_registration_no: 'CA/1' }).success).toBe(
      false,
    );
    expect(ProfessionalProfile.safeParse({ ...profile, email: 'a@b.in' }).success).toBe(false);
  });

  it('keeps the cut and P9 home lists empty (D-P8-40)', () => {
    const feed = {
      categories: [],
      near_you: { locality: null, professionals: [card] },
      conversations: [],
      upcoming_consultations: [],
      updates: [],
      is_first_run: true,
    };
    expect(HomeFeed.safeParse(feed).success).toBe(true);
    expect(HomeFeed.safeParse({ ...feed, updates: [{ id: ID }] }).success).toBe(false);
  });
});

describe('sample label (0.33.0, D-FO-01)', () => {
  it('requires is_sample on a card and a profile and accepts true', () => {
    const { is_sample: _s, ...bare } = card;
    expect(ProfessionalCard.safeParse(bare).success).toBe(false);
    expect(ProfessionalCard.safeParse({ ...card, is_sample: true }).success).toBe(true);
    expect(ProfessionalCard.safeParse({ ...card, is_sample: 'yes' }).success).toBe(false);
  });
});

describe('POST /leads body (08 §2.16)', () => {
  const base = { consent_notice_id: NOTICE };
  it('needs a phone or an email, a message for contact, a category for the waitlist', () => {
    expect(
      CreateLead.safeParse({ ...base, kind: 'pro_interest', phone: '9876543210' }).success,
    ).toBe(true);
    expect(CreateLead.safeParse({ ...base, kind: 'pro_interest', name: 'Ravi' }).success).toBe(
      false,
    );
    expect(CreateLead.safeParse({ ...base, kind: 'contact', email: 'a@b.in' }).success).toBe(false);
    expect(
      CreateLead.safeParse({ ...base, kind: 'contact', email: 'a@b.in', message: 'Hello' }).success,
    ).toBe(true);
    expect(
      CreateLead.safeParse({ ...base, kind: 'category_waitlist', email: 'a@b.in' }).success,
    ).toBe(false);
    expect(
      CreateLead.safeParse({ ...base, kind: 'category_waitlist', email: 'a@b.in', category_id: ID })
        .success,
    ).toBe(true);
  });

  it('drops utm values that are not plain tokens and refuses unknown fields', () => {
    const lead = CreateLead.parse({
      ...base,
      kind: 'homeowner_interest',
      email: 'a@b.in',
      utm: { source: 'whatsapp', medium: 'Bad Value!', campaign: null },
    });
    expect(lead.utm).toEqual({ source: 'whatsapp', medium: null, campaign: null });
    expect(
      CreateLead.safeParse({ ...base, kind: 'contact', email: 'a@b.in', message: 'x', city: 'x' })
        .success,
    ).toBe(false);
  });
});
