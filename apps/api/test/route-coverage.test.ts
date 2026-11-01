import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RouteCatalogue } from '../src/common/access/route-catalogue';
import { createHarness, type Harness } from './harness';

/**
 * The permission-coverage gate (spec P1: "an unguarded route fails CI"). It walks every
 * route of the real application (no test controllers) and fails when a route has no access
 * policy or declares a realm that does not match its prefix. Unlike Rapidry's test, it does
 * not rely on a hand-maintained list: a new route is covered the moment it exists.
 */
let h: Harness;
beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
});
afterAll(async () => {
  await h?.close();
});

describe('route coverage', () => {
  it('every route declares an access policy', () => {
    const routes = h.app.get(RouteCatalogue).routes();
    expect(routes.length).toBeGreaterThan(0);
    const missing = routes.filter((r) => !r.access).map((r) => `${r.method} ${r.path}`);
    expect(missing).toEqual([]);
  });

  it('admin-realm policies live under /api/v1/admin and nowhere else', () => {
    for (const r of h.app.get(RouteCatalogue).routes()) {
      const underAdmin = r.path.startsWith('/api/v1/admin');
      expect({ route: `${r.method} ${r.path}`, admin: r.access?.realm === 'admin' }).toEqual({
        route: `${r.method} ${r.path}`,
        admin: underAdmin,
      });
    }
  });

  it('exposes exactly the declared surface (P1 platform to P11 notification routes, MB-2 to MB-6, MB-8 AI)', () => {
    const surface = h.app
      .get(RouteCatalogue)
      .routes()
      .map((r) => `${r.method} ${r.path} ${r.access?.auth}`)
      .sort();
    expect(surface).toEqual([
      'DELETE /api/v1/admin/file-tags/:fileId/:tagId staff',
      'DELETE /api/v1/admin/portfolio-images/:id/ideas-exclusion staff',
      'DELETE /api/v1/ai/runs/:id session',
      'DELETE /api/v1/blocks/:userId session',
      'DELETE /api/v1/boards/:id session',
      'DELETE /api/v1/boards/:id/items/:itemId session',
      'DELETE /api/v1/boards/:id/shares/:shareId session',
      'DELETE /api/v1/files/:id session',
      'DELETE /api/v1/me/deletion-request session',
      'DELETE /api/v1/me/devices/:id session',
      'DELETE /api/v1/professionals/me/portfolio-projects/:id session',
      'DELETE /api/v1/professionals/me/portfolio-projects/:id/images/:imageId session',
      'GET /api/v1/admin/ai/runs staff',
      'GET /api/v1/admin/dashboard staff',
      'GET /api/v1/admin/files/:id staff',
      'GET /api/v1/admin/files/review staff',
      'GET /api/v1/admin/ideas staff',
      'GET /api/v1/admin/locations staff',
      'GET /api/v1/admin/me staff',
      'GET /api/v1/admin/removal-requests staff',
      'GET /api/v1/admin/reports staff',
      'GET /api/v1/admin/reports/:id staff',
      'GET /api/v1/admin/settings/maintenance staff',
      'GET /api/v1/admin/taxonomy/categories staff',
      'GET /api/v1/admin/taxonomy/services staff',
      'GET /api/v1/admin/taxonomy/styles staff',
      'GET /api/v1/admin/users staff',
      'GET /api/v1/admin/users/:id staff',
      'GET /api/v1/admin/verifications staff',
      'GET /api/v1/admin/verifications/:id staff',
      'GET /api/v1/ai/runs session',
      'GET /api/v1/ai/runs/:id session',
      'GET /api/v1/ai/status session',
      'GET /api/v1/app/flags none',
      'GET /api/v1/app/status none',
      'GET /api/v1/blocks session',
      'GET /api/v1/boards session',
      'GET /api/v1/boards/:id session',
      'GET /api/v1/boards/:id/canvas session',
      'GET /api/v1/boards/:id/shares session',
      'GET /api/v1/boards/limits session',
      'GET /api/v1/boards/saved-in session',
      'GET /api/v1/boards/suggestion session',
      'GET /api/v1/conversations session',
      'GET /api/v1/conversations/:id session',
      'GET /api/v1/conversations/:id/messages session',
      'GET /api/v1/files/:id optional',
      'GET /api/v1/files/:id/status session',
      'GET /api/v1/health none',
      'GET /api/v1/health/ready none',
      'GET /api/v1/home session',
      'GET /api/v1/home/continue session',
      'GET /api/v1/ideas optional',
      'GET /api/v1/ideas/:id optional',
      'GET /api/v1/ideas/:id/related optional',
      'GET /api/v1/legal/notices/current none',
      'GET /api/v1/locations none',
      'GET /api/v1/me session',
      'GET /api/v1/me/badges session',
      'GET /api/v1/me/canvas-preferences session',
      'GET /api/v1/me/consents session',
      'GET /api/v1/me/deletion-preview session',
      'GET /api/v1/me/devices session',
      'GET /api/v1/me/homeowner-profile session',
      'GET /api/v1/me/notification-preferences session',
      'GET /api/v1/notifications session',
      'GET /api/v1/portfolio-projects/:id optional',
      'GET /api/v1/professionals optional',
      'GET /api/v1/professionals/:slug optional',
      'GET /api/v1/professionals/me session',
      'GET /api/v1/professionals/me/dashboard session',
      'GET /api/v1/professionals/me/portfolio-projects session',
      'GET /api/v1/professionals/me/portfolio-projects/:id session',
      'GET /api/v1/professionals/me/portfolio-projects/:id/ideas-tags session',
      'GET /api/v1/professionals/me/verification session',
      'GET /api/v1/professionals/requirements none',
      'GET /api/v1/public/images/:fileId/:variant none',
      'GET /api/v1/public/images/:fileId/:variant/:v none',
      'GET /api/v1/seo/sitemap/:kind none',
      'GET /api/v1/shared-boards/by-conversation/:conversationId/:boardId session',
      'GET /api/v1/shared-boards/by-conversation/:conversationId/:boardId/canvas session',
      'GET /api/v1/taxonomy/categories none',
      'GET /api/v1/taxonomy/categories/:id/services none',
      'GET /api/v1/taxonomy/styles none',
      'GET /api/v1/taxonomy/tags none',
      'GET /api/v1/verification/requirements session',
      'PATCH /api/v1/admin/files/:id/rights staff',
      'PATCH /api/v1/admin/locations/:id staff',
      'PATCH /api/v1/admin/reports/:id staff',
      'PATCH /api/v1/admin/taxonomy/categories/:id staff',
      'PATCH /api/v1/admin/taxonomy/services/:id staff',
      'PATCH /api/v1/admin/taxonomy/styles/:id staff',
      'PATCH /api/v1/admin/verifications/:id/documents/:documentId staff',
      'PATCH /api/v1/admin/verifications/:id/references/:index staff',
      'PATCH /api/v1/ai/runs/:id/outputs/:outputId session',
      'PATCH /api/v1/boards/:id session',
      'PATCH /api/v1/boards/:id/items/:itemId session',
      'PATCH /api/v1/me session',
      'PATCH /api/v1/me/active-role session',
      'PATCH /api/v1/me/homeowner-profile session',
      'PATCH /api/v1/me/roles session',
      'PATCH /api/v1/professionals/me session',
      'PATCH /api/v1/professionals/me/portfolio-projects/:id session',
      'PATCH /api/v1/professionals/me/portfolio-projects/:id/images/:imageId session',
      'PATCH /api/v1/professionals/me/portfolio-projects/:id/images/order session',
      'POST /api/v1/admin/ai/settings staff',
      'POST /api/v1/admin/auth/2fa none',
      'POST /api/v1/admin/auth/2fa/enrol none',
      'POST /api/v1/admin/auth/2fa/enrol/confirm none',
      'POST /api/v1/admin/auth/login none',
      'POST /api/v1/admin/auth/logout staff',
      'POST /api/v1/admin/auth/password/set none',
      'POST /api/v1/admin/files/:id/moderation staff',
      'POST /api/v1/admin/locations staff',
      'POST /api/v1/admin/moderation/hide staff',
      'POST /api/v1/admin/moderation/restore staff',
      'POST /api/v1/admin/portfolio-images/:id/ideas-exclusion staff',
      'POST /api/v1/admin/professionals/:id/publishing staff',
      'POST /api/v1/admin/removal-requests staff',
      'POST /api/v1/admin/removal-requests/:id/acknowledge staff',
      'POST /api/v1/admin/removal-requests/:id/resolve staff',
      'POST /api/v1/admin/reports/:id/decision staff',
      'POST /api/v1/admin/taxonomy/categories staff',
      'POST /api/v1/admin/taxonomy/categories/:id/publish staff',
      'POST /api/v1/admin/taxonomy/services staff',
      'POST /api/v1/admin/taxonomy/styles staff',
      'POST /api/v1/admin/taxonomy/styles/:id/publish staff',
      'POST /api/v1/admin/taxonomy/styles/:id/retire staff',
      'POST /api/v1/admin/users/:id/reinstate staff',
      'POST /api/v1/admin/users/:id/reveal staff',
      'POST /api/v1/admin/users/:id/sessions/revoke staff',
      'POST /api/v1/admin/users/:id/suspend staff',
      'POST /api/v1/admin/users/search staff',
      'POST /api/v1/admin/verifications/:id/coa-check staff',
      'POST /api/v1/admin/verifications/:id/decision staff',
      'POST /api/v1/admin/verifications/:id/reveal staff',
      'POST /api/v1/ai/runs/:id/cancel session',
      'POST /api/v1/ai/runs/:id/report session',
      'POST /api/v1/ai/runs/:id/save-to-board session',
      'POST /api/v1/ai/runs/:id/share session',
      'POST /api/v1/auth/logout session',
      'POST /api/v1/auth/logout-all session',
      'POST /api/v1/auth/otp/request optional',
      'POST /api/v1/auth/otp/verify none',
      'POST /api/v1/blocks session',
      'POST /api/v1/boards session',
      'POST /api/v1/boards/:id/copy session',
      'POST /api/v1/boards/:id/items session',
      'POST /api/v1/boards/:id/shares session',
      'POST /api/v1/conversations session',
      'POST /api/v1/conversations/:id/decline session',
      'POST /api/v1/conversations/:id/messages session',
      'POST /api/v1/conversations/:id/read session',
      'POST /api/v1/events optional',
      'POST /api/v1/files session',
      'POST /api/v1/files/:id/complete session',
      'POST /api/v1/ideas/search optional',
      'POST /api/v1/leads none',
      'POST /api/v1/me/consents session',
      'POST /api/v1/me/deletion-request session',
      'POST /api/v1/me/devices session',
      'POST /api/v1/notifications/read session',
      'POST /api/v1/professionals/me session',
      'POST /api/v1/professionals/me/categories session',
      'POST /api/v1/professionals/me/portfolio-projects session',
      'POST /api/v1/professionals/me/portfolio-projects/:id/images session',
      'POST /api/v1/professionals/me/verification session',
      'POST /api/v1/professionals/me/verification/documents session',
      'POST /api/v1/professionals/search optional',
      'POST /api/v1/reports session',
      'PUT /api/v1/admin/settings/maintenance staff',
      'PUT /api/v1/boards/:id/canvas session',
      'PUT /api/v1/me/canvas-preferences session',
      'PUT /api/v1/me/notification-preferences session',
      'PUT /api/v1/professionals/me/localities session',
      'PUT /api/v1/professionals/me/services session',
    ]);
  });
});
