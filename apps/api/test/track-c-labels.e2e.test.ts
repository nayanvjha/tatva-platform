import {
  CanvasFeedList,
  IdeaList,
  StudioDesignAttribution,
  StudioFeedList,
} from '@tatva/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { API, trackCKit, type LibraryMade } from './track-c-kit';

/**
 * The label suite at route level (Track C Part 14, TC14.6 item 2; D-TC-117). Tiles and the detail's
 * attribution carry "Sample", "Licensed", "Product photo", "Tatva editorial" and the "Concept" kind
 * from the facts (the seed flag, the sample professional, the source's channel, the asset's content
 * kind and the file's source), never from what a row says about itself: a stored label that lies is
 * ignored. `content-kind-labels.test.ts` covers the same rule at unit level; an AI concept stays a
 * unit case because the library refuses AI assets (D-TC-58).
 */

let h: Harness;
let kit: ReturnType<typeof trackCKit>;
const lib = {} as Record<
  'editorial' | 'creator' | 'product' | 'concept' | 'seed' | 'creatorLying',
  LibraryMade
>;
let ideaDesign: string;
let seedDesign: string;
let samplePhoto: string;
let sampleDesign: string;

const tileLabels = async () => {
  const page = StudioFeedList.parse(
    (await kit.get(`${API}/studio/feed?limit=50`).expect(200)).body,
  );
  return Object.fromEntries(
    page.data.map((i) => [
      i.design.id,
      i.kind === 'library_design'
        ? { kind: i.kind, label: i.design.label, seed: i.design.is_seed }
        : { kind: i.kind, seed: i.design.is_seed, sample: i.design.idea.is_sample },
    ]),
  );
};
const attribution = async (id: string) =>
  StudioDesignAttribution.parse(
    (await kit.get(`${API}/studio/designs/${id}/attribution`).expect(200)).body,
  );

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  kit = trackCKit(h, '9864');
  await kit.open();
  await kit.flag('features.licensed_content', true);
  const pro = await kit.verifiedPro('Label Pro');
  const project = await kit.kit.published(pro.token, 2, 'Courtyard home');
  ideaDesign = await kit.ideaDesign(project.images[0]!.id, 'A completed courtyard room');
  seedDesign = await kit.ideaDesign(
    project.images[1]!.id,
    'A seed courtyard room',
    'living-rooms',
    2,
    true,
  );
  const sample = await kit.verifiedPro('Sample Pro');
  await h.db.sql`UPDATE professionals SET is_sample = true WHERE id = ${sample.proId}`;
  const sampleProject = await kit.kit.published(sample.token, 1, 'Sample courtyard');
  samplePhoto = sampleProject.images[0]!.id;
  sampleDesign = await kit.ideaDesign(samplePhoto, 'A sample professional room', 'living-rooms', 3);
  lib.editorial = await kit.libraryDesign({
    title: 'Editorial room',
    category: 'living-rooms',
    ago: 4,
  });
  lib.creator = await kit.libraryDesign({
    title: 'Creator room',
    category: 'living-rooms',
    ago: 5,
    channel: 'creator_direct',
    sourceName: 'Creator Studio',
  });
  lib.product = await kit.libraryDesign({
    title: 'Maker kitchen',
    category: 'modular-kitchens',
    ago: 6,
    channel: 'manufacturer',
    sourceName: 'Kitchen Works',
    contentKind: 'product_photo',
    room: 'kitchen',
  });
  lib.concept = await kit.libraryDesign({
    title: 'Concept room',
    category: 'living-rooms',
    ago: 7,
    channel: 'creator_direct',
    sourceName: 'Studio Nila',
    contentKind: 'designer_concept',
  });
  lib.seed = await kit.libraryDesign({
    title: 'Seed library room',
    category: 'living-rooms',
    ago: 8,
    seed: true,
  });
  lib.creatorLying = await kit.libraryDesign({
    title: 'Creator room with a stored label that lies',
    category: 'living-rooms',
    ago: 9,
    channel: 'creator_direct',
    sourceName: 'Another Creator',
  });
  // The row claims Tatva editorial; the facts (a creator channel, a licensed file) say otherwise.
  await h.db.sql`UPDATE studio_designs
                    SET attribution = attribution || '{"label":"tatva_editorial"}'::jsonb
                  WHERE id = ${lib.creatorLying.design}`;
});

afterAll(async () => {
  await h?.close();
});

describe('labels from facts (D-TC-117)', () => {
  it('the Studio feed tiles carry each label from the facts', async () => {
    const tiles = await tileLabels();
    expect(tiles[ideaDesign]).toEqual({ kind: 'idea_design', seed: false, sample: false });
    expect(tiles[seedDesign]).toEqual({ kind: 'idea_design', seed: true, sample: false });
    expect(tiles[sampleDesign]).toEqual({ kind: 'idea_design', seed: false, sample: true });
    expect(tiles[lib.editorial.design!]).toEqual({
      kind: 'library_design',
      label: 'tatva_editorial',
      seed: false,
    });
    expect(tiles[lib.creator.design!]).toEqual({
      kind: 'library_design',
      label: 'licensed',
      seed: false,
    });
    expect(tiles[lib.product.design!]).toEqual({
      kind: 'library_design',
      label: 'product_photo',
      seed: false,
    });
    // The frozen tile has no "Concept" label: a designer concept tile reads "Licensed" (X-7).
    expect(tiles[lib.concept.design!]).toEqual({
      kind: 'library_design',
      label: 'licensed',
      seed: false,
    });
    expect(tiles[lib.seed.design!]).toEqual({
      kind: 'library_design',
      label: 'tatva_editorial',
      seed: true,
    });
    expect(tiles[lib.creatorLying.design!]).toEqual({
      kind: 'library_design',
      label: 'licensed',
      seed: false,
    });
  });

  it('the one feed and Ideas mark the sample professional and the seed design', async () => {
    const ideas = IdeaList.parse((await kit.get(`${API}/ideas?limit=50`).expect(200)).body);
    const sample = ideas.data.find((i) => i.id === samplePhoto);
    expect(sample?.is_sample).toBe(true);
    expect(ideas.data.filter((i) => i.id !== samplePhoto).every((i) => !i.is_sample)).toBe(true);
    const feed = CanvasFeedList.parse(
      (await kit.get(`${API}/canvas/feed?limit=50`).expect(200)).body,
    );
    const byId = Object.fromEntries(
      feed.data.map((t) => (t.kind === 'design' ? [t.design.id, t.design] : [t.idea.id, t.idea])),
    );
    expect((byId[seedDesign] as { is_seed: boolean }).is_seed).toBe(true);
    expect((byId[sampleDesign] as { idea: { is_sample: boolean } }).idea.is_sample).toBe(true);
    // Library designs never reach the frozen one feed.
    for (const l of Object.values(lib)) expect(byId[l.design!]).toBeUndefined();
  });

  it.each([
    ['a completed project', () => ideaDesign, 'completed_project', null],
    ['a seed design', () => seedDesign, 'completed_project', 'sample'],
    ['a sample professional', () => sampleDesign, 'completed_project', 'sample'],
    ['Tatva editorial', () => lib.editorial.design!, 'editorial', 'tatva_editorial'],
    ['a creator photo', () => lib.creator.design!, 'editorial', 'licensed'],
    ['a product photo', () => lib.product.design!, 'product_photo', 'product_photo'],
    ['a designer concept', () => lib.concept.design!, 'designer_concept', 'concept'],
    ['a seed library design', () => lib.seed.design!, 'editorial', 'sample'],
    ['a stored label that lies', () => lib.creatorLying.design!, 'editorial', 'licensed'],
  ] as const)('the detail attribution of %s', async (_name, id, kind, tag) => {
    const a = await attribution(id());
    expect({ kind: a.content_kind, tag: a.tag }).toEqual({ kind, tag });
  });

  it('a library design carries no maker credit; an idea design names its professional', async () => {
    expect((await attribution(lib.creator.design!)).credit).toMatchObject({
      kind: 'source',
      source_name: 'Creator Studio',
    });
    expect((await attribution(ideaDesign)).credit).toMatchObject({ kind: 'professional' });
  });

  it('"Real projects only" keeps exactly the completed projects by real professionals (TC-15)', async () => {
    const ids = async (path: string, token?: string) =>
      StudioFeedList.parse((await kit.get(path, token).expect(200)).body).data.map(
        (i) => i.design.id,
      );
    const real = await ids(`${API}/studio/feed?limit=50&real_projects_only=true`);
    expect(real).toEqual([ideaDesign]);
    // A stored label never decides it: a design row that claims to be a project is still judged by
    // its facts, and a professional marked as a sample leaves at once.
    await h.db.sql`UPDATE studio_designs SET attribution = '{"label":"completed_project"}'::jsonb
                    WHERE id = ${seedDesign}`;
    expect(await ids(`${API}/studio/feed?limit=50&real_projects_only=true`)).toEqual([ideaDesign]);
    const [p] = await h.db.sql<{ id: string }[]>`
      SELECT pp.professional_id AS id FROM studio_designs d
        JOIN portfolio_images pi ON pi.id = d.portfolio_image_id
        JOIN portfolio_projects pp ON pp.id = pi.project_id
       WHERE d.id = ${ideaDesign}`;
    await h.db.sql`UPDATE professionals SET is_sample = true WHERE id = ${p!.id}`;
    try {
      expect(await ids(`${API}/studio/feed?limit=50&real_projects_only=true`)).toEqual([]);
    } finally {
      await h.db.sql`UPDATE professionals SET is_sample = false WHERE id = ${p!.id}`;
    }
    // Off (the default, and false) is the whole feed.
    const all = await ids(`${API}/studio/feed?limit=50`);
    expect(await ids(`${API}/studio/feed?limit=50&real_projects_only=false`)).toEqual(all);
    expect(all.length).toBeGreaterThan(1);
  });
});
