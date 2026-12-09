/** The fields of a public image this helper reads (`PublicImage` in @tatva/contracts). */
interface Image {
  file_id: string;
}

/**
 * MVP-T5: the professional's own approved profile photo on the public profile, or null for the
 * initials. The profile's `cover` is that photo when there is one, and otherwise falls back to a
 * published project's cover (DISCOVERY-012). Project covers are portfolio files and the profile
 * photo is a `cover` purpose file, so they never share an id: the cover is the professional's own
 * photo exactly when no project cover has its file id. Derived, so the response shape is unchanged
 * and every installed phone build still reads the profile.
 */
export function profilePhotoOf<T extends Image>(profile: {
  cover: T | null;
  projects: readonly { cover: T | null }[];
}): T | null {
  const cover = profile.cover;
  if (!cover) return null;
  return profile.projects.some((p) => p.cover?.file_id === cover.file_id) ? null : cover;
}
