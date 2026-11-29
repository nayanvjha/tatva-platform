import { describe, expect, it } from 'vitest';
import { CollectionItemsQuery, CollectionListQuery, TaxonomyNodeTree } from './collections';
import { ERROR_STATUS } from './errors';
import { FEATURE_FLAGS } from './feature-flags';

describe('G-05 collections contracts', () => {
  it('design_collections is its own flag; collections still means Boards', () => {
    expect(FEATURE_FLAGS.find((f) => f.id === 'design_collections')?.backing).toEqual([
      { key: 'features.design_collections', field: 'enabled' },
    ]);
    expect(FEATURE_FLAGS.find((f) => f.id === 'collections')?.title).toBe('Boards');
  });

  it('has the new error codes with fixed statuses', () => {
    expect(ERROR_STATUS.FEATURE_OFF).toBe(404);
    expect(ERROR_STATUS.COLLECTION_NOT_FOUND).toBe(404);
    expect(ERROR_STATUS.LICENCE_NOT_DISPLAYABLE).toBe(422);
    expect(ERROR_STATUS.TAXONOMY_IN_USE).toBe(409);
  });

  it('item filters take one or many node slugs and refuse anything else, including a price', () => {
    const q = CollectionItemsQuery.parse({
      style: 'japandi',
      colour: ['greens', 'blues'],
      hide_ai: 'true',
    });
    expect(q).toEqual({ style: ['japandi'], colour: ['greens', 'blues'], hide_ai: true });
    expect(() => CollectionItemsQuery.parse({ style: 'Japandi; drop' })).toThrow();
    expect(() => CollectionItemsQuery.parse({ max_price: '5000' })).toThrow();
    expect(() => CollectionItemsQuery.parse({ sort: 'price' })).toThrow();
    expect(CollectionListQuery.parse({ node: 'rooms/kitchen/l-shaped' }).node).toBe(
      'rooms/kitchen/l-shaped',
    );
    expect(() => CollectionListQuery.parse({ node: '../etc' })).toThrow();
  });

  it('the node tree nests children', () => {
    const tree = TaxonomyNodeTree.parse({
      data: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          kind: 'rooms',
          slug: 'kitchen',
          path: 'rooms/kitchen',
          title: 'Kitchen',
          description: null,
          position: 0,
          children: [
            {
              id: '00000000-0000-4000-8000-000000000002',
              kind: 'rooms',
              slug: 'l-shaped',
              path: 'rooms/kitchen/l-shaped',
              title: 'L-shaped',
              description: null,
              position: 0,
            },
          ],
        },
      ],
      retired: [{ path: 'rooms/old', replacement_path: 'rooms/kitchen' }],
    });
    expect(tree.data[0]!.children[0]!.path).toBe('rooms/kitchen/l-shaped');
  });
});
