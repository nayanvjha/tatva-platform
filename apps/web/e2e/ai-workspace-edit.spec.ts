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
 * ARD 09 (prompt 09 I.6): "Change one part" on the web, at the desktop, tablet and phone projects,
 * against the stateful stub's `edits` and `editnotsetup` scenarios. The picture is the stub's
 * stand-in image and every edit, object and version is a TEST FIXTURE; nothing reaches a real API
 * or AI.
 */

const layer = (page: Page) => page.locator('svg[data-tool]');
const bar = (page: Page) => page.locator('[data-edit-bar]');
const apply = (page: Page) => page.locator('button[data-edit-action="apply-edit"]');

async function openEdit(page: Page) {
  await openVersions(page);
  await page.locator('button[data-edit-action="edit-region"]').click();
  await expect(layer(page)).toBeVisible();
  await expect(bar(page)).toBeVisible();
}

/** Drag across the picture between two points given as shares of its box. */
async function drawOn(page: Page, from: [number, number], to: [number, number], steps = 6) {
  const box = (await layer(page).boundingBox())!;
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps });
  await page.mouse.up();
}

async function editCalls(key: string) {
  const res = await fetch(`${STUB}/e2e/ws-calls?key=${encodeURIComponent(key)}`);
  const calls = (await res.json()) as { method: string; path: string; body: unknown }[];
  return calls.filter((c) => c.method === 'POST' && c.path.endsWith('/edits'));
}

test('paint, erase, undo, redo, soft edge, Colour, stages, result and compare', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const key = await useWorkspaceStub(page, 'edits');
  await newProjectFromSample(page);
  await openEdit(page);
  // Nothing selected yet: the button says why.
  await expect(apply(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(bar(page)).toContainText('Select a part of the picture first, or choose Lighting.');

  await drawOn(page, [0.2, 0.6], [0.5, 0.8]);
  await expect(layer(page)).toHaveAttribute('data-parts', '1');
  await page.getByRole('button', { name: 'Eraser', exact: true }).click();
  await drawOn(page, [0.2, 0.6], [0.25, 0.65], 2);
  await expect(layer(page)).toHaveAttribute('data-parts', '2');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(layer(page)).toHaveAttribute('data-parts', '1');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(layer(page)).toHaveAttribute('data-parts', '2');
  await page.getByRole('button', { name: 'Show soft edge' }).click();
  await expect(page.locator('rect[data-feather]')).toHaveCount(1);
  await expect(
    page.getByText('Only the selected part changes. The rest stays as it is.'),
  ).toBeVisible();

  await bar(page).getByRole('radio', { name: 'Colour' }).click();
  await bar(page).getByLabel('What should change here?').fill('make the sofa deep olive');
  await expect(bar(page)).toContainText('Uses 1 of 10 left until');
  expect(await noSidewaysScroll(page)).toBe(true);
  await expectNoSeriousAxe(page);

  await apply(page).click();
  // Edit mode closes; the stages come from the edit's own stage.
  await expect(layer(page)).toHaveCount(0);
  await expect(page.locator('[data-edit-stage]')).toBeVisible();
  await expect(page.getByText('Putting the rest of your picture back')).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByText('Your change is ready. Compare it with the version before.'),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#ws-canvas').getByText('AI edit', { exact: true })).toBeVisible();

  const [sent] = await editCalls(key);
  const body = sent!.body as {
    kind: string;
    instruction: string;
    nonce: string;
    selection: { kind: string; strokes: { mode: string }[] };
  };
  expect(body.kind).toBe('colour');
  expect(body.instruction).toBe('make the sofa deep olive');
  expect(body.nonce.length).toBeGreaterThanOrEqual(16);
  expect(body.selection.kind).toBe('brush');
  expect(body.selection.strokes.map((s) => s.mode)).toEqual(['paint', 'erase']);

  await page.getByRole('button', { name: 'Compare with previous' }).click();
  await expect(page.locator('[data-view="compare-two"]')).toBeVisible();
});

test('Lighting with no selection changes the whole picture; Box and Material', async ({ page }) => {
  test.setTimeout(120_000);
  const key = await useWorkspaceStub(page, 'edits');
  await newProjectFromSample(page);
  await openEdit(page);
  await page.getByRole('button', { name: 'Select whole picture' }).click();
  await expect(bar(page).getByRole('radio', { name: 'Lighting' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(bar(page)).toContainText('This changes the light in the whole picture.');
  await bar(page).getByLabel('What should change here?').fill('warm evening light');
  await apply(page).click();
  await expect(
    page.getByText('Your change is ready. Compare it with the version before.'),
  ).toBeVisible({ timeout: 30_000 });
  const [lighting] = await editCalls(key);
  expect(lighting!.body).not.toHaveProperty('selection');

  // Box with the X key, then Material on the new version.
  await openEdit(page);
  await page.keyboard.press('x');
  await expect(layer(page)).toHaveAttribute('data-tool', 'box');
  await drawOn(page, [0.1, 0.7], [0.9, 0.95]);
  await bar(page).getByRole('radio', { name: 'Material' }).click();
  await bar(page).getByLabel('What should change here?').fill('light oak floor');
  await apply(page).click();
  await expect.poll(async () => (await editCalls(key)).length).toBe(2);
  const box = (await editCalls(key))[1]!.body as { selection: { kind: string } };
  expect(box.selection.kind).toBe('box');
});

test('tap to select: find objects, choose the sofa, Replace', async ({ page }) => {
  test.setTimeout(120_000);
  const key = await useWorkspaceStub(page, 'edits');
  await newProjectFromSample(page);
  await openEdit(page);
  await page.getByRole('button', { name: 'Find objects' }).click();
  const sofa = page.getByRole('button', { name: 'sofa', exact: true });
  await expect(sofa).toBeVisible({ timeout: 30_000 });
  await sofa.click();
  await expect(sofa).toHaveAttribute('aria-pressed', 'true');
  await bar(page).getByRole('radio', { name: 'Replace' }).click();
  await bar(page).getByLabel('What should change here?').fill('a green velvet sofa');
  await expectNoSeriousAxe(page);
  await apply(page).click();
  await expect.poll(async () => (await editCalls(key)).length).toBe(1);
  const body = (await editCalls(key))[0]!.body as { selection: { kind: string; label: string } };
  expect(body.selection).toMatchObject({ kind: 'segment', label: 'sofa' });
});

test('a failed edit says why, nothing was used, and Try again keeps the selection', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await useWorkspaceStub(page, 'edits');
  await newProjectFromSample(page);
  await openEdit(page);
  await drawOn(page, [0.3, 0.3], [0.6, 0.6]);
  await bar(page).getByLabel('What should change here?').fill('TEST FIXTURE fail please');
  await apply(page).click();
  await expect(
    page.getByText('The result did not keep the rest of your picture, so we did not save it.'),
  ).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(layer(page)).toHaveAttribute('data-parts', '1');
  await expect(bar(page).getByLabel('What should change here?')).toHaveValue(
    'TEST FIXTURE fail please',
  );
});

test('not set up: the edit bar says so and the button stays off', async ({ page }) => {
  test.setTimeout(90_000);
  await useWorkspaceStub(page, 'editnotsetup');
  await newProjectFromSample(page);
  await openEdit(page);
  await drawOn(page, [0.3, 0.3], [0.6, 0.6]);
  await bar(page).getByLabel('What should change here?').fill('light oak floor');
  await expect(apply(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(bar(page)).toContainText('Changing one part is not set up yet.');
  await expect(
    page.getByText('Tap-to-select is not set up. Draw over the part instead.'),
  ).toBeVisible();
  // Cancel returns to the design without changes.
  await bar(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(layer(page)).toHaveCount(0);
});

test('flag off: no "Change one part"', async ({ page }) => {
  test.setTimeout(60_000);
  await useWorkspaceStub(page, 'member');
  await newProjectFromSample(page);
  await openVersions(page);
  await expect(page.locator('button[data-edit-action="edit-region"]')).toHaveCount(0);
});
