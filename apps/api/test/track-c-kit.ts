import { randomUUID } from 'node:crypto';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import { keys } from '@tatva/storage';
import request from 'supertest';
import { conversationKit } from './conversations';
import type { Harness } from './harness';
import { bearer } from './member';
import { JPEG, uploads } from './uploads';

/**
 * Shared set-up for the Track C hardening suites (TC14.4 and TC14.6): switches, lifted buckets,
 * idea designs over real published photos and library designs as the TC3.2 publish leaves them
 * (the same rows `studio-library.e2e.test.ts` writes, kept here so the sweeps share one shape).
 */

export const API = '/api/v1';
export const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);

/** Every per-minute bucket a sweep can exhaust, lifted so a long walk never meets a 429. */
export const LIFTED_BUCKETS = {
  studio_guest_per_ip_min: 100_000,
  studio_member_per_min: 100_000,
  studio_detail_per_min: 100_000,
  studio_suggest_member_per_min: 100_000,
  studio_suggest_guest_per_ip_min: 100_000,
  studio_hide_per_min: 100_000,
  ideas_member_per_min: 100_000,
  ideas_guest_per_ip_min: 100_000,
  ideas_detail_per_min: 100_000,
  ideas_related_per_min: 100_000,
  ideas_search_member_per_min: 100_000,
  ideas_search_guest_per_min: 100_000,
  boards_write_per_min: 100_000,
  public_images_per_ip_min: 100_000,
  public_default_per_ip_min: 100_000,
  authenticated_default_per_min: 100_000,
};

export function trackCKit(h: Harness, prefix: string) {
  const k = conversationKit(h, prefix);
  const server = () => h.app.getHttpServer();
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

  const flag = (key: string, enabled: boolean) =>
    h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
  const rate = (values: Record<string, number>) =>
    h.db.sql`UPDATE settings SET value = value || ${JSON.stringify(values)}::jsonb
              WHERE key = 'limits.rate'`;

  /** The Track C switches on, the buckets lifted and thin supply off (so short feeds stay plain). */
  async function open(): Promise<void> {
    for (const key of [
      'features.canvas',
      'features.studio',
      'features.boards',
      'features.community',
    ]) {
      await flag(key, true);
    }
    await rate(LIFTED_BUCKETS);
    await h.db.sql`UPDATE settings SET value = value || '{"thin_supply_min_per_room":0}'::jsonb
                    WHERE key = 'ideas.feed'`;
  }

  const get = (path: string, token?: string) =>
    token ? request(server()).get(path).set(bearer(token)) : request(server()).get(path);
  const post = (path: string, token?: string) =>
    token ? request(server()).post(path).set(bearer(token)) : request(server()).post(path);

  async function categoryId(slug: string): Promise<string> {
    const [c] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM studio_categories WHERE slug = ${slug}`;
    return c!.id;
  }

  /** A published idea design over a portfolio photo, with its search text. */
  async function ideaDesign(
    imageId: string,
    title: string,
    category = 'living-rooms',
    ago = 1,
    seed = false,
  ): Promise<string> {
    const [d] = await h.db.sql<{ id: string }[]>`
      INSERT INTO studio_designs (source_kind, portfolio_image_id, category_id, title, summary,
                                  is_seed, status, published_at)
      VALUES ('idea', ${imageId}, ${await categoryId(category)}, ${title}, 'Lime plaster and teak.',
              ${seed}, 'published', ${minutesAgo(ago)})
      RETURNING id`;
    await h.db
      .sql`UPDATE studio_designs SET search_text = studio_search_text(id) WHERE id = ${d!.id}`;
    return d!.id;
  }

  return {
    ...k,
    server,
    flag,
    rate,
    open,
    get,
    post,
    categoryId,
    ideaDesign,
    minutesAgo,
    libraryDesign: (o: LibraryOpts) => libraryDesign(h, categoryId, minutesAgo, o),
  };
}

export interface LibraryOpts {
  title: string;
  category: string;
  ago: number;
  channel?:
    'tatva_editorial' | 'creator_direct' | 'manufacturer' | 'licensed_provider' | 'professional';
  sourceName?: string;
  contentKind?: 'editorial' | 'product_photo' | 'designer_concept';
  room?: string | null;
  seed?: boolean;
  /** Leaves the design unpublished and the asset at this status (no published row). */
  assetStatus?: 'published' | 'approved';
  allowedCommercial?: boolean;
  allowedDisplay?: boolean;
}

export interface LibraryMade {
  design: string | null;
  asset: string;
  licence: string;
  file: string;
  source: string;
}

/**
 * A library design as the TC3.2 publish leaves it: a source, a licence, a holder-owned
 * `library_asset` file (clean, approved, with its derivatives in storage), the `licensed` Studio
 * design and the published asset. With `assetStatus: 'approved'` only the asset is written, waiting
 * for a staff publish.
 */
async function libraryDesign(
  h: Harness,
  categoryId: (slug: string) => Promise<string>,
  minutesAgo: (m: number) => string,
  o: LibraryOpts,
): Promise<LibraryMade> {
  const channel = o.channel ?? 'tatva_editorial';
  const tatva = channel === 'tatva_editorial';
  const [source] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name)
    VALUES (${channel}::content_channel, ${o.sourceName ?? 'Tatva editorial'}) RETURNING id`;
  const [licence] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display,
                                  allowed_commercial,
                                  allowed_edit, attribution_required, attribution_text,
                                  starts_at, review_due_at)
    VALUES (${source!.id},
            ${tatva ? 'tatva-assignment' : channel === 'manufacturer' ? 'manufacturer-agreement' : 'creator-agreement'},
            ${o.sourceName ?? 'Tatva Environment'}, ${o.allowedDisplay ?? true},
            ${o.allowedCommercial ?? true}, true, true,
            'Photo for Tatva (test image)', now() - interval '30 days', now() + interval '180 days')
    RETURNING id`;
  const fileId = randomUUID();
  const variants = {
    original: keys.variant(fileId, 'original'),
    display: keys.variant(fileId, 'display'),
    thumb: keys.variant(fileId, 'thumb'),
    w400: `files/${fileId}/w400.webp`,
    w800: `files/${fileId}/w800.webp`,
  };
  const storage = uploads(h).storage;
  for (const [name, key] of Object.entries(variants)) {
    if (name.startsWith('w')) await storage.write(key, WEBP, 'image/webp');
    else await storage.write(key, JPEG, 'image/jpeg');
  }
  const meta = {
    display: { w: 2048, h: 1365, bytes: JPEG.length },
    thumb: { w: 480, h: 320, bytes: JPEG.length },
    w400: { w: 400, h: 267, bytes: WEBP.length },
    w800: { w: 800, h: 533, bytes: WEBP.length },
  };
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, width, height,
                       scan_status, moderation_status, exif_stripped, upload_completed_at,
                       source_kind, rights, variants, variants_meta)
    VALUES (${fileId}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${variants.original}, 'image/jpeg',
            ${JPEG.length}, 2400, 1600, 'clean', 'approved', true, now(),
            ${tatva ? 'tatva_owned' : 'licensed'},
            ${JSON.stringify({ licence_id: tatva ? 'tatva-assignment' : 'creator-agreement', licence_record_id: licence!.id, author: o.sourceName ?? 'Tatva Environment', model_release: { present: false } })}::jsonb,
            ${JSON.stringify(variants)}::jsonb, ${JSON.stringify(meta)}::jsonb)`;
  const category = await categoryId(o.category);
  const room = o.room === undefined ? 'living' : o.room;
  if (o.assetStatus === 'approved') {
    const [asset] = await h.db.sql<{ id: string }[]>`
      INSERT INTO library_assets (status, source_id, licence_id, file_id, title, room_type,
                                  category_id, content_kind, checklist)
      VALUES ('approved', ${source!.id}, ${licence!.id}, ${fileId}, ${o.title},
              ${room}::room_type, ${category}, ${o.contentKind ?? 'editorial'},
              ${JSON.stringify({ people_shown: false, model_release: false, no_watermark: true, interior: true, not_ai_stock: true })}::jsonb)
      RETURNING id`;
    return {
      design: null,
      asset: asset!.id,
      licence: licence!.id,
      file: fileId,
      source: source!.id,
    };
  }
  const label =
    o.contentKind === 'product_photo' ? 'product_photo' : tatva ? 'tatva_editorial' : 'licensed';
  const [design] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, file_id, category_id, title, summary, attribution,
                                is_seed, status, published_at)
    VALUES ('licensed', ${fileId}, ${category}, ${o.title}, 'A calm corner in lime plaster.',
            ${JSON.stringify({ creator: o.sourceName ?? 'Tatva Environment', licence_id: licence!.id, source_ref: null, consent_ref: null, label })}::jsonb,
            ${o.seed ?? false}, 'published', ${minutesAgo(o.ago)})
    RETURNING id`;
  await h.db
    .sql`UPDATE studio_designs SET search_text = studio_search_text(id) WHERE id = ${design!.id}`;
  const [asset] = await h.db.sql<{ id: string }[]>`
    INSERT INTO library_assets (status, source_id, licence_id, file_id, title, room_type, category_id,
                                content_kind, checklist, studio_design_id, published_at)
    VALUES ('published', ${source!.id}, ${licence!.id}, ${fileId}, ${o.title},
            ${room}::room_type, ${category}, ${o.contentKind ?? 'editorial'}, '{}'::jsonb,
            ${design!.id}, now())
    RETURNING id`;
  return {
    design: design!.id,
    asset: asset!.id,
    licence: licence!.id,
    file: fileId,
    source: source!.id,
  };
}
