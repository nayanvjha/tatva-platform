import { expect, test, type Page } from '@playwright/test';
import {
  closeVersions,
  expectNoSeriousAxe,
  newProjectFromSample,
  noSidewaysScroll,
  openVersions,
  useWorkspaceStub,
} from './ai-workspace-helpers';

/**
 * ARD 10 (prompt 10 I.5): the Chat tab and version history on the web, at the desktop, tablet and
 * phone projects, against the stateful stub's `chat` scenario. Every reply, edit and version is a
 * TEST FIXTURE from the stand-in planner in `stub-api.ts`; nothing reaches a real API or AI.
 */

const context = (page: Page) => page.locator('#ws-context');
const chat = (page: Page) => page.locator('[data-chat]');

async function openTab(page: Page, name: 'Chat' | 'Versions') {
  await openVersions(page);
  await context(page).getByRole('tab', { name }).click();
}

test('send a message, see the plan and the action line, answer an ask, rename and compare', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await useWorkspaceStub(page, 'chat');
  await newProjectFromSample(page);
  await openTab(page, 'Chat');
  await expect(
    chat(page).getByText('Tell me what to change. I will say what I plan before anything changes.'),
  ).toBeVisible();
  // A chip fills the box and does not send.
  await chat(page).getByRole('button', { name: 'Warmer evening light' }).click();
  const box = chat(page).getByLabel('Your message');
  await expect(box).toHaveValue('Warmer evening light');
  await expect(chat(page).getByText('20 of 1000')).toBeVisible();
  expect(await noSidewaysScroll(page)).toBe(true);
  await expectNoSeriousAxe(page);

  // Send with Enter: the reply says what will change and what stays, then the action line.
  await box.fill('change the floor to light oak');
  await box.press('Enter');
  const reply = chat(page).locator('li[data-turn-role="assistant"]').last();
  await expect(reply.getByText('What will change')).toBeVisible();
  await expect(reply.getByText('TEST FIXTURE: the floor becomes light oak planks')).toBeVisible();
  await expect(reply.getByText('What stays')).toBeVisible();
  await expect(reply.getByText('Making version 2: about the floor only')).toBeVisible();
  await expect(box).toHaveValue('');
  // The same poller reads the edit to the end; the reply then offers the new version.
  const see = reply.getByRole('button', { name: 'See version 2' });
  await expect(see).toBeVisible({ timeout: 40_000 });
  await see.click();

  // An ask reply: its options are buttons that send.
  await openTab(page, 'Chat');
  await box.fill('which part of the room?');
  await chat(page).getByRole('button', { name: 'Send' }).click();
  await expect(chat(page).getByText('Choose one, or type your own answer')).toBeVisible();
  await chat(page).getByRole('button', { name: 'Only the rug' }).click();
  await expect(
    chat(page)
      .getByText('Saved to your settings. Nothing is made until you press Generate.')
      .last(),
  ).toBeVisible();
  await expect(chat(page).locator('li[data-turn-role="member"]').last()).toContainText(
    'Only the rug',
  );
  await expectNoSeriousAxe(page);

  // History: rename version 2 inline, then compare versions 1 and 2.
  await openTab(page, 'Versions');
  // A row by its own name (a row holds its branches, so match the name of the row itself).
  const own = (name: string) =>
    context(page)
      .locator(`li[data-version]:has(> div p[data-version-name]:text-is("${name}"))`)
      .locator(':scope > div');
  await own('Version 2').getByRole('button', { name: 'Rename', exact: true }).click();
  await own('Version 2').getByLabel('Version name').fill('Light oak floor');
  await own('Version 2').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(own('Light oak floor')).toBeVisible();
  await expect(context(page).getByText('Name saved')).toBeVisible();

  await own('Version 1').getByRole('button', { name: 'Compare', exact: true }).click();
  await own('Light oak floor').getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(context(page).getByText('Compare Version 1 with Light oak floor')).toBeVisible();
  await closeVersions(page);
  await expect(page.locator('[data-view="compare-two"]')).toBeVisible();
  await page.getByRole('button', { name: 'Close compare' }).click();
});
