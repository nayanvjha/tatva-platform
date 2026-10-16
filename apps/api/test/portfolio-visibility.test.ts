import {
  imagePublicSql,
  ownerPublicSql,
  professionalPublicSql,
  projectPublicSql,
  readyImageSql,
} from '@tatva/db';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type FileFacts,
  imagePublic,
  imageReady,
  ownerPublicReason,
  type ProfileFacts,
  professionalPublic,
  type ProjectFacts,
  projectPublic,
} from '../src/modules/portfolio/rules';

/**
 * Parity of the portfolio visibility rule (P6-PLAN T06, P6-N1): the TypeScript rules in
 * `rules.ts` and their SQL twin in `@tatva/db` `visibility.ts` give the same answer for every
 * owner, project and image fixture below. Fixtures cover every combination the database allows.
 * P7 (D-P7-18) extends it to every verification status and to the public profile rule
 * (`professionalPublic` and `professionalPublicSql`): only a verified owner is ever public.
 */

const NOW = '2026-10-16T08:00:00.000Z';

type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;

const USER_STATUSES = ['active', 'suspended', 'deletion_pending'] as const;
const VERIFICATION = [
  'verified',
  'pending',
  'needs_more',
  'rejected',
  'suspended',
  'not_started',
] as const;
/** primary active; primary inactive only; primary inactive with an active additional category. */
const CATEGORY_SHAPES = ['active', 'inactive', 'inactive_plus_active'] as const;
const PROJECT_STATUSES = ['draft', 'published', 'hidden', 'held_for_review'] as const;
const SCAN = ['pending', 'clean', 'blocked'] as const;
const MODERATION = ['pending', 'approved', 'flagged', 'removed'] as const;

interface Owner {
  proId: string;
  userId: string;
  userStatus: string;
  verificationStatus: string;
  hasActiveCategory: boolean;
}

const owners: Owner[] = [];
const projects: { id: string; owner: Owner; facts: ProjectFacts }[] = [];
const images: { id: string; projectId: string; hidden: boolean; file: FileFacts }[] = [];
/** Profile-only fixtures: every owner above (not deleted) plus erased and unconsented accounts. */
const profiles: { proId: string; facts: ProfileFacts }[] = [];

beforeAll(async () => {
  temp = await createTempDatabase({ seed: false });
  const sql = temp.sql;
  const [active] = await sql<{ id: string }[]>`
    INSERT INTO categories (slug, name, status, published_at)
    VALUES ('parity-active', 'Parity active', 'active', now()) RETURNING id`;
  const [inactive] = await sql<{ id: string }[]>`
    INSERT INTO categories (slug, name, status) VALUES ('parity-inactive', 'Parity inactive', 'inactive')
    RETURNING id`;

  let n = 0;
  for (const userStatus of USER_STATUSES) {
    for (const verificationStatus of VERIFICATION) {
      for (const shape of CATEGORY_SHAPES) {
        n += 1;
        const phone = `+9190000${String(n).padStart(5, '0')}`;
        const [u] = await sql<{ id: string }[]>`
          INSERT INTO users (phone, status, suspended_at, suspension_reason_code)
          VALUES (${phone}, ${userStatus},
                  ${userStatus === 'suspended' ? NOW : null}::timestamptz,
                  ${userStatus === 'suspended' ? 'other' : null})
          RETURNING id`;
        const primary = shape === 'active' ? active!.id : inactive!.id;
        const [p] = await sql<{ id: string }[]>`
          INSERT INTO professionals (user_id, slug, display_name, primary_category_id,
                                     verification_status, verified_at)
          VALUES (${u!.id}, ${`parity-${n}`}, 'Parity owner', ${primary}, ${verificationStatus},
                  ${verificationStatus === 'verified' ? NOW : null}::timestamptz)
          RETURNING id`;
        if (shape === 'inactive_plus_active') {
          await sql`INSERT INTO professional_categories (professional_id, category_id)
                    VALUES (${p!.id}, ${active!.id})`;
        }
        owners.push({
          proId: p!.id,
          userId: u!.id,
          userStatus,
          verificationStatus,
          hasActiveCategory: shape !== 'inactive',
        });
      }
    }
  }

  for (const o of owners) profiles.push({ proId: o.proId, facts: { ...o, deletedAt: null } });
  // A verified owner with an active category whose profile is tombstoned, whose account is erased,
  // or who has not consented yet: never public, whatever the verification status says.
  const extra = [
    { userStatus: 'active', deleted: true },
    { userStatus: 'deleted', deleted: true },
    { userStatus: 'deleted', deleted: false },
    { userStatus: 'pending_consent', deleted: false },
  ];
  for (const e of extra) {
    n += 1;
    const erased = e.userStatus === 'deleted';
    const [u] = await sql<{ id: string }[]>`
      INSERT INTO users (phone, status, deleted_at)
      VALUES (${erased ? null : `+9190000${String(n).padStart(5, '0')}`}, ${e.userStatus},
              ${erased ? NOW : null}::timestamptz)
      RETURNING id`;
    const [p] = await sql<{ id: string }[]>`
      INSERT INTO professionals (user_id, slug, display_name, primary_category_id,
                                 verification_status, verified_at, deleted_at)
      VALUES (${u!.id}, ${`parity-${n}`}, 'Parity owner', ${active!.id}, 'verified', ${NOW},
              ${e.deleted ? NOW : null}::timestamptz)
      RETURNING id`;
    profiles.push({
      proId: p!.id,
      facts: {
        userStatus: e.userStatus,
        verificationStatus: 'verified',
        hasActiveCategory: true,
        deletedAt: e.deleted ? new Date(NOW) : null,
      },
    });
  }

  for (const owner of owners) {
    for (const status of PROJECT_STATUSES) {
      for (const removed of [false, true]) {
        for (const deleted of [false, true]) {
          // The database refuses a published project that is removed or deleted.
          if (status === 'published' && (removed || deleted)) continue;
          const at = new Date(NOW);
          const [row] = await sql<{ id: string }[]>`
            INSERT INTO portfolio_projects (professional_id, title, category_id, status,
                                            rights_confirmed_at, published_at,
                                            moderation_hidden_at, deleted_at)
            VALUES (${owner.proId}, 'Parity project', ${active!.id}, ${status},
                    ${status === 'published' ? NOW : null}::timestamptz,
                    ${status === 'published' ? NOW : null}::timestamptz,
                    ${removed ? NOW : null}::timestamptz, ${deleted ? NOW : null}::timestamptz)
            RETURNING id`;
          projects.push({
            id: row!.id,
            owner,
            facts: {
              status,
              moderationHiddenAt: removed ? at : null,
              deletedAt: deleted ? at : null,
            },
          });
        }
      }
    }
  }

  // Every file state on one public project and one project whose owner is not public.
  const publicOwner = owners.find(
    (o) => o.userStatus === 'active' && o.verificationStatus === 'verified' && o.hasActiveCategory,
  )!;
  const hostProjects = [
    projects.find((p) => p.owner === publicOwner && p.facts.status === 'published')!,
    projects.find((p) => p.owner !== publicOwner && p.facts.status === 'published')!,
  ];
  let k = 0;
  for (const host of hostProjects) {
    for (const scanStatus of SCAN) {
      for (const moderationStatus of MODERATION) {
        for (const exifStripped of [false, true]) {
          for (const fileDeleted of [false, true]) {
            for (const hidden of [false, true]) {
              k += 1;
              const deletedAt = fileDeleted ? new Date(NOW) : null;
              const [f] = await sql<{ id: string }[]>`
                INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes,
                                   scan_status, moderation_status, exif_stripped, deleted_at)
                VALUES (${host.owner.userId}, 'portfolio', ${`incoming/parity-${k}`}, 'image/jpeg',
                        1000, ${scanStatus}, ${moderationStatus}, ${exifStripped},
                        ${fileDeleted ? NOW : null}::timestamptz)
                RETURNING id`;
              const [i] = await sql<{ id: string }[]>`
                INSERT INTO portfolio_images (project_id, file_id, sort_order, moderation_hidden_at)
                VALUES (${host.id}, ${f!.id}, ${k}, ${hidden ? NOW : null}::timestamptz)
                RETURNING id`;
              images.push({
                id: i!.id,
                projectId: host.id,
                hidden,
                file: { scanStatus, moderationStatus, exifStripped, deletedAt },
              });
            }
          }
        }
      }
    }
  }
});

afterAll(async () => {
  await temp?.drop();
});

describe('portfolio visibility: TypeScript and SQL agree', () => {
  it('on every owner', async () => {
    const rows = await temp.sql.unsafe<{ id: string; public: boolean }[]>(`
      SELECT pr.id, ${ownerPublicSql('pr', 'u')} AS public
      FROM professionals pr JOIN users u ON u.id = pr.user_id`);
    const sqlPublic = new Map(rows.map((r) => [r.id, r.public]));
    expect(owners).toHaveLength(54);
    let publicCount = 0;
    for (const o of owners) {
      const ts = ownerPublicReason(o) === null;
      if (ts) publicCount += 1;
      expect({ owner: o, public: sqlPublic.get(o.proId) }).toEqual({ owner: o, public: ts });
    }
    // Active and verified with an active category, held as primary or as an additional one.
    expect(publicCount).toBe(2);
  });

  it('on every public profile: only verified, active, not deleted (D-P7-18)', async () => {
    const rows = await temp.sql.unsafe<{ id: string; public: boolean }[]>(`
      SELECT pr.id, ${professionalPublicSql('pr', 'u')} AS public
      FROM professionals pr JOIN users u ON u.id = pr.user_id`);
    const sqlPublic = new Map(rows.map((r) => [r.id, r.public]));
    expect(profiles).toHaveLength(58);
    let publicCount = 0;
    for (const p of profiles) {
      const ts = professionalPublic(p.facts);
      if (ts) {
        publicCount += 1;
        expect(p.facts.verificationStatus).toBe('verified');
      }
      expect({ profile: p.facts, public: sqlPublic.get(p.proId) }).toEqual({
        profile: p.facts,
        public: ts,
      });
    }
    expect(publicCount).toBe(2);
  });

  it('on every project', async () => {
    const rows = await temp.sql.unsafe<{ id: string; public: boolean }[]>(`
      SELECT pp.id, ${projectPublicSql('pp', 'pr', 'u')} AS public
      FROM portfolio_projects pp
      JOIN professionals pr ON pr.id = pp.professional_id
      JOIN users u ON u.id = pr.user_id`);
    const sqlPublic = new Map(rows.map((r) => [r.id, r.public]));
    let publicCount = 0;
    for (const p of projects) {
      const ts = projectPublic(p.facts, ownerPublicReason(p.owner));
      if (ts) publicCount += 1;
      expect({ project: p.facts, owner: p.owner, public: sqlPublic.get(p.id) }).toEqual({
        project: p.facts,
        owner: p.owner,
        public: ts,
      });
    }
    expect(publicCount).toBe(2);
  });

  it('on every image, ready and public', async () => {
    const rows = await temp.sql.unsafe<{ id: string; ready: boolean; public: boolean }[]>(`
      SELECT pi.id, ${readyImageSql('pi', 'f')} AS ready,
             ${imagePublicSql('pi', 'f', 'pp', 'pr', 'u')} AS public
      FROM portfolio_images pi
      JOIN files f ON f.id = pi.file_id
      JOIN portfolio_projects pp ON pp.id = pi.project_id
      JOIN professionals pr ON pr.id = pp.professional_id
      JOIN users u ON u.id = pr.user_id`);
    const bySql = new Map(rows.map((r) => [r.id, r]));
    const projectById = new Map(projects.map((p) => [p.id, p]));
    let readyCount = 0;
    let publicCount = 0;
    for (const i of images) {
      const facts = { moderationHiddenAt: i.hidden ? new Date(NOW) : null, file: i.file };
      const project = projectById.get(i.projectId)!;
      const ready = imageReady(facts);
      const isPublic = imagePublic(facts, project.facts, ownerPublicReason(project.owner));
      if (ready) readyCount += 1;
      if (isPublic) publicCount += 1;
      const got = bySql.get(i.id)!;
      expect({ image: i, ready: got.ready, public: got.public }).toEqual({
        image: i,
        ready,
        public: isPublic,
      });
    }
    // Only clean, metadata-free, approved, live and visible: one combination per host project.
    expect(readyCount).toBe(2);
    expect(publicCount).toBe(1);
  });

  it('refuses an alias that is not a plain identifier', () => {
    expect(() => projectPublicSql('pp; DROP TABLE users')).toThrow(/bad SQL alias/);
  });
});
