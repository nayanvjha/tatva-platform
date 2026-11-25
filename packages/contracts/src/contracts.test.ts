import { describe, expect, it } from 'vitest';
import {
  AppFlags,
  AppStatus,
  FilePurpose,
  FileVariant,
  PublicDeliverySetting,
  SERVER_ONLY_PURPOSES,
  ERROR_CODES,
  ERROR_STATUS,
  ErrorEnvelope,
  MaintenanceSetting,
  UUID_PATTERN,
} from './index';
import { buildOpenApiDocument } from './openapi/document';

describe('error catalogue', () => {
  it('maps every code to a 4xx or 5xx status', () => {
    for (const code of ERROR_CODES) {
      expect(ERROR_STATUS[code]).toBeGreaterThanOrEqual(400);
      expect(ERROR_STATUS[code]).toBeLessThan(600);
    }
  });

  it('keeps the statuses the API contract fixes', () => {
    expect(ERROR_STATUS.MAINTENANCE).toBe(503);
    expect(ERROR_STATUS.OTP_LOCKED).toBe(423);
    expect(ERROR_STATUS.IDEMPOTENCY_KEY_REUSED).toBe(422);
    expect(ERROR_STATUS.NOT_FOUND).toBe(404);
    expect(ERROR_STATUS.DESIGN_BRIEF_CONFLICT).toBe(409);
    expect(ERROR_STATUS.DESIGN_ASSISTANT_STALE).toBe(409);
  });
});

describe('schemas', () => {
  it('accepts a well-formed error envelope and rejects unknown codes and extra keys', () => {
    const ok = {
      error: { code: 'NOT_FOUND', message: 'Not found.', details: {}, request_id: 'r' },
    };
    expect(ErrorEnvelope.safeParse(ok).success).toBe(true);
    expect(ErrorEnvelope.safeParse({ error: { ...ok.error, code: 'NOPE' } }).success).toBe(false);
    expect(ErrorEnvelope.safeParse({ ...ok, stack: 'x' }).success).toBe(false);
  });

  it('validates the maintenance setting strictly', () => {
    const seed = { enabled: false, message_key: null, starts_at: null, ends_at: null };
    expect(MaintenanceSetting.safeParse(seed).success).toBe(true);
    expect(MaintenanceSetting.safeParse({ enabled: 'yes' }).success).toBe(false);
    expect(
      MaintenanceSetting.safeParse({ ...seed, ends_at: '2026-10-07T11:00:00+05:30' }).success,
    ).toBe(false);
  });

  it('requires server_time and the version gates in AppStatus', () => {
    const maintenance = { enabled: false, message_key: null, starts_at: null, ends_at: null };
    const none = { android: null, ios: null };
    const base = { maintenance, server_time: '2026-10-01T10:00:00.000Z' };
    expect(AppStatus.safeParse(base).success).toBe(false);
    expect(
      AppStatus.safeParse({ ...base, min_supported_version: none, latest_version: none }).success,
    ).toBe(true);
    expect(
      AppStatus.safeParse({
        ...base,
        min_supported_version: { android: '1.2', ios: null },
        latest_version: none,
      }).success,
    ).toBe(false);
  });

  it('recognises UUIDs for request ids and idempotency keys', () => {
    expect(UUID_PATTERN.test('3f8e8a4e-2b1c-4d8e-9a57-0f6c2d1b7e10')).toBe(true);
    expect(UUID_PATTERN.test('not-a-uuid')).toBe(false);
  });
});

describe('openapi', () => {
  it('generates a 3.1 document with the P1, P6, P7, P8, P9, P10, P11, MB-2, MB-3, MB-4, MB-5, P14, A1, A3, A4, Studio and design paths', () => {
    const doc = buildOpenApiDocument();
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths ?? {}).sort()).toEqual([
      '/admin/dashboard',
      '/admin/features',
      '/admin/moderation/hide',
      '/admin/moderation/restore',
      '/admin/professionals/{id}/publishing',
      '/admin/projects',
      '/admin/projects/{id}',
      '/admin/reports',
      '/admin/reports/{id}',
      '/admin/reports/{id}/decision',
      '/admin/settings/maintenance',
      '/admin/studio/candidates',
      '/admin/studio/catalogue/finishes',
      '/admin/studio/catalogue/finishes/{id}',
      '/admin/studio/catalogue/finishes/{id}/maps/{map}',
      '/admin/studio/catalogue/import',
      '/admin/studio/catalogue/imports',
      '/admin/studio/catalogue/ingest',
      '/admin/studio/catalogue/ingest/feed',
      '/admin/studio/catalogue/ingest/preview',
      '/admin/studio/catalogue/ingest/sheet',
      '/admin/studio/catalogue/ingest/{id}',
      '/admin/studio/catalogue/ingest/{id}/cancel',
      '/admin/studio/catalogue/ingest/{id}/retry',
      '/admin/studio/catalogue/makers',
      '/admin/studio/catalogue/makers/{id}',
      '/admin/studio/catalogue/permissions/{id}/remove-images',
      '/admin/studio/catalogue/permissions/{id}/revoke',
      '/admin/studio/catalogue/products',
      '/admin/studio/catalogue/products/{id}',
      '/admin/studio/catalogue/products/{id}/approve',
      '/admin/studio/catalogue/products/{id}/images',
      '/admin/studio/catalogue/products/{id}/images/{imageId}',
      '/admin/studio/catalogue/products/{id}/merge',
      '/admin/studio/catalogue/products/{id}/reject',
      '/admin/studio/catalogue/products/{id}/restore',
      '/admin/studio/catalogue/products/{id}/retire',
      '/admin/studio/catalogue/rights',
      '/admin/studio/catalogue/sources',
      '/admin/studio/catalogue/sources/{id}',
      '/admin/studio/catalogue/sources/{id}/permissions',
      '/admin/studio/catalogue/supplier-members/{id}/remove',
      '/admin/studio/catalogue/suppliers',
      '/admin/studio/catalogue/suppliers/{id}',
      '/admin/studio/catalogue/suppliers/{id}/members',
      '/admin/studio/catalogue/suppliers/{id}/profile',
      '/admin/studio/catalogue/suppliers/{id}/profile/publish',
      '/admin/studio/catalogue/suppliers/{id}/profile/send-back',
      '/admin/studio/catalogue/variants/{id}/availability/{city}',
      '/admin/studio/catalogue/variants/{id}/prices',
      '/admin/studio/categories',
      '/admin/studio/categories/{id}',
      '/admin/studio/categories/{id}/publish',
      '/admin/studio/categories/{id}/retire',
      '/admin/studio/designs',
      '/admin/studio/designs/{id}',
      '/admin/studio/designs/{id}/hide',
      '/admin/studio/designs/{id}/publish',
      '/admin/studio/library/assets',
      '/admin/studio/library/assets/bulk',
      '/admin/studio/library/assets/{id}',
      '/admin/studio/library/assets/{id}/clear-duplicate',
      '/admin/studio/library/assets/{id}/relink',
      '/admin/studio/library/assets/{id}/transition',
      '/admin/studio/library/assets/{id}/upload',
      '/admin/studio/library/assets/{id}/upload/complete',
      '/admin/studio/library/duplicates',
      '/admin/studio/library/import',
      '/admin/studio/library/licences',
      '/admin/studio/library/licences/{id}',
      '/admin/studio/library/sources',
      '/admin/studio/library/sources/{id}',
      '/admin/studio/library/status',
      '/admin/studio/rate-cards',
      '/admin/studio/rate-cards/{id}',
      '/admin/studio/rate-cards/{id}/publish',
      '/admin/studio/rate-cards/{id}/withdraw',
      '/admin/users',
      '/admin/users/search',
      '/admin/users/{id}',
      '/admin/users/{id}/reinstate',
      '/admin/users/{id}/reveal',
      '/admin/users/{id}/sessions/revoke',
      '/admin/users/{id}/suspend',
      '/admin/verifications',
      '/admin/verifications/{id}',
      '/admin/verifications/{id}/coa-check',
      '/admin/verifications/{id}/decision',
      '/admin/verifications/{id}/documents/{documentId}',
      '/admin/verifications/{id}/references/{index}',
      '/admin/verifications/{id}/reveal',
      '/ai/images/generate',
      '/ai/images/runs/{runId}',
      '/ai/images/{outputId}/enhance',
      '/ai/images/{outputId}/outpaint',
      '/ai/images/{outputId}/upscale',
      '/app/features',
      '/app/flags',
      '/app/limits',
      '/app/status',
      '/blocks',
      '/blocks/{userId}',
      '/boards',
      '/boards/limits',
      '/boards/saved-in',
      '/boards/suggestion',
      '/boards/{id}',
      '/boards/{id}/canvas',
      '/boards/{id}/copy',
      '/boards/{id}/details',
      '/boards/{id}/exports',
      '/boards/{id}/exports/{exportId}',
      '/boards/{id}/extras',
      '/boards/{id}/items',
      '/boards/{id}/items/{itemId}',
      '/boards/{id}/products',
      '/boards/{id}/shares',
      '/boards/{id}/shares/{shareId}',
      '/canvas/documents',
      '/canvas/documents/{id}',
      '/canvas/documents/{id}/files/{fileId}',
      '/canvas/documents/{id}/import',
      '/canvas/documents/{id}/import-candidates',
      '/canvas/documents/{id}/ops',
      '/canvas/feed',
      '/catalogue/browse',
      '/catalogue/categories',
      '/catalogue/finishes',
      '/catalogue/items/{id}',
      '/catalogue/items/{id}/enquiries',
      '/catalogue/products',
      '/catalogue/products/{id}',
      '/catalogue/suppliers/{slug}',
      '/collections',
      '/collections/home',
      '/collections/items/{id}',
      '/collections/items/{id}/save',
      '/collections/items/{id}/save-to-project',
      '/collections/items/{id}/views',
      '/collections/{slug}',
      '/collections/{slug}/items',
      '/community/status',
      '/conversations',
      '/conversations/{id}',
      '/conversations/{id}/decline',
      '/conversations/{id}/messages',
      '/conversations/{id}/pro-documents',
      '/conversations/{id}/pro-tools',
      '/conversations/{id}/pro-tools/{tool}/drafts',
      '/conversations/{id}/projects',
      '/conversations/{id}/read',
      '/design/library',
      '/design/projects',
      '/design/projects/{id}',
      '/design/projects/{id}/adapt',
      '/design/projects/{id}/assistant',
      '/design/projects/{id}/assistant/layouts',
      '/design/projects/{id}/assistant/turns',
      '/design/projects/{id}/export',
      '/design/projects/{id}/plan-link',
      '/design/projects/{id}/scene',
      '/design/projects/{id}/share',
      '/design/projects/{id}/versions',
      '/design/shared/{token}',
      '/design/status',
      '/health',
      '/health/ready',
      '/home',
      '/home-projects/{id}/assets',
      '/home-projects/{id}/assets/{assetId}',
      '/home-projects/{id}/members',
      '/home-projects/{id}/members/{memberId}',
      '/home/continue',
      '/ideas',
      '/ideas/recently-viewed',
      '/ideas/search',
      '/ideas/trending',
      '/ideas/{id}',
      '/ideas/{id}/hide',
      '/ideas/{id}/related',
      '/leads',
      '/me/badges',
      '/me/devices',
      '/me/devices/{id}',
      '/me/interests',
      '/me/library',
      '/me/notification-preferences',
      '/me/project-invites/{id}/accept',
      '/me/project-invites/{id}/decline',
      '/me/projects',
      '/me/supplier-enquiries',
      '/me/supplier-enquiries/{id}',
      '/me/supplier-enquiries/{id}/replies',
      '/notifications',
      '/notifications/read',
      '/portfolio-projects/{id}',
      '/pro-documents/{id}',
      '/pro-documents/{id}/new-version',
      '/pro-documents/{id}/send',
      '/professionals',
      '/professionals/me/dashboard',
      '/professionals/me/portfolio-projects',
      '/professionals/me/portfolio-projects/{id}',
      '/professionals/me/portfolio-projects/{id}/ideas-tags',
      '/professionals/me/portfolio-projects/{id}/images',
      '/professionals/me/portfolio-projects/{id}/images/order',
      '/professionals/me/portfolio-projects/{id}/images/{imageId}',
      '/professionals/me/portfolio-projects/{id}/inspiration-tags',
      '/professionals/me/verification',
      '/professionals/me/verification/documents',
      '/professionals/search',
      '/professionals/{slug}',
      '/projects',
      '/projects/{id}',
      '/projects/{id}/cancel',
      '/projects/{id}/design',
      '/projects/{id}/estimates',
      '/projects/{id}/estimates/draft',
      '/projects/{id}/estimates/draft/fill-from-design',
      '/projects/{id}/estimates/draft/fill-from-quotation',
      '/projects/{id}/estimates/draft/send',
      '/projects/{id}/estimates/{v}',
      '/projects/{id}/estimates/{v}/accept',
      '/projects/{id}/estimates/{v}/decline',
      '/projects/{id}/estimates/{v}/diff',
      '/projects/{id}/nudge',
      '/public/images/{fileId}/{variant}',
      '/public/images/{fileId}/{variant}/{v}',
      '/rate-cards',
      '/reports',
      '/rooms/exports/{exportId}',
      '/rooms/photo-sets',
      '/rooms/photo-sets/{id}',
      '/rooms/photo-sets/{id}/photos',
      '/rooms/photo-sets/{id}/photos/{fileId}',
      '/rooms/photo-sets/{id}/reading',
      '/rooms/projects/{projectId}/approval/withdraw',
      '/rooms/projects/{projectId}/sharing',
      '/rooms/projects/{projectId}/versions',
      '/rooms/readings/{runId}',
      '/rooms/received/{conversationId}/{shareId}',
      '/rooms/redesigns',
      '/rooms/redesigns/shortlist',
      '/rooms/redesigns/{runId}',
      '/rooms/redesigns/{runId}/products',
      '/rooms/redesigns/{runId}/revise',
      '/rooms/redesigns/{runId}/save',
      '/rooms/shared/{token}',
      '/rooms/versions/{versionId}',
      '/rooms/versions/{versionId}/approve',
      '/rooms/versions/{versionId}/duplicate',
      '/rooms/versions/{versionId}/exports',
      '/rooms/versions/{versionId}/restore',
      '/rooms/versions/{versionId}/send',
      '/rooms/versions/{versionId}/shares',
      '/rooms/versions/{versionId}/shares/{shareId}',
      '/seo/sitemap/{kind}',
      '/shared-boards/by-conversation/{conversationId}/{boardId}',
      '/shared-boards/by-conversation/{conversationId}/{boardId}/canvas',
      '/shared-boards/by-conversation/{conversationId}/{boardId}/details',
      '/shared-boards/by-conversation/{conversationId}/{boardId}/extras',
      '/studio/categories',
      '/studio/categories/{slug}',
      '/studio/designs',
      '/studio/designs/{id}',
      '/studio/designs/{id}/attribution',
      '/studio/designs/{id}/community',
      '/studio/designs/{id}/hide',
      '/studio/designs/{id}/same-maker',
      '/studio/facets',
      '/studio/feed',
      '/studio/find',
      '/studio/library-designs/{id}',
      '/studio/preferences',
      '/studio/search',
      '/studio/search/popular',
      '/studio/search/related',
      '/studio/search/suggest',
      '/studio/status',
      '/supplier/enquiries',
      '/supplier/enquiries/{id}',
      '/supplier/enquiries/{id}/close',
      '/supplier/enquiries/{id}/replies',
      '/supplier/home',
      '/supplier/imports',
      '/supplier/imports/preview',
      '/supplier/imports/{id}',
      '/supplier/imports/{id}/run',
      '/supplier/me',
      '/supplier/products',
      '/supplier/profile',
      '/supplier/sources',
      '/supplier/team',
      '/taxonomy/nodes',
      '/taxonomy/styles',
      '/taxonomy/tags',
      '/verification/requirements',
      '/workspace/projects',
      '/workspace/projects/{id}',
      '/workspace/projects/{id}/edits',
      '/workspace/projects/{id}/edits/{editId}',
      '/workspace/projects/{id}/generations',
      '/workspace/projects/{id}/prompt-assist',
      '/workspace/projects/{id}/reading',
      '/workspace/projects/{id}/variations',
      '/workspace/projects/{id}/versions/{versionId}/keep',
      '/workspace/room-types',
      '/workspace/styles',
    ]);
    expect(doc.components?.schemas?.AppStatus).toBeDefined();
  });
});

describe('MB-2 contracts', () => {
  it('keeps AppStatus strict so installed builds never meet an unknown key (D-MB2-03)', () => {
    expect(
      AppFlags.safeParse({ canvas: false, boards: false, canvas_prefs: false, ai: false }).success,
    ).toBe(true);
    expect(AppFlags.safeParse({ canvas: false, boards: false, canvas_prefs: false }).success).toBe(
      false,
    );
    expect(AppFlags.safeParse({ canvas: false, boards: false }).success).toBe(false);
    expect(AppFlags.safeParse({ canvas: false }).success).toBe(false);
    expect(FileVariant.options).toEqual(['original', 'display', 'thumb', 'w400', 'w800']);
    for (const p of SERVER_ONLY_PURPOSES) expect(FilePurpose.options).toContain(p);
    expect(
      PublicDeliverySetting.safeParse({ mode: 'stream', legacy_302_for: ['display', 'thumb'] })
        .success,
    ).toBe(true);
    expect(PublicDeliverySetting.safeParse({ mode: 'cdn', legacy_302_for: [] }).success).toBe(
      false,
    );
  });
});
