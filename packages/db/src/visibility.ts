/**
 * The portfolio visibility rule as SQL text, for the worker and for the P8 public routes
 * (P6-PLAN §5, P6-N1). Its TypeScript twin is `apps/api/src/modules/portfolio/rules.ts`; one test
 * there runs both over the same fixtures so the two cannot drift.
 *
 * Railway has no public bucket (D-RW-03): nothing is copied anywhere on publish. Whoever serves
 * an image to a homeowner (P8) must check this rule at read time and then sign a link.
 *
 * Each function takes the table aliases used by the calling query and returns a boolean SQL
 * expression. Aliases are checked so the text can be spliced into a query safely.
 */

const ALIAS = /^[a-z_][a-z0-9_]{0,30}$/;

function alias(name: string): string {
  if (!ALIAS.test(name)) throw new Error(`visibility: bad SQL alias ${JSON.stringify(name)}`);
  return name;
}

/**
 * The owner is publicly visible (PROFILE-015): account neither suspended nor pending deletion,
 * verified, and holding at least one active category (primary or additional).
 * `pro` aliases `professionals`, `usr` aliases `users`.
 */
export function ownerPublicSql(pro = 'pr', usr = 'u'): string {
  const p = alias(pro);
  const u = alias(usr);
  return `(${u}.status NOT IN ('suspended', 'deletion_pending')
    AND ${p}.verification_status = 'verified'
    AND EXISTS (
      SELECT 1 FROM categories vis_c
      WHERE vis_c.status = 'active'
        AND (vis_c.id = ${p}.primary_category_id
          OR vis_c.id IN (SELECT vis_pc.category_id FROM professional_categories vis_pc
                          WHERE vis_pc.professional_id = ${p}.id))))`;
}

/**
 * A project is public: published, not deleted, not removed by Tatva, and its owner is public.
 * `project` aliases `portfolio_projects`.
 */
export function projectPublicSql(project = 'pp', pro = 'pr', usr = 'u'): string {
  const pp = alias(project);
  return `(${pp}.status = 'published'
    AND ${pp}.deleted_at IS NULL
    AND ${pp}.moderation_hidden_at IS NULL
    AND ${ownerPublicSql(pro, usr)})`;
}

/**
 * A ready image: its file is clean, metadata removed, approved by moderation (pending staff
 * review is not ready, D-RW-04) and not deleted, and the image is not hidden by staff.
 * `image` aliases `portfolio_images`, `file` aliases `files`.
 */
export function readyImageSql(image = 'pi', file = 'f'): string {
  const i = alias(image);
  const f = alias(file);
  return `(${f}.scan_status = 'clean'
    AND ${f}.exif_stripped
    AND ${f}.moderation_status = 'approved'
    AND ${f}.deleted_at IS NULL
    AND ${i}.moderation_hidden_at IS NULL)`;
}

/** An image a homeowner may see: ready, in a public project. */
export function imagePublicSql(
  image = 'pi',
  file = 'f',
  project = 'pp',
  pro = 'pr',
  usr = 'u',
): string {
  return `(${readyImageSql(image, file)} AND ${projectPublicSql(project, pro, usr)})`;
}
