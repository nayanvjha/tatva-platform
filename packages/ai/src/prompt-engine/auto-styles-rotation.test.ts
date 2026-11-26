import type { RoomReadingV3 } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FAKE_ROOM_V3 } from '../fake';
import { AUTO_OFFICE_STYLES, AUTO_ROOM_STYLES_V3, resolveAutoStylesV2 } from './index';

/**
 * RR-9 (AIA-0 section 10): two projects, a bedroom and a study read as a study-bedroom, both got
 * Japandi, Transitional, Contemporary Indian for 3 concepts. Under compiler 9 and later the Auto
 * pick must differ between projects of the same room type, in the first pick and in the 3-concept
 * set, while staying deterministic per project.
 */

const conf = (level: 'high' | 'medium' | 'low', score: number) => ({ level, score });
const piece = (category: string) => ({
  category,
  material: null,
  condition: 'good' as const,
  box: null,
  confidence: conf('high', 0.9),
});

const BEDROOM: RoomReadingV3 = {
  ...FAKE_ROOM_V3,
  room_type_guess: 'bedroom',
  field_confidence: { ...FAKE_ROOM_V3.field_confidence, room_type: conf('high', 0.85) },
  furniture: [piece('bed'), piece('fabric-wardrobe')],
};
const STUDY_BEDROOM: RoomReadingV3 = {
  ...BEDROOM,
  room_type_guess: 'study',
  field_confidence: { ...FAKE_ROOM_V3.field_confidence, room_type: conf('low', 0.3) },
  furniture: [piece('desk'), piece('bed-frame')],
};
const SEMINAR: RoomReadingV3 = {
  ...BEDROOM,
  room_type_guess: 'other',
  field_confidence: { ...FAKE_ROOM_V3.field_confidence, room_type: conf('medium', 0.6) },
  furniture: [piece('desk'), piece('desk'), piece('projector-screen')],
};

/** Fixed project ids (uuid-shaped), so a failure reproduces. */
const projects = Array.from(
  { length: 60 },
  (_, i) => `00000000-0000-4000-8000-${String(i * 7919 + 17).padStart(12, '0')}`,
);

type Case = {
  name: string;
  reading: RoomReadingV3 | { room_type_guess: 'bedroom' | 'study' } | null;
  roomType: Parameters<typeof resolveAutoStylesV2>[2];
  lead: readonly string[];
};

const cases: Case[] = [
  {
    name: 'bedroom (reading)',
    reading: BEDROOM,
    roomType: 'auto',
    lead: AUTO_ROOM_STYLES_V3.bedroom_guest.slice(0, 3),
  },
  {
    name: 'study-bedroom (reading)',
    reading: STUDY_BEDROOM,
    roomType: 'auto',
    lead: AUTO_ROOM_STYLES_V3.bedroom_guest.slice(0, 3),
  },
  {
    name: 'master bedroom (setting)',
    reading: null,
    roomType: 'bedroom_master',
    lead: AUTO_ROOM_STYLES_V3.bedroom_master.slice(0, 3),
  },
  {
    name: 'study (setting)',
    reading: null,
    roomType: 'study_home_office',
    lead: AUTO_ROOM_STYLES_V3.study_home_office.slice(0, 3),
  },
  {
    name: 'study (reading guess)',
    reading: { room_type_guess: 'study' },
    roomType: 'auto',
    lead: AUTO_ROOM_STYLES_V3.study_home_office.slice(0, 3),
  },
  {
    name: 'seminar room',
    reading: SEMINAR,
    roomType: 'auto',
    lead: AUTO_OFFICE_STYLES.slice(0, 3),
  },
];

describe('RR-9 Auto style rotation (compiler 9 table)', () => {
  for (const c of cases) {
    it(`${c.name}: the first pick and the 3-concept set vary across projects`, () => {
      const firsts = new Set<string>();
      const sets = new Set<string>();
      const orders = new Set<string>();
      for (const key of projects) {
        const one = resolveAutoStylesV2(c.reading, null, c.roomType, 1, { key, table: 'v3' });
        const three = resolveAutoStylesV2(c.reading, null, c.roomType, 3, { key, table: 'v3' });
        expect(one).toHaveLength(1);
        expect(three).toHaveLength(3);
        // One concept and the first of three are the same pick.
        expect(three[0]).toBe(one[0]);
        // The first pick stays one of the room's own lead picks (warm bedroom, professional office).
        expect(c.lead).toContain(one[0]);
        expect(three[0]).not.toBe('minimal');
        expect(three).not.toContain('minimal');
        // No repeats within a run.
        expect(new Set(three).size).toBe(3);
        // Deterministic per project.
        expect(resolveAutoStylesV2(c.reading, null, c.roomType, 3, { key, table: 'v3' })).toEqual(
          three,
        );
        firsts.add(one[0]!);
        sets.add([...three].sort().join(','));
        orders.add(three.join(','));
      }
      expect(firsts.size).toBe(3);
      // Before RR-9 every project of a room type got the same set (sets.size was 1).
      expect(sets.size).toBeGreaterThan(2);
      expect(orders.size).toBeGreaterThan(5);
    });
  }

  it('an office only ever gets professional styles', () => {
    for (const key of projects) {
      const got = resolveAutoStylesV2(SEMINAR, null, 'auto', 3, { key, table: 'v3' });
      for (const s of got) expect(AUTO_OFFICE_STYLES).toContain(s);
    }
  });

  it('"More like this" avoids the styles already shown while others remain', () => {
    for (const key of projects.slice(0, 20)) {
      const shown = resolveAutoStylesV2(BEDROOM, null, 'auto', 3, { key, table: 'v3' });
      const more = resolveAutoStylesV2(BEDROOM, null, 'auto', 3, {
        key,
        table: 'v3',
        avoid: shown,
      });
      expect(new Set(more).size).toBe(3);
      for (const s of more) expect(shown).not.toContain(s);
      expect(more[0]).not.toBe('minimal');
    }
  });

  it('a kept style still leads', () => {
    const got = resolveAutoStylesV2(
      BEDROOM,
      {
        liked_styles: ['industrial'],
        disliked_styles: [],
        liked_materials: [],
        avoid_materials: [],
        colour_mood: null,
      },
      'auto',
      3,
      { key: projects[0], table: 'v3' },
    );
    expect(got[0]).toBe('industrial');
    expect(new Set(got).size).toBe(3);
  });
});
