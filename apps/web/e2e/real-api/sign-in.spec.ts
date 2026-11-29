import { expect, test } from '@playwright/test';
import { query } from './db';
import { PHONES, WEB, must, tenDigits, routeToRealApi } from './helpers';
import { TEST_CODE } from './stack-config';

/**
 * W0.07 flow 1, sign in: the web sign-in page with the allow-listed test number and code (no SMS),
 * against the real API. Desktop and 375 px. The stored result is read back twice: `GET /me` on the
 * new cookie session, and the session row in the temporary database.
 */
test('a new member signs in on the web with a phone code and has a stored session', async ({
  page,
}, info) => {
  const phone = info.project.name === 'real-api-phone' ? PHONES.signInPhone : PHONES.signIn;
  await routeToRealApi(page);
  await page.goto(`${WEB}/sign-in`);
  await expect(page.getByRole('heading', { name: 'Sign in to Tatva' })).toBeVisible();
  await page.getByLabel('Mobile number').fill(tenDigits(phone));
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6 digit code').fill(TEST_CODE);
  await page.getByRole('button', { name: 'Sign in' }).click();
  // A new number agrees to the current notices first.
  await page.getByRole('button', { name: 'Agree and continue' }).click();
  await expect(page).not.toHaveURL(/\/sign-in/);

  const me = await must<{ id: string; phone_last2: string; consent: { state: string } }>(
    page,
    200,
    'GET',
    '/me',
  );
  expect(me.phone_last2).toBe(phone.slice(-2));
  const sessions = await query<{ platform: string }>(
    `SELECT platform::text AS platform FROM sessions WHERE user_id = $1 AND revoked_at IS NULL`,
    [me.id],
  );
  expect(sessions.map((s) => s.platform)).toEqual(['web']);
  const consents = await query<{ action: string }>(
    `SELECT DISTINCT action::text AS action FROM consents WHERE user_id = $1`,
    [me.id],
  );
  expect(consents.map((c) => c.action)).toEqual(['given']);
});
