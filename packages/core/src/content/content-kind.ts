/**
 * What a Studio design is (Track C Part 5, TC-5b; D-TC-76, D-TC-77; TC5-PLAN.md section 4.1). One
 * pure derivation from facts the readers already hold: the Studio row's source kind, the file's
 * source kind, the project's `ai_edited` flag, the library asset's content kind, the source channel
 * and (Phase 7) a post's kind. Nothing is stored; nothing is typed by staff. AI wins over every
 * other fact, so an AI image can never pass as a real project or a photo.
 */

export type ContentKind =
  | 'completed_project'
  | 'editorial'
  | 'product_photo'
  | 'designer_concept'
  | 'member_post'
  | 'ai_concept';

export interface ContentFacts {
  /** `studio_designs.source_kind`. */
  studioSource: 'idea' | 'licensed' | 'ai_concept' | 'member_post';
  /** `files.source_kind` of the design's photo, when known. */
  fileSource: 'user_upload' | 'ai_output' | 'licensed' | 'tatva_owned' | null;
  /** `portfolio_projects.ai_edited`, idea designs only. */
  projectAiEdited: boolean | null;
  /** `library_assets.content_kind`, library designs only. */
  libraryKind: 'editorial' | 'product_photo' | 'designer_concept' | 'ai_concept' | null;
  /** `content_sources.channel`, library designs only. */
  channel: string | null;
  /** A member post's kind (Phase 7); the branch exists now. */
  postKind: string | null;
}

/** The one tag a design's detail carries (null for a completed project and a member post). */
export type KindTag =
  'sample' | 'licensed' | 'tatva_editorial' | 'product_photo' | 'concept' | 'ai_concept';

/**
 * The content kind, or null for a photo from an AI-edited project: such a photo is never a
 * completed project and never shown (the `ideas_eligible` view already leaves it out).
 */
export function contentKind(f: ContentFacts): ContentKind | null {
  if (
    f.fileSource === 'ai_output' ||
    f.studioSource === 'ai_concept' ||
    f.libraryKind === 'ai_concept' ||
    f.postKind === 'ai_concept'
  ) {
    return 'ai_concept';
  }
  if (f.studioSource === 'idea') return f.projectAiEdited === true ? null : 'completed_project';
  if (f.studioSource === 'member_post') return 'member_post';
  if (f.libraryKind === 'product_photo' || f.channel === 'manufacturer') return 'product_photo';
  if (f.libraryKind === 'designer_concept') return 'designer_concept';
  return 'editorial';
}

/**
 * The tag for a kind (D-TC-77): "Tatva AI concept" always (a seed never hides it); otherwise "Sample" on
 * any seed design; then the kind's own tag. An editorial photo is "Tatva editorial" under the same
 * rule as the served library label (`labelFor`): a Tatva editorial channel or a Tatva-owned file.
 */
export function tagFor(kind: ContentKind, f: ContentFacts & { isSample: boolean }): KindTag | null {
  if (kind === 'ai_concept') return 'ai_concept';
  if (f.isSample) return 'sample';
  switch (kind) {
    case 'completed_project':
    case 'member_post':
      return null;
    case 'product_photo':
      return 'product_photo';
    case 'designer_concept':
      return 'concept';
    case 'editorial':
      return f.channel === 'tatva_editorial' || f.fileSource === 'tatva_owned'
        ? 'tatva_editorial'
        : 'licensed';
  }
}
