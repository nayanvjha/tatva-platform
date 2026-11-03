import { expect, test, type Page } from '@playwright/test';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// TC2.4 Studio console over the stub API (stub-api.ts). Browser writes are answered here with
// page.route; the writes themselves, their audit rows, roles and effects on the member routes are
// covered by apps/api/test/studio-admin.e2e.test.ts.

const answer = (page: Page, path: string, status: number, body: unknown) =>
  page.route(`**/api/v1/admin/studio/${path}`, (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  );

const published = {
  id: id(81),
  status: 'published',
  title: 'Lime plaster living room',
  summary: null,
  category: { id: id(71), slug: 'living-rooms', name: 'Living rooms', status: 'active' },
  portfolio_image_id: id(181),
  eligible: true,
  project_title: 'Courtyard bungalow',
  professional_name: 'Kavya Interiors',
  room_type: 'living',
  is_seed: false,
  published_at: '2026-11-03T05:00:00.000Z',
  updated_at: '2026-11-03T05:00:00.000Z',
};

test.describe('Studio (TC2.4)', () => {
  test('Operations: designs with status counts; Publish behind a C1 reason', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/studio`);
    await expect(page.getByRole('heading', { level: 1, name: 'Studio' })).toBeVisible();
    await expect(
      page
        .getByRole('navigation', { name: 'Studio sections' })
        .getByRole('link', { name: 'Designs' }),
    ).toHaveAttribute('aria-current', 'page');
    const tabs = page.getByRole('navigation', { name: 'Filter designs by status' });
    await expect(tabs.getByRole('link', { name: 'All, 3' })).toBeVisible();
    await expect(tabs.getByRole('link', { name: 'Draft, 2' })).toBeVisible();
    await expect(page.getByText('3 designs')).toBeVisible();
    const table = page.getByRole('table', { name: 'Studio designs' });
    await expect(table.getByRole('row', { name: /Cane bench corner.*Left Ideas/ })).toBeVisible();
    await expect(table.getByText('Photo left Ideas')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Publish Cane bench corner' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Hide Carved pooja niche' })).toBeVisible();

    await answer(page, `designs/${id(81)}/publish`, 200, published);
    await page.getByRole('button', { name: 'Publish Lime plaster living room' }).click();
    const dialog = page.getByRole('dialog', { name: 'Publish Lime plaster living room?' });
    await expect(dialog.getByText(/Studio, in search and in the Canvas feed/)).toBeVisible();
    await dialog.getByLabel('Reason (required)').fill('Checked the photo and the caption.');
    await dialog.getByRole('button', { name: 'Publish design' }).click();
    await expect(page.getByText('Lime plaster living room published')).toBeVisible();
  });

  test('Hide is destructive and asks for a longer reason', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/studio`);
    await page.getByRole('button', { name: 'Hide Carved pooja niche' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Hide Carved pooja niche?' });
    await expect(
      dialog.getByText(/leaves the Studio, search and the Canvas feed at once/),
    ).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Hide design' })).toBeVisible();
  });

  test('a refused publish shows the reason in words, never the code', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await answer(page, `designs/${id(81)}/publish`, 422, {
      error: {
        code: 'STUDIO_IDEA_NOT_ELIGIBLE',
        message: 'not eligible',
        details: {},
        request_id: 'req-e2e',
      },
    });
    await page.goto(`${ADMIN}/studio`);
    await page.getByRole('button', { name: 'Publish Lime plaster living room' }).click();
    const dialog = page.getByRole('dialog', { name: 'Publish Lime plaster living room?' });
    await dialog.getByLabel('Reason (required)').fill('Checked the photo and the caption.');
    await dialog.getByRole('button', { name: 'Publish design' }).click();
    await expect(
      dialog.getByText('This photo has left Ideas, so it cannot be published.'),
    ).toBeVisible();
    await expect(dialog.getByText('STUDIO_IDEA_NOT_ELIGIBLE')).toHaveCount(0);
  });

  test('Add from Ideas: make a draft design from a photo', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/studio?view=add`);
    const table = page.getByRole('table', { name: 'Photos in Ideas with no design' });
    await expect(
      table.getByRole('row', { name: /Kitchen in Sector 56.*Sharma Woodworks/ }),
    ).toBeVisible();
    await expect(page.getByText('1 photo')).toBeVisible();
    await answer(page, 'designs', 201, { ...published, status: 'draft', published_at: null });
    await page.getByRole('button', { name: 'Make a design from Kitchen in Sector 56' }).click();
    const dialog = page.getByRole('dialog', { name: 'Make a design' });
    await expect(dialog.getByLabel('Summary (optional)')).toHaveValue('Olive shutters');
    const save = dialog.getByRole('button', { name: 'Save draft' });
    await dialog.getByLabel('Title').fill('Olive modular kitchen');
    await dialog.getByLabel('Category').selectOption('living-rooms');
    await dialog.getByLabel('Reason (required)').fill('A strong kitchen photo for the Studio.');
    await save.click();
    await expect(page.getByText('Olive modular kitchen saved as a draft')).toBeVisible();
  });

  test('Super admin: categories with Publish on a draft; Retire blocked while designs are live', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'super_admin');
    await page.goto(`${ADMIN}/studio?view=categories`);
    const table = page.getByRole('table', { name: 'Studio categories' });
    await expect(table.getByRole('row', { name: /Courtyards.*Draft/ })).toBeVisible();
    await expect(page.getByText('3 categories')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Publish Courtyards' })).toBeVisible();
    await page.getByRole('button', { name: 'Retire Living rooms' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Retire Living rooms?' });
    await expect(dialog.getByText('Hide or move its 1 published design first.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Retire category' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  test('Operations: Add category fills the slug; Publish and Retire are locked', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/studio?view=categories`);
    await expect(page.getByRole('button', { name: 'Retire Living rooms' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(page.getByText('Requires Super admin role').first()).toBeVisible();
    await page.getByRole('button', { name: 'Add category' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a category' });
    await dialog.getByLabel('Name').fill('Courtyard Homes');
    await expect(dialog.getByLabel('Slug')).toHaveValue('courtyard-homes');
    await expect(dialog.getByRole('group', { name: 'Rooms (optional)' })).toBeVisible();
  });

  test('Support reads every view without actions; the rail lists Studio', async ({
    page,
    context,
  }, testInfo) => {
    await signInStaff(context, 'support');
    await page.goto(`${ADMIN}/studio`);
    // The rail is folded away on a phone; on the desktop it lists Studio.
    if (testInfo.project.name === 'desktop') {
      await expect(page.getByRole('link', { name: 'Studio', exact: true })).toBeVisible();
    }
    await expect(page.getByRole('table', { name: 'Studio designs' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Actions' })).toHaveCount(0);
    await page.goto(`${ADMIN}/studio?view=categories`);
    await expect(page.getByRole('button', { name: 'Add category' })).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Actions' })).toHaveCount(0);
  });
});
