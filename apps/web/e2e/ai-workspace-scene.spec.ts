import { expect, test, type Page } from '@playwright/test';
import {
  STUB,
  expectNoSeriousAxe,
  newProjectFromSample,
  noSidewaysScroll,
  openVersions,
  useWorkspaceStub,
} from './ai-workspace-helpers';

/**
 * ARD 11 (prompt 11 I.4): "Make an approximate room" on the web, at the desktop, tablet and phone
 * projects, against the stateful stub's `scene` scenario. The room reading and every room made
 * are TEST FIXTURES from `stub-api.ts`; nothing reaches a real API or AI.
 */

const panel = (page: Page) => page.locator('[data-scene]');

async function openSheet(page: Page) {
  await openVersions(page);
  await panel(page).getByRole('button', { name: 'Make an approximate room' }).click();
  await expect(page.locator('[data-scene-sheet]')).toBeVisible();
}

async function typeSizes(page: Page, w: string, d: string, h: string) {
  const sheet = page.locator('[data-scene-sheet]');
  await sheet.getByLabel('Width (m)').fill(w);
  await sheet.getByLabel('Depth (m)').fill(d);
  await sheet.getByLabel('Ceiling height (m)').fill(h);
}

test('make an approximate room: sizes, walls, create, the labelled result and the app link', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const key = await useWorkspaceStub(page, 'scene');
  await newProjectFromSample(page);
  await openSheet(page);
  const sheet = page.locator('[data-scene-sheet]');
  await expect(sheet.getByText('Approximate layout from a photo')).toBeVisible();
  await expect(sheet.getByLabel('Room name')).toHaveValue('Bedroom from photo');

  // Create waits for the sizes, then for sizes inside the bounds.
  const create = sheet.locator('[data-scene-create]');
  await expect(create).toHaveAttribute('aria-disabled', 'true');
  await expect(sheet.locator('[data-scene-reason]')).toHaveText(
    'Type the width, depth and ceiling height to continue.',
  );
  await typeSizes(page, '36', '3', '2.9');
  await expect(sheet.locator('[data-scene-reason]')).toHaveText(
    'Check the sizes: width and depth 1 to 20 m, ceiling 2.1 to 6 m.',
  );
  await typeSizes(page, '3.6', '3', '2.9');
  await expect(sheet.getByText('= 3600 mm')).toBeVisible();
  await expect(sheet.getByText('= 2900 mm')).toBeVisible();
  await expect(create).not.toHaveAttribute('aria-disabled', 'true');

  // Default walls from the reading with the camera facing the top wall.
  await expect(sheet.getByLabel('Wall for Window 1')).toHaveValue('north');
  await expect(sheet.getByLabel('Wall for Door 1')).toHaveValue('west');
  expect(await noSidewaysScroll(page)).toBe(true);
  await expectNoSeriousAxe(page);

  await create.click();
  const card = page.locator('[data-scene-result]');
  await expect(card.locator('[data-scene-badge]')).toHaveText('Approximate layout from a photo');
  await expect(card.locator('[data-scene-plan]')).toBeVisible();
  await expect(card.locator('[data-plan-opening]')).toHaveCount(2);
  await expect(card.locator('[data-plan-object]')).toHaveCount(1);
  await expect(card.getByText('Width: 3.6 m, estimated')).toBeVisible();
  await expect(
    card.getByText(
      'We saw a wardrobe but could not fit our demo wardrobe. Add one in the room designer.',
    ),
  ).toBeVisible();
  const link = card.getByRole('link', { name: 'Open in the Tatva app to edit' });
  await expect(link).toHaveAttribute('href', /^tatva:\/\/design\/[0-9a-f-]{36}$/);
  await expect(card).not.toContainText(/3D scan|exact|measured from your photo/i);
  await expectNoSeriousAxe(page);

  // The body the route got: typed millimetres only, the walls and the toggles.
  const calls = (await (await page.request.get(`${STUB}/e2e/ws-calls?key=${key}`)).json()) as {
    method: string;
    path: string;
    body: Record<string, unknown>;
  }[];
  const sent = calls.find((c) => c.method === 'POST' && c.path.endsWith('/scene'))!.body;
  expect(sent).toMatchObject({
    room_type: 'bedroom',
    name: 'Bedroom from photo',
    dimensions: { width_mm: 3600, depth_mm: 3000, ceiling_height_mm: 2900 },
    entered_unit: 'm',
    camera_wall: 'north',
    openings: [
      { analysis_ref: 'window-0', wall: 'north', include: true },
      { analysis_ref: 'door-0', wall: 'west', include: true },
    ],
    furniture: [
      { analysis_ref: 'furniture-0', include: true },
      { analysis_ref: 'furniture-1', include: true },
    ],
    on_site_confirmed: false,
  });

  // After a reload the room is listed with the same badge and link.
  await page.reload();
  await expect(page.locator('button[data-action]')).toBeVisible();
  await openVersions(page);
  const list = page.locator('[data-scene-projects]');
  await expect(list.getByText('Bedroom from photo')).toBeVisible();
  await expect(list.getByText('Approximate layout from a photo')).toBeVisible();
});

test('openings that do not fit on one wall: the reason in plain words', async ({ page }) => {
  test.setTimeout(90_000);
  await useWorkspaceStub(page, 'scene');
  await newProjectFromSample(page);
  await openSheet(page);
  const sheet = page.locator('[data-scene-sheet]');
  // A 1 m wide room: the typical 1.2 m window cannot fit on the top wall.
  await typeSizes(page, '1', '3', '2.9');
  await sheet.locator('[data-scene-create]').click();
  const error = sheet.locator('[data-scene-error]');
  await expect(error).toContainText(
    'These openings do not fit on one wall. Move one to another wall or leave it out.',
  );
  await expect(error).toContainText('Window 1');
  // Leave the window out and try again: the room is made.
  await sheet.getByLabel('Wall for Window 1').selectOption('not_in_room');
  await sheet.locator('[data-scene-create]').click();
  await expect(page.locator('[data-scene-result] [data-scene-badge]')).toBeVisible();
});

test('the entry is hidden while the feature is off', async ({ page }) => {
  await useWorkspaceStub(page, 'member');
  await newProjectFromSample(page);
  await openVersions(page);
  await expect(page.locator('#ws-context')).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
});
