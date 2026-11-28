import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  LibraryDesignDetail,
  StudioCategoryList,
  StudioDesignAttribution,
  StudioDesignCommunity,
  StudioDesignDetail,
  StudioDesignList,
  StudioSameMakerList,
  StudioDesignsQuery,
  StudioCategoryPage,
  StudioFacets,
  StudioFacetsQuery,
  StudioFeedList,
  StudioFindBody,
  StudioFindResult,
  StudioChipList,
  StudioRelatedQuery,
  StudioSearchBody,
  StudioSuggestList,
  StudioSuggestQuery,
  StudioSearchResult,
  StudioStatus,
  StudioPreferences,
} from '../studio';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * Design Studio Phase 1 Discovery (28-DESIGN-STUDIO doc 09). Guests and members read; every route
 * but `/studio/status` answers 404 while `features.studio` is off. An unknown, unpublished,
 * ineligible or blocked design is the same 404.
 */
export function registerStudio(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const status = registry.register('StudioStatus', StudioStatus);
  const categories = registry.register('StudioCategoryList', StudioCategoryList);
  const list = registry.register('StudioDesignList', StudioDesignList);
  const detail = registry.register('StudioDesignDetail', StudioDesignDetail);
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    content: { 'application/json': { schema } },
  });
  const optional: Record<string, string[]>[] = [{}, { session: [] }];

  registry.registerPath({
    method: 'get',
    path: '/studio/status',
    operationId: 'getStudioStatus',
    summary: 'Whether the Design Studio is on (kept apart from AppFlags, DS-05)',
    tags: ['Studio'],
    security: optional,
    responses: { 200: ok('The switch', status) },
  });

  registry.registerPath({
    method: 'get',
    path: '/studio/categories',
    operationId: 'listStudioCategories',
    summary: 'Active Studio categories in their order (ST-01 chips)',
    tags: ['Studio'],
    security: optional,
    responses: {
      200: ok('The categories', categories),
      404: error('Studio off'),
      429: error('RATE_LIMITED'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/studio/designs',
    operationId: 'listStudioDesigns',
    summary: 'Published Studio designs, newest first (ST-01), filtered by category, room and style',
    tags: ['Studio'],
    security: optional,
    request: { query: StudioDesignsQuery },
    responses: {
      200: ok('A page of designs', list),
      400: error('INVALID_CURSOR, VALIDATION_FAILED'),
      404: error('Studio off'),
      429: error('RATE_LIMITED (guest 60 per minute per IP, member 300)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/studio/designs/{id}',
    operationId: 'getStudioDesign',
    summary: 'One design with its colours and more in its category (ST-02)',
    tags: ['Studio'],
    security: optional,
    request: { params: z.object({ id: z.uuid() }) },
    responses: {
      200: ok('The design', detail),
      404: error(
        'STUDIO_DESIGN_NOT_FOUND (unknown, unpublished, ineligible or blocked), or Studio off',
      ),
      429: error('RATE_LIMITED'),
    },
  });

  const searchResult = registry.register('StudioSearchResult', StudioSearchResult);
  registry.registerPath({
    method: 'post',
    path: '/studio/search',
    operationId: 'searchStudioDesigns',
    summary: 'Search published Studio designs (ST-03); the text only in the body (MVP-D-077)',
    tags: ['Studio'],
    security: optional,
    request: { body: { content: { 'application/json': { schema: StudioSearchBody } } } },
    responses: {
      200: ok('Matching designs', searchResult),
      400: error(
        'VALIDATION_FAILED (length, six or more digits, unknown category), INVALID_CURSOR',
      ),
      404: error('Studio off'),
      429: error('RATE_LIMITED (guest per IP, member per minute, as Ideas search)'),
      503: error('SERVICE_UNAVAILABLE (the search took too long; Retry-After)'),
    },
  });

  // TC3.3 (D-TC-46, D-TC-47): the rights-first reader, on new routes only.
  const feed = registry.register('StudioFeedList', StudioFeedList);
  registry.registerPath({
    method: 'get',
    path: '/studio/feed',
    operationId: 'listStudioFeed',
    summary:
      'Idea designs and library designs together, newest first (ST-01); a style filter leaves library designs out',
    tags: ['Studio'],
    security: optional,
    request: { query: StudioDesignsQuery },
    responses: {
      200: ok('A page of feed items', feed),
      400: error('INVALID_CURSOR (including a cursor from another route), VALIDATION_FAILED'),
      404: error('Studio off'),
      429: error('RATE_LIMITED (guest 60 per minute per IP, member 300)'),
    },
  });

  const libraryDetail = registry.register('LibraryDesignDetail', LibraryDesignDetail);
  registry.registerPath({
    method: 'get',
    path: '/studio/library-designs/{id}',
    operationId: 'getStudioLibraryDesign',
    summary:
      'One library design with its source, attribution, colours and more in its category (ST-02)',
    tags: ['Studio'],
    security: optional,
    request: { params: z.object({ id: z.uuid() }) },
    responses: {
      200: ok('The library design', libraryDetail),
      404: error(
        'STUDIO_DESIGN_NOT_FOUND (unknown, unpublished, expired, unlicensed or switched off), or Studio off',
      ),
      429: error('RATE_LIMITED'),
    },
  });

  // TC-4b (D-TC-60, D-TC-68): one search over both design kinds and people; the category page.
  const findResult = registry.register('StudioFindResult', StudioFindResult);
  registry.registerPath({
    method: 'post',
    path: '/studio/find',
    operationId: 'findStudio',
    summary:
      'Search idea and library designs with chips, or verified professionals by business name (ST-03); the text only in the body',
    tags: ['Studio'],
    security: optional,
    request: { body: { content: { 'application/json': { schema: StudioFindBody } } } },
    responses: {
      200: ok('Designs or people, by scope', findResult),
      400: error(
        'VALIDATION_FAILED (empty, length, six or more digits, unknown category), INVALID_CURSOR (including a cursor from another route or scope)',
      ),
      404: error('Studio off'),
      429: error('RATE_LIMITED (guest per IP, member per minute, as Ideas search)'),
      503: error('SERVICE_UNAVAILABLE (the search took too long; Retry-After)'),
    },
  });

  const categoryPage = registry.register('StudioCategoryPage', StudioCategoryPage);
  registry.registerPath({
    method: 'get',
    path: '/studio/categories/{slug}',
    operationId: 'getStudioCategory',
    summary:
      'One active Studio category with its rooms (ST-04); its designs come from /studio/feed',
    tags: ['Studio'],
    security: optional,
    request: { params: z.object({ slug: z.string() }) },
    responses: {
      200: ok('The category', categoryPage),
      404: error('NOT_FOUND (unknown, draft or inactive category), or Studio off'),
      429: error('RATE_LIMITED'),
    },
  });

  // TC4.3 (D-TC-65 to D-TC-67): suggestions from Tatva's word lists; popular and related as chips.
  const suggestList = registry.register('StudioSuggestList', StudioSuggestList);
  const chipList = registry.register('StudioChipList', StudioChipList);
  registry.registerPath({
    method: 'get',
    path: '/studio/search/suggest',
    operationId: 'suggestStudioSearch',
    summary:
      'Up to 8 suggestions from the search dictionary, room names and Studio categories (ST-03); letters, spaces and hyphens only',
    tags: ['Studio'],
    security: optional,
    request: { query: StudioSuggestQuery },
    responses: {
      200: ok('Suggestions', suggestList),
      400: error('VALIDATION_FAILED (empty, over 40 characters, a digit or a symbol)'),
      404: error('Studio off'),
      429: error('RATE_LIMITED (guest 120 per minute per IP, member 240; PROPOSED)'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/studio/search/popular',
    operationId: 'listStudioPopularSearches',
    summary: 'Popular Studio searches as chips, precomputed nightly; never counts, never text',
    tags: ['Studio'],
    security: optional,
    responses: {
      200: ok('Chips (empty hides the row)', chipList),
      404: error('Studio off'),
      429: error('RATE_LIMITED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/studio/search/related',
    operationId: 'listStudioRelatedSearches',
    summary: 'Chips searched together with the given chips (1 to 12 keys); empty hides the row',
    tags: ['Studio'],
    security: optional,
    request: { query: StudioRelatedQuery },
    responses: {
      200: ok('Chips', chipList),
      400: error(
        'VALIDATION_FAILED (no key, a malformed key or a key the dictionary does not know)',
      ),
      404: error('Studio off'),
      429: error('RATE_LIMITED'),
    },
  });

  // TC4.4 (D-TC-69): material and colour facets behind features.studio_facets.
  const facets = registry.register('StudioFacets', StudioFacets);
  registry.registerPath({
    method: 'get',
    path: '/studio/facets',
    operationId: 'listStudioFacets',
    summary:
      'Material and colour options among eligible designs, each with its basis (tagged, mentioned or measured); never from a model guess',
    tags: ['Studio'],
    security: optional,
    request: { query: StudioFacetsQuery },
    responses: {
      200: ok('Facet groups (an empty group is omitted)', facets),
      400: error('VALIDATION_FAILED (unknown category)'),
      404: error('Studio off, or features.studio_facets off'),
      429: error('RATE_LIMITED'),
    },
  });

  // TC-5b (D-TC-78, D-TC-82, D-TC-86): the detail page's three reads, for both design kinds.
  const designParams = { params: z.object({ id: z.uuid() }) };
  const notFound = error(
    'STUDIO_DESIGN_NOT_FOUND (unknown, unpublished, ineligible, blocked, expired or a Tatva AI or member kind), or Studio off',
  );
  const attribution = registry.register('StudioDesignAttribution', StudioDesignAttribution);
  registry.registerPath({
    method: 'get',
    path: '/studio/designs/{id}/attribution',
    operationId: 'getStudioDesignAttribution',
    summary:
      'What a design is, its tag, who made it, the rights line (null while off) and its fact badges (ST-02)',
    tags: ['Studio'],
    security: optional,
    request: designParams,
    responses: {
      200: ok('The attribution', attribution),
      404: notFound,
      429: error('RATE_LIMITED'),
    },
  });
  const community = registry.register('StudioDesignCommunity', StudioDesignCommunity);
  registry.registerPath({
    method: 'get',
    path: '/studio/designs/{id}/community',
    operationId: 'getStudioDesignCommunity',
    summary:
      'Whether the viewer saved the design to one of their boards; likes and comments are constants until they exist (ST-02)',
    tags: ['Studio'],
    security: optional,
    request: designParams,
    responses: {
      200: ok('The community state', community),
      404: notFound,
      429: error('RATE_LIMITED'),
    },
  });
  const sameMaker = registry.register('StudioSameMakerList', StudioSameMakerList);
  registry.registerPath({
    method: 'get',
    path: '/studio/designs/{id}/same-maker',
    operationId: 'listStudioSameMaker',
    summary:
      'Other idea designs by the same professional, one per project, up to the setting (ST-02); empty for a library design',
    tags: ['Studio'],
    security: optional,
    request: designParams,
    responses: { 200: ok('The designs', sameMaker), 404: notFound, 429: error('RATE_LIMITED') },
  });

  // TC-15 (D-EV-03): the member's "Real projects only" choice.
  const prefs = registry.register('StudioPreferences', StudioPreferences);
  const session = [{ session: [] }];
  registry.registerPath({
    method: 'get',
    path: '/studio/preferences',
    operationId: 'getStudioPreferences',
    summary:
      'The member\'s Studio choices ("Real projects only"); off when never set (ST-01, ST-03)',
    tags: ['Studio'],
    security: session,
    responses: { 200: ok('The choices', prefs), 401: error('Signed out'), 404: error('NOT_FOUND') },
  });
  registry.registerPath({
    method: 'put',
    path: '/studio/preferences',
    operationId: 'putStudioPreferences',
    summary:
      "Remember the member's Studio choices; feeds and searches use them when a request does not say",
    tags: ['Studio'],
    security: session,
    request: { body: { content: { 'application/json': { schema: StudioPreferences } } } },
    responses: {
      200: ok('The choices', prefs),
      400: error('VALIDATION_FAILED'),
      401: error('Signed out'),
      404: error('NOT_FOUND'),
    },
  });
}
