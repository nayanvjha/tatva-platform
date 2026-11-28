import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  CanonicalSlug,
  CreateLead,
  HomeFeed,
  LeadCreated,
  ListProfessionalsQuery,
  PortfolioProjectPublic,
  ProfessionalCount,
  ProfessionalList,
  ProfessionalProfile,
  SearchProfessionalsBody,
  SitemapEntries,
  SitemapKind,
} from '../discovery';
import { HomeContinue } from '../home';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * P8 discovery and public web (08 §2.5 and §2.16; P8-PLAN §5). Public reads are open to guests;
 * a session, when present, adds `viewer` on the profile. The routes are built in phases 3.2 to
 * 3.4 of PART-3; until then they answer 404.
 */
export function registerDiscovery(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const list = registry.register('ProfessionalList', ProfessionalList);
  const count = registry.register('ProfessionalCount', ProfessionalCount);
  const profile = registry.register('ProfessionalProfile', ProfessionalProfile);
  const project = registry.register('PortfolioProjectPublic', PortfolioProjectPublic);
  const home = registry.register('HomeFeed', HomeFeed);
  const homeContinue = registry.register('HomeContinue', HomeContinue);
  const sitemap = registry.register('SitemapEntries', SitemapEntries);
  const leadCreated = registry.register('LeadCreated', LeadCreated);

  const tags = ['Discovery'];
  const optional: Record<string, string[]>[] = [{}, { session: [] }];
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const listOrCount = {
    description: 'One page in the published order, or the count when count_only is true',
    headers: requestIdHeader,
    ...json(z.union([list, count])),
  };

  registry.registerPath({
    method: 'get',
    path: '/professionals',
    operationId: 'listProfessionals',
    summary: 'Verified professionals by structured filters only (H-30, MVP-D-077)',
    tags,
    security: optional,
    request: { query: ListProfessionalsQuery },
    responses: {
      200: listOrCount,
      400: error(
        'VALIDATION_FAILED (a q or availability parameter, a bad filter) or INVALID_CURSOR',
      ),
      429: error('Rate limited (L-13)'),
      503: error('SERVICE_UNAVAILABLE (statement timeout)'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/professionals/search',
    operationId: 'searchProfessionals',
    summary: 'Text search; the text travels only in this body (H-31, DISCOVERY-002)',
    tags,
    security: optional,
    request: { body: json(SearchProfessionalsBody) },
    responses: {
      200: listOrCount,
      400: error(
        'VALIDATION_FAILED (text length, digits_not_allowed, a bad filter) or INVALID_CURSOR',
      ),
      403: error('CSRF_REJECTED'),
      429: error('Rate limited (L-13, shared with GET /professionals)'),
      503: error('SERVICE_UNAVAILABLE (statement timeout)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/professionals/{slug}',
    operationId: 'getPublicProfessional',
    summary:
      'A verified professional (H-32, WEB-PROFILE); the same 404 for every unavailable cause',
    tags,
    security: optional,
    request: { params: z.object({ slug: z.string() }) },
    responses: {
      200: ok('The public profile', profile),
      301: {
        description: 'A previous slug: Location is the current one (SEO-001)',
        headers: {
          ...requestIdHeader,
          Location: { schema: { type: 'string' }, description: 'Current path' },
        },
        ...json(CanonicalSlug),
      },
      404: error('Not available'),
      429: error('Rate limited (L-14)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/portfolio-projects/{id}',
    operationId: 'getPublicProject',
    summary: 'A published project of a verified professional (H-34)',
    tags,
    security: optional,
    request: { params: z.object({ id: z.uuid() }) },
    responses: {
      200: ok('The public project', project),
      404: error('Not available'),
      429: error('Rate limited (L-14)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/home',
    operationId: 'getHome',
    summary: 'The homeowner home (H-10)',
    tags,
    security: [{ session: [] }],
    responses: {
      200: ok('Home content', home),
      401: error('Signed out'),
      403: error('ROLE_REQUIRED or CONSENT_REQUIRED'),
      429: error('Rate limited (L-29)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/home/continue',
    operationId: 'getHomeContinue',
    summary:
      'What the homeowner can pick up (H-11, A1): conversations, boards and Tatva AI designs, each answering on its own',
    tags,
    security: [{ session: [] }],
    responses: {
      200: ok('Each source ok, failed or off, and whether H-11 shows', homeContinue),
      401: error('Signed out'),
      403: error('ROLE_REQUIRED or CONSENT_REQUIRED'),
      429: error('Rate limited (L-29)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/seo/sitemap/{kind}',
    operationId: 'getSitemapEntries',
    summary: 'Public paths for the web sitemap (SEO-007); never XML',
    tags,
    security: [],
    request: { params: z.object({ kind: SitemapKind }) },
    responses: {
      200: ok('Entries', sitemap),
      429: error('Rate limited (L-30)'),
      503: error('SERVICE_UNAVAILABLE, with Retry-After (never an empty list)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/public/images/{fileId}/{variant}',
    operationId: 'getPublicImage',
    summary: "The web's stable image URL: checks visibility, then 302 to a 5-minute link (D-P8-21)",
    tags,
    security: [],
    request: {
      params: z.object({
        fileId: z.uuid(),
        variant: z.enum(['display', 'thumb', 'w400', 'w800']),
      }),
    },
    responses: {
      302: {
        description:
          'display and thumb in redirect mode: signed link to the derivative; otherwise the versioned address (MB-2)',
        headers: {
          ...requestIdHeader,
          Location: { schema: { type: 'string' }, description: 'Signed URL or versioned path' },
        },
      },
      404: error('Not a public image'),
      429: error('Rate limited (L-30)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/public/images/{fileId}/{variant}/{v}',
    operationId: 'getPublicImageVersioned',
    summary:
      'Approved public derivative as bytes with long immutable caching (MB-2, OD-04 option A, D-MB2-08)',
    tags,
    security: [],
    request: {
      params: z.object({
        fileId: z.uuid(),
        variant: z.enum(['display', 'thumb', 'w400', 'w800']),
        v: z.string().regex(/^[0-9a-f]{8}$/),
      }),
    },
    responses: {
      200: {
        description: 'Image bytes; Cache-Control public, max-age=31536000, immutable; ETag',
        content: { 'image/webp': { schema: { type: 'string', format: 'binary' } } },
      },
      304: { description: 'Not modified (If-None-Match matched the ETag)' },
      404: error('Not a public image, or a stale version'),
      429: error('Rate limited (L-30)'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/leads',
    operationId: 'createLead',
    summary: 'A marketing website form submission, stored only (08 §2.16, MVP-D-037)',
    tags: ['Website'],
    security: [],
    request: { body: json(CreateLead) },
    responses: {
      201: ok('Stored', leadCreated),
      202: { description: 'Honeypot filled: nothing stored', headers: requestIdHeader },
      400: error('VALIDATION_FAILED'),
      403: error('CSRF_REJECTED (origin is not the website)'),
      429: error('Rate limited (L-25)'),
    },
  });
}
