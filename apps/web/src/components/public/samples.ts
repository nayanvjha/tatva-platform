import type { ProfessionalProfile, PublicProjectImage } from '@tatva/contracts';

// Sample data for the local kit gallery and unit tests only. Seeded trade and locality names.
const ref = (name: string, n: number) => ({
  id: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`,
  slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  name,
});
const VERIFIED_AT = '2026-09-08T05:30:00.000Z';

export const SAMPLE_PROFILE: ProfessionalProfile = {
  id: '00000000-0000-4000-8000-000000000001',
  slug: 'sample-studio',
  display_name: 'Sample Studio',
  business_name: 'Sample Studio Interiors',
  headline: null,
  bio: 'We design calm, practical homes for families in Gurugram.',
  primary_category: ref('Interior Designer', 10),
  categories: [ref('Interior Designer', 10), ref('Carpenter', 11)],
  services: [ref('Modular kitchens', 20)],
  localities: [ref('DLF Phase 2', 30), ref('Sector 56', 31)],
  years_experience: 12,
  team_size: 6,
  cover: null,
  verification: {
    verified_at: VERIFIED_AT,
    checked_doc_types: ['gov_photo_id', 'gst_certificate'],
    coa_checked_at: null,
    references_confirmed: 2,
    checks: [
      { kind: 'gov_photo_id', doc_type: 'gov_photo_id', count: null, checked_at: VERIFIED_AT },
      { kind: 'business_proof', doc_type: 'gst_certificate', count: null, checked_at: VERIFIED_AT },
      { kind: 'references', doc_type: null, count: 2, checked_at: null },
    ],
  },
  first_reply_median_s: null,
  projects: [
    {
      id: '00000000-0000-4000-8000-000000000050',
      title: 'Compact modular kitchen for a 3 BHK',
      room_type: 'kitchen',
      cover: null,
      image_count: 8,
      ai_edited: true,
      first_published_at: VERIFIED_AT,
    },
    {
      id: '00000000-0000-4000-8000-000000000051',
      title: 'Living room with teak panelling',
      room_type: 'living',
      cover: null,
      image_count: 1,
      ai_edited: false,
      first_published_at: VERIFIED_AT,
    },
  ],
  share_url: 'http://website.localhost:3001/professionals/sample-studio',
  viewer: null,
  is_sample: false,
};

/** Eight photos with no files behind them: each box shows its alt text on the subtle ground. */
export const SAMPLE_IMAGES: PublicProjectImage[] = Array.from({ length: 8 }, (_, i) => ({
  id: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
  file_id: `00000000-0000-4000-8000-0000000003${String(i).padStart(2, '0')}`,
  url: `/kit-sample/photo-${i + 1}.jpg`,
  width: 1600,
  height: 1200,
  alt: '',
  caption: i === 0 ? 'Tall storage around the door.' : null,
  crop: null,
  pair:
    i < 2
      ? {
          key: '00000000-0000-4000-8000-000000000200',
          role: i === 0 ? 'before' : 'after',
          with_image_id: `00000000-0000-4000-8000-0000000001${i === 0 ? '01' : '00'}`,
        }
      : null,
}));
