import { describe, expect, it } from 'vitest';
import { profilePhotoOf } from './profile-photo';

const img = (file_id: string) => ({
  file_id,
  url: `https://img.test/${file_id}`,
  width: 800,
  height: 800,
  alt: 'Work by Asha Rao',
});
const OWN = '00000000-0000-4000-8000-000000000a01';
const WORK = '00000000-0000-4000-8000-000000000b01';

describe('profilePhotoOf (MVP-T5)', () => {
  it("is the professional's own photo when the cover is no project's cover", () => {
    expect(profilePhotoOf({ cover: img(OWN), projects: [{ cover: img(WORK) }] })).toEqual(img(OWN));
    expect(profilePhotoOf({ cover: img(OWN), projects: [] })).toEqual(img(OWN));
  });

  it('is null when the cover fell back to a project cover', () => {
    expect(profilePhotoOf({ cover: img(WORK), projects: [{ cover: img(WORK) }] })).toBeNull();
  });

  it('is null with no cover at all', () => {
    expect(profilePhotoOf({ cover: null, projects: [{ cover: img(WORK) }] })).toBeNull();
  });
});
