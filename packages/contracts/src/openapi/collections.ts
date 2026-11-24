import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  CollectionDetailResponse,
  CollectionItemDetail,
  CollectionItemsQuery,
  CollectionItemsResponse,
  CollectionListQuery,
  CollectionListResponse,
  TaxonomyNodesQuery,
  TaxonomyNodeTree,
} from '../collections';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * G-05 collections (07_COLLECTIONS.md, API_PLAN section 2): public reads. Everything answers
 * 404 FEATURE_OFF while `features.design_collections` is off. Staff writes are G-06.
 */
export function registerCollections(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const tags = ['Collections'];
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    content: { 'application/json': { schema } },
  });
  const tree = registry.register('TaxonomyNodeTree', TaxonomyNodeTree);
  const list = registry.register('CollectionListResponse', CollectionListResponse);
  const detail = registry.register('CollectionDetailResponse', CollectionDetailResponse);
  const items = registry.register('CollectionItemsResponse', CollectionItemsResponse);
  const item = registry.register('CollectionItemDetail', CollectionItemDetail);
  const off = error('FEATURE_OFF (the switch is off)');
  const limited = error('RATE_LIMITED');
  const slugParam = z.object({ slug: z.string() });

  registry.registerPath({
    method: 'get',
    path: '/taxonomy/nodes',
    operationId: 'getTaxonomyNodes',
    summary: 'The live browse tree, and retired paths with their replacement (G-05)',
    tags,
    security: [],
    request: { query: TaxonomyNodesQuery },
    responses: { 200: ok('Tree', tree), 404: off, 429: limited },
  });
  registry.registerPath({
    method: 'get',
    path: '/collections',
    operationId: 'listCollections',
    summary: 'Live collections, newest first, optionally under one node (G-05)',
    tags,
    request: { query: CollectionListQuery },
    responses: {
      200: ok('Collections', list),
      400: error('VALIDATION_FAILED, INVALID_CURSOR'),
      404: error('FEATURE_OFF, TAXONOMY_NODE_NOT_FOUND'),
      429: limited,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/collections/{slug}',
    operationId: 'getCollection',
    summary: 'A live collection with its first page of items and facet counts (G-05)',
    tags,
    request: { params: slugParam, query: CollectionItemsQuery },
    responses: { 200: ok('Collection', detail), 404: error('FEATURE_OFF, COLLECTION_NOT_FOUND'), 429: limited },
  });
  registry.registerPath({
    method: 'get',
    path: '/collections/{slug}/items',
    operationId: 'listCollectionItems',
    summary: 'Items of a collection with filters, sort and a signed cursor (07 section 6)',
    tags,
    request: { params: slugParam, query: CollectionItemsQuery },
    responses: {
      200: ok('Items', items),
      400: error('VALIDATION_FAILED, INVALID_CURSOR'),
      404: error('FEATURE_OFF, COLLECTION_NOT_FOUND'),
      429: limited,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/collections/items/{id}',
    operationId: 'getCollectionItem',
    summary: 'One item: spec block with states, credit or "Made with AI", similar by facets (07 section 8)',
    tags,
    request: { params: z.object({ id: z.uuid() }) },
    responses: { 200: ok('Item', item), 404: error('FEATURE_OFF, COLLECTION_ITEM_NOT_FOUND'), 429: limited },
  });
}
