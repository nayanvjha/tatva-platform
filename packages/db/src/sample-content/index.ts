import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normaliseSearchText } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import {
  DERIVATIVES,
  encodeDerivative,
  keys,
  MAX_INPUT_PIXELS,
  sizesOf,
  type EncodedDerivative,
  type Storage,
  type Variant,
} from '@tatva/storage';
import type { Sql, TransactionSql } from 'postgres';
import sharp from 'sharp';
import { SAMPLE_PHOTOS, SAMPLE_PROFESSIONALS, type SampleProfessional } from './data';

export { SAMPLE_PHOTOS, SAMPLE_PROFESSIONALS } from './data';

/**
 * Staging sample content (first-open release, TATVA-DOCS/23-APP-UI-AUDIT Part 2; D-FO-01 to
 * D-FO-04). Writes about fifteen clearly labelled sample professionals (`professionals.is_sample`)
 * with published portfolio projects, so Home, Discover, Ideas and search are not empty on staging.
 *
 * Hard guard: every entry point throws unless `APP_ENV` is `staging`. Tests may pass
 * `{ allowTestDatabase: true }`, which additionally requires `APP_ENV=test` (the temp database);
 * the CLI never passes it, so local, development and production are refused.
 *
 * Nobody can sign in as a sample: each user's phone is `+910000000NNN`, which the database accepts
 * (`users_phone_e164_ck`) but `normalisePhone` (@tatva/core) refuses because an Indian mobile
 * number starts with 6 to 9. `POST /auth/otp/request` therefore answers VALIDATION_FAILED before
 * any challenge exists, and no OTP, SMS or session can ever be issued for these accounts (D-FO-02).
 */

export const SAMPLE_PHOTOS_DIR = join(__dirname, '..', '..', 'sample-content', 'photos');
/** Unassignable on purpose: the 10 digits after +91 start with 0, never a mobile number. */
export const samplePhone = (index: number): string =>
  `+910000000${String(101 + index).padStart(3, '0')}`;
export const SAMPLE_PHONE_PATTERN = '^\\+910000000[0-9]{3}$';

/** The rights record on every sample file (MB-6 `rightsCompleteness`: complete for tatva_owned). */
export const SAMPLE_RIGHTS = {
  licence_id: 'tatva-assignment',
  author: 'Tatva (design asset library)',
  model_release: { present: false },
  restrictions:
    'Staging sample content only (first-open D2). Never shown publicly as a real project; replace with real photos before launch.',
} as const;

export interface GuardOptions {
  /** Tests only: allow `APP_ENV=test` against a throwaway database. */
  allowTestDatabase?: boolean;
}

export class SampleContentRefused extends Error {
  override name = 'SampleContentRefused';
}

/** Throws unless this is staging (or an explicit test run against a temp database). */
export function assertSampleEnvironment(appEnv: string | undefined, opts: GuardOptions = {}): void {
  if (appEnv === 'staging') return;
  if (opts.allowTestDatabase === true && appEnv === 'test') return;
  throw new SampleContentRefused(
    `sample content runs only on staging (APP_ENV is ${JSON.stringify(appEnv ?? null)})`,
  );
}

export interface SeedResult {
  professionals: number;
  created: number;
  projects: number;
  images: number;
}

export interface RemoveResult {
  professionals: number;
  files: number;
  objects: number;
}

export interface Encoded {
  sha256: string;
  width: number;
  height: number;
  rungs: Record<Variant, EncodedDerivative>;
}

/** Encodes one photo with the shared derivative ladder (@tatva/storage), the same as J-12. */
export async function encodePhoto(bytes: Buffer): Promise<Encoded> {
  const { data, info } = await sharp(bytes, { failOn: 'error', limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const fromRaw = () =>
    sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } });
  const rungs = {
    original: await encodeDerivative(fromRaw, DERIVATIVES.original),
    display: await encodeDerivative(fromRaw, DERIVATIVES.display),
    thumb: await encodeDerivative(fromRaw, DERIVATIVES.thumb),
    w800: await encodeDerivative(fromRaw, DERIVATIVES.w800),
    w400: await encodeDerivative(fromRaw, DERIVATIVES.w400),
  };
  return {
    sha256: createHash('sha256').update(rungs.original.bytes).digest('hex'),
    width: info.width,
    height: info.height,
    rungs,
  };
}

class PhotoCache {
  private readonly cache = new Map<string, Promise<Encoded>>();
  constructor(private readonly dir: string) {}
  get(name: string): Promise<Encoded> {
    let hit = this.cache.get(name);
    if (!hit) {
      hit = encodePhoto(readFileSync(join(this.dir, `${name}.jpg`)));
      this.cache.set(name, hit);
    }
    return hit;
  }
}

export const VARIANTS: readonly Variant[] = ['original', 'display', 'thumb', 'w800', 'w400'];
export const contentType = (v: Variant) =>
  v === 'w400' || v === 'w800' ? 'image/webp' : 'image/jpeg';

/**
 * Uploads one file's rungs to the private bucket and inserts its `files` row: clean, approved,
 * metadata stripped, every variant the read path serves, `source_kind = 'tatva_owned'` with a
 * complete rights record. `files.visibility` stays private (D-RW-03: public means "passes the
 * eligibility rule", never a public object). Features (thumbhash, pHash, colours) are filled by the
 * worker's hourly J-33 backfill, the same path every pre-MB-2 file took.
 */
async function insertFile(
  tx: TransactionSql,
  storage: Storage,
  ownerUserId: string,
  purpose: 'cover' | 'portfolio',
  photo: Encoded,
): Promise<string> {
  const id = randomUUID();
  const variants: Partial<Record<Variant, string>> = {};
  for (const v of VARIANTS) {
    variants[v] = keys.variant(id, v);
    await storage.write(variants[v], photo.rungs[v].bytes, contentType(v));
  }
  await tx`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, sniffed_mime, size_bytes,
                       width, height, sha256, variants, variants_meta, scan_status, moderation_status,
                       exif_stripped, upload_completed_at, source_kind, rights)
    VALUES (${id}, ${ownerUserId}, ${purpose}::file_purpose, 'private', ${variants.original!},
            'image/jpeg', 'image/jpeg', ${photo.rungs.original.bytes.length}, ${photo.width},
            ${photo.height}, ${photo.sha256}, ${JSON.stringify(variants)}::jsonb,
            ${JSON.stringify(sizesOf(photo.rungs))}::jsonb, 'clean', 'approved', true, now(),
            'tatva_owned', ${JSON.stringify(SAMPLE_RIGHTS)}::jsonb)`;
  return id;
}

interface Taxonomy {
  categories: Map<string, { id: string; name: string }>;
  localities: Map<string, { id: string; name: string }>;
  styles: Map<string, { id: string; name: string }>;
  tags: Map<string, string>;
  services: Map<string, { id: string; name: string }[]>;
}

async function loadTaxonomy(sql: Sql | TransactionSql): Promise<Taxonomy> {
  const cats = await sql<{ id: string; slug: string; name: string }[]>`
    SELECT id, slug, name FROM categories WHERE status = 'active'`;
  const locs = await sql<{ id: string; slug: string; name: string }[]>`
    SELECT id, slug, name FROM localities WHERE active`;
  const styles = await sql<{ id: string; slug: string; name: string }[]>`
    SELECT id, slug::text AS slug, name FROM styles WHERE status <> 'inactive'`;
  const tags = await sql<{ id: string; key: string }[]>`
    SELECT id, kind::text || ':' || slug::text AS key FROM tags WHERE status = 'active'`;
  // Services are ops data (seed 003 seeds none, D-P4-02): use up to three that exist, never create any.
  const services = await sql<{ id: string; name: string; category_id: string }[]>`
    SELECT id, name, category_id FROM services WHERE active ORDER BY sort_order, name`;
  const byCat = new Map<string, { id: string; name: string }[]>();
  for (const s of services) {
    const list = byCat.get(s.category_id) ?? [];
    if (list.length < 3) list.push({ id: s.id, name: s.name });
    byCat.set(s.category_id, list);
  }
  return {
    categories: new Map(cats.map((c) => [c.slug, c])),
    localities: new Map(locs.map((l) => [l.slug, l])),
    styles: new Map(styles.map((s) => [s.slug, s])),
    tags: new Map(tags.map((t) => [t.key, t.id])),
    services: byCat,
  };
}

function need<T>(map: Map<string, T>, key: string, what: string): T {
  const v = map.get(key);
  if (!v) throw new Error(`sample content: ${what} ${JSON.stringify(key)} is not in the seeds`);
  return v;
}

/** The same text MB-5 searches (apps/api portfolio/search-text.ts); sample text has no personal data. */
function searchText(parts: readonly (string | null | undefined)[]): string {
  return normaliseSearchText(
    parts.filter((p): p is string => !!p && p.trim() !== '').join(' '),
  ).slice(0, 4000);
}

/**
 * Writes the catalogue. Idempotent: a professional that already exists (by `sample-` slug) gets
 * its profile text, links and flags refreshed, and keeps its projects and files; a missing
 * project (by title) is added. Refuses to touch a slug or phone held by a real record.
 */
export async function seedSampleContent(
  sql: Sql,
  storage: Storage,
  opts: GuardOptions & {
    appEnv?: string;
    photosDir?: string;
    catalogue?: readonly SampleProfessional[];
  } = {},
): Promise<SeedResult> {
  assertSampleEnvironment(opts.appEnv ?? process.env.APP_ENV, opts);
  const catalogue = opts.catalogue ?? SAMPLE_PROFESSIONALS;
  const photos = new PhotoCache(opts.photosDir ?? SAMPLE_PHOTOS_DIR);
  const tax = await loadTaxonomy(sql);
  const result: SeedResult = { professionals: 0, created: 0, projects: 0, images: 0 };

  for (const [index, pro] of catalogue.entries()) {
    if (!pro.slug.startsWith('sample-'))
      throw new Error(`sample slug must start with sample-: ${pro.slug}`);
    const category = need(tax.categories, pro.category, 'category');
    const localities = pro.localities.map((l) => need(tax.localities, l, 'locality'));
    const services = tax.services.get(category.id) ?? [];
    // Photos are encoded only when a file is actually written, so a repeat run stays cheap.
    for (const n of [pro.cover, ...pro.projects.flatMap((p) => p.photos)]) {
      if (!SAMPLE_PHOTOS[n]) throw new Error(`sample content: unknown photo ${n}`);
    }

    await sql.begin(async (tx) => {
      const phone = samplePhone(index);
      // A real record holding this slug, this phone, or this phone's account: never touched.
      const [clash] = await tx<{ id: string }[]>`
        SELECT pr.id FROM professionals pr
         WHERE NOT pr.is_sample
           AND (pr.slug = ${pro.slug} OR pr.user_id IN (SELECT id FROM users WHERE phone = ${phone}))
        UNION ALL
        SELECT u.id FROM users u
         WHERE u.phone = ${phone}
           AND NOT EXISTS (SELECT 1 FROM professionals p2 WHERE p2.user_id = u.id AND p2.is_sample)
        LIMIT 1`;
      if (clash) {
        throw new SampleContentRefused(`${pro.slug} or ${phone} belongs to a real professional`);
      }
      const [user] = await tx<{ id: string }[]>`
        INSERT INTO users (phone, name, status, active_role)
        VALUES (${phone}, ${pro.displayName}, 'active', 'professional')
        ON CONFLICT (phone) WHERE phone IS NOT NULL
        DO UPDATE SET name = EXCLUDED.name, status = 'active', active_role = 'professional'
        RETURNING id`;
      const userId = user!.id;
      await tx`
        INSERT INTO user_roles (user_id, role) VALUES (${userId}, 'professional')
        ON CONFLICT DO NOTHING`;

      const [existing] = await tx<{ id: string; cover_file_id: string | null }[]>`
        SELECT id, cover_file_id FROM professionals WHERE slug = ${pro.slug}`;
      let proId: string;
      if (existing) {
        proId = existing.id;
        await tx`
          UPDATE professionals
             SET display_name = ${pro.displayName}, business_name = ${pro.businessName},
                 headline = ${pro.headline}, bio = ${pro.bio}, primary_category_id = ${category.id},
                 years_experience = ${pro.years}, team_size = ${pro.teamSize}, is_sample = true,
                 verification_status = 'verified', verified_at = coalesce(verified_at, now()),
                 deleted_at = NULL, profile_missing_items = '{}'
           WHERE id = ${proId}`;
      } else {
        const [row] = await tx<{ id: string }[]>`
          INSERT INTO professionals (user_id, slug, display_name, business_name, headline, bio,
                                     primary_category_id, years_experience, team_size,
                                     verification_status, verified_at, onboarding_completed_at,
                                     profile_missing_items, is_sample)
          VALUES (${userId}, ${pro.slug}, ${pro.displayName}, ${pro.businessName}, ${pro.headline},
                  ${pro.bio}, ${category.id}, ${pro.years}, ${pro.teamSize}, 'verified', now(), now(),
                  '{}', true)
          RETURNING id`;
        proId = row!.id;
        result.created += 1;
        // The verification history says how this record became verified: by the sample seed, not
        // by a staff decision. No case, documents or staff row are invented (D-FO-02), so the
        // public "What Tatva verified" list stays empty rather than claiming checks.
        await tx`
          INSERT INTO verification_events (professional_id, kind, reason_code)
          VALUES (${proId}, 'verified', 'sample_content')`;
      }

      await tx`DELETE FROM professional_localities WHERE professional_id = ${proId}`;
      for (const l of localities) {
        await tx`INSERT INTO professional_localities (professional_id, locality_id) VALUES (${proId}, ${l.id})`;
      }
      await tx`DELETE FROM professional_services WHERE professional_id = ${proId}`;
      for (const s of services) {
        await tx`INSERT INTO professional_services (professional_id, service_id) VALUES (${proId}, ${s.id})`;
      }

      if (!existing?.cover_file_id) {
        const cover = await insertFile(tx, storage, userId, 'cover', await photos.get(pro.cover));
        await tx`UPDATE professionals SET cover_file_id = ${cover} WHERE id = ${proId}`;
      }

      const have = new Set(
        (
          await tx<{ title: string }[]>`
            SELECT title FROM portfolio_projects WHERE professional_id = ${proId} AND deleted_at IS NULL`
        ).map((r) => r.title),
      );
      for (const [order, project] of pro.projects.entries()) {
        if (have.has(project.title)) continue;
        const locality = need(tax.localities, project.locality, 'locality');
        // Older projects publish earlier, so the feed order (newest first) follows the year.
        const publishedAt = new Date(Date.UTC(project.year, 2 + order, 10 + index));
        const [pp] = await tx<{ id: string }[]>`
          INSERT INTO portfolio_projects (professional_id, title, category_id, service_ids, room_type,
                                          locality_id, year, description, rights_confirmed_at, status,
                                          sort_order, published_at, show_in_ideas)
          VALUES (${proId}, ${project.title}, ${category.id}, ${services.map((s) => s.id)}::uuid[],
                  ${project.room}::room_type, ${locality.id}, ${project.year}, ${project.description},
                  now(), 'published', ${order}, ${publishedAt.toISOString()}::timestamptz, true)
          RETURNING id`;
        const projectId = pp!.id;
        let cover: string | null = null;
        const captions: string[] = [];
        const rooms: string[] = [];
        for (const [i, name] of project.photos.entries()) {
          const meta = SAMPLE_PHOTOS[name]!;
          const fileId = await insertFile(tx, storage, userId, 'portfolio', await photos.get(name));
          const [img] = await tx<{ id: string }[]>`
            INSERT INTO portfolio_images (project_id, file_id, caption, sort_order, room_type)
            VALUES (${projectId}, ${fileId}, ${meta.caption}, ${i}, ${meta.room}::room_type)
            RETURNING id`;
          cover ??= img!.id;
          captions.push(meta.caption);
          rooms.push(ROOM_LABEL[meta.room as keyof typeof ROOM_LABEL] ?? '');
          for (const tag of meta.tags) {
            const tagId = tax.tags.get(tag);
            if (!tagId) continue;
            await tx`
              INSERT INTO file_tags (file_id, tag_id, source, created_by)
              VALUES (${fileId}, ${tagId}, 'professional', ${userId}) ON CONFLICT DO NOTHING`;
          }
          result.images += 1;
        }
        const styleNames: string[] = [];
        for (const slug of project.styles.slice(0, 2)) {
          const style = tax.styles.get(slug);
          if (!style) continue;
          styleNames.push(style.name);
          await tx`
            INSERT INTO portfolio_project_styles (project_id, style_id) VALUES (${projectId}, ${style.id})
            ON CONFLICT DO NOTHING`;
        }
        const text = searchText([
          project.title,
          project.description,
          category.name,
          ...services.map((s) => s.name),
          locality.name,
          ...styleNames,
          ROOM_LABEL[project.room as keyof typeof ROOM_LABEL],
          ...rooms,
          ...captions,
        ]);
        await tx`
          UPDATE portfolio_projects SET cover_image_id = ${cover}, search_text = ${text}
           WHERE id = ${projectId}`;
        result.projects += 1;
      }
      await tx`
        UPDATE professionals
           SET last_portfolio_published_at = (SELECT max(published_at) FROM portfolio_projects
                                               WHERE professional_id = ${proId} AND status = 'published')
         WHERE id = ${proId}`;
    });
    result.professionals += 1;
  }
  return result;
}

/**
 * Removes every sample professional (`is_sample`), their accounts, projects, files and stored
 * objects. Conversations, reports and moderation rows that staging testers created against a
 * sample are removed with it (they point at a record that is going away). Board items that saved
 * a sample photo keep their snapshot and show as unavailable (`ON DELETE SET NULL`, Canvas rule 3).
 * One transaction: if anything else still references a sample, nothing is removed.
 */
export async function removeSampleContent(
  sql: Sql,
  storage: Storage,
  opts: GuardOptions & { appEnv?: string } = {},
): Promise<RemoveResult> {
  assertSampleEnvironment(opts.appEnv ?? process.env.APP_ENV, opts);
  const pros = await sql<{ id: string; user_id: string }[]>`
    SELECT id, user_id FROM professionals WHERE is_sample`;
  if (pros.length === 0) return { professionals: 0, files: 0, objects: 0 };
  const proIds = pros.map((p) => p.id);
  const userIds = pros.map((p) => p.user_id);
  const files = await sql<{ id: string; variants: Record<string, string> }[]>`
    SELECT id, variants FROM files WHERE owner_user_id = ANY(${userIds}::uuid[])`;

  await sql.begin(async (tx) => {
    await tx`DELETE FROM board_shares WHERE conversation_id IN
               (SELECT id FROM conversations WHERE professional_id = ANY(${proIds}::uuid[]))`;
    await tx`DELETE FROM messages WHERE conversation_id IN
               (SELECT id FROM conversations WHERE professional_id = ANY(${proIds}::uuid[]))`;
    await tx`DELETE FROM conversations WHERE professional_id = ANY(${proIds}::uuid[])`;
    await tx`DELETE FROM moderation_actions WHERE subject_user_id = ANY(${userIds}::uuid[])
                OR report_id IN (SELECT id FROM reports WHERE subject_user_id = ANY(${userIds}::uuid[]))`;
    await tx`DELETE FROM reports WHERE subject_user_id = ANY(${userIds}::uuid[])`;
    await tx`UPDATE professionals SET cover_file_id = NULL WHERE id = ANY(${proIds}::uuid[])`;
    await tx`DELETE FROM portfolio_projects WHERE professional_id = ANY(${proIds}::uuid[])`;
    await tx`DELETE FROM files WHERE owner_user_id = ANY(${userIds}::uuid[])`;
    await tx`DELETE FROM verification_events WHERE professional_id = ANY(${proIds}::uuid[])`;
    await tx`DELETE FROM verification_cases WHERE professional_id = ANY(${proIds}::uuid[])`;
    await tx`DELETE FROM professionals WHERE id = ANY(${proIds}::uuid[])`;
    await tx`DELETE FROM users WHERE id = ANY(${userIds}::uuid[]) AND phone ~ ${SAMPLE_PHONE_PATTERN}`;
  });

  let objects = 0;
  for (const f of files) {
    for (const key of Object.values(f.variants ?? {})) {
      await storage.remove(key).catch(() => undefined);
      objects += 1;
    }
  }
  return { professionals: pros.length, files: files.length, objects };
}
