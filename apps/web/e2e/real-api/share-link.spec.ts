import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { query } from './db';
import { API, PHONES, WEB, must, signInBrowser, routeToRealApi } from './helpers';

/**
 * W0.07 flow 4, share link (G-15): the signed-in browser puts two uploaded pictures on a canvas,
 * hides one, makes a view-only link and a visitor with no account opens it. Desktop and 375 px.
 * The pictures are real uploads to the S3 stand-in, processed by the real worker (J-12).
 */
// A real 64 by 48 JPEG (made with sharp), so the worker can decode it.
const JPEG = Buffer.from(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAwAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCjAQlUAAAAAAAAAAAAAAAAAAAAAB//2Q==',
  'base64',
);

async function upload(page: Page): Promise<string> {
  const created = await must<{
    file_id: string;
    upload: { url: string; fields: Record<string, string> };
  }>(page, 201, 'POST', '/files', {
    purpose: 'canvas_asset',
    mime: 'image/jpeg',
    size_bytes: JPEG.length,
    sha256: createHash('sha256').update(JPEG).digest('hex'),
  });
  // The presigned POST goes to the storage host, as the app's upload does.
  const form = new FormData();
  for (const [k, v] of Object.entries(created.upload.fields)) form.append(k, v);
  form.append('file', new Blob([new Uint8Array(JPEG)]));
  expect((await fetch(created.upload.url, { method: 'POST', body: form })).status).toBe(204);
  await must(page, 202, 'POST', `/files/${created.file_id}/complete`, {});
  await expect
    .poll(
      async () =>
        (
          await query<{ scan_status: string }>(
            `SELECT scan_status::text AS scan_status FROM files WHERE id = $1`,
            [created.file_id],
          )
        )[0]?.scan_status,
      { timeout: 60_000, message: 'the worker processes the upload (J-12)' },
    )
    .toBe('clean');
  return created.file_id;
}

interface Shared {
  token: string;
  shown: string;
  hidden: string;
}

async function sharedCanvas(page: Page, phone: string): Promise<Shared> {
  await signInBrowser(page, phone, 'Share Owner');
  const project = await must<{ id: string }>(page, 201, 'POST', '/home-projects', {
    name: 'Our flat',
  });
  const doc = await must<{ id: string }>(page, 201, 'POST', '/canvas/documents', {
    title: 'Living room',
    home_project_id: project.id,
  });
  const [shown, hidden] = [await upload(page), await upload(page)];
  await must(page, 201, 'POST', `/canvas/documents/${doc.id}/import`, {
    source: 'file',
    file_id: shown,
    x: 0,
    y: 0,
  });
  const second = await must<{ version: number; elements: { id: string }[] }>(
    page,
    201,
    'POST',
    `/canvas/documents/${doc.id}/import`,
    { source: 'file', file_id: hidden, x: 200, y: 0 },
  );
  await must(page, 200, 'POST', `/canvas/documents/${doc.id}/ops`, {
    base_version: second.version,
    ops: [{ op: 'update', id: second.elements[0]!.id, fields: { hidden: true } }],
  });
  const link = await must<{ token: string }>(
    page,
    201,
    'POST',
    `/canvas/documents/${doc.id}/shares`,
    {
      role: 'viewer',
    },
  );
  return { token: link.token, shown, hidden };
}

const fileRoute = (token: string, fileId: string) =>
  `${API}/shared/canvas/${token}/files/${fileId}?variant=display`;

test.describe.serial('share link', () => {
  let s: Shared;

  test('a visitor opens the link and sees the canvas without the hidden picture', async ({
    page,
    browser,
  }, info) => {
    s = await sharedCanvas(
      page,
      info.project.name === 'real-api-phone' ? PHONES.sharePhone : PHONES.share,
    );
    // A visitor with no account, in a fresh browser.
    const visitor = await browser.newPage({ viewport: page.viewportSize() ?? undefined });
    await routeToRealApi(visitor);
    await visitor.goto(`${WEB}/shared/canvas/${s.token}`);
    const view = visitor.getByTestId('canvas-share-view');
    await expect(view.getByRole('heading', { level: 1, name: 'Living room' })).toBeVisible();
    await expect(view.getByRole('note')).toHaveText(
      'Shared with you to look at. You cannot change it.',
    );
    const drawing = await view.locator('[data-theme-drawing="light"]').innerHTML();
    expect(drawing).toContain(s.shown);
    expect(drawing).not.toContain(s.hidden);
    await visitor.close();

    // Second read, straight from the API with no session: one element, the shown picture's.
    const res = await fetch(`${API}/shared/canvas/${s.token}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { elements: { file_id: string | null }[] };
    expect(body.elements.map((e) => e.file_id)).toEqual([s.shown]);
    // The shown picture's file answers a signed link to a real JPEG.
    const file = await fetch(fileRoute(s.token, s.shown), { redirect: 'manual' });
    expect(file.status).toBe(302);
    const image = await fetch(file.headers.get('location')!);
    expect(image.headers.get('content-type')).toBe('image/jpeg');
    expect((await image.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });

  test("FD-02 (register 2) share link refuses a hidden element's file", async () => {
    const file = await fetch(fileRoute(s.token, s.hidden), { redirect: 'manual' });
    // Open until W0.02 (PR #16) lands its fix: today the route signs any file on the document and
    // answers 302. Only that known answer counts as the expected failure; when the fix lands the
    // test passes, Playwright reports the unexpected pass, and this mark must come off.
    test.fail(file.status === 302, 'FD-02 is fixed by W0.02 (PR #16), not yet merged');
    expect(file.status).toBe(404);
  });
});
