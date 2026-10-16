import { expect, test, type Page } from '@playwright/test';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';
const CHALLENGE = '00000000-0000-4000-8000-00000000c4a1';

const fail = (code: string, status: number, details: Record<string, unknown> = {}) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify({ error: { code, message: code, details, request_id: 'e2e' } }),
});
const ok = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body),
});
const challenge = (enrolment_required: boolean) =>
  ok({
    needs_2fa: true,
    challenge_id: CHALLENGE,
    enrolment_required,
    challenge_expires_at: '2099-01-01T00:00:00.000Z',
  });
const ME = {
  id: '00000000-0000-4000-8000-000000000e2e',
  name: 'E2E Staff',
  email: 'e2e@tatva.local',
  role: 'super_admin',
  status: 'active',
  totp_enrolled: true,
  session_expires_at: '2099-01-01T00:00:00.000Z',
  idle_expires_at: '2099-01-01T00:00:00.000Z',
  active_grants: [],
};

/** Browser-side sign-in calls answered in the test; the code 123456 is right. */
async function mockAuth(page: Page, login: () => ReturnType<typeof ok>) {
  await page.route('**/api/v1/admin/auth/login', (route) => route.fulfill(login()));
  for (const path of ['**/api/v1/admin/auth/2fa', '**/api/v1/admin/auth/2fa/enrol/confirm']) {
    await page.route(path, async (route) => {
      const body = route.request().postDataJSON() as { code: string };
      if (body.code !== '123456')
        return route.fulfill(fail('TOTP_INVALID', 401, { attempts_left: 4 }));
      await signInStaff(page.context());
      return route.fulfill(ok(ME));
    });
  }
  await page.route('**/api/v1/admin/auth/2fa/enrol', (route) =>
    route.fulfill(
      ok({
        otpauth_uri: 'otpauth://totp/Tatva:e2e%40tatva.local?secret=JBSWY3DPEHPK3PXP&issuer=Tatva',
        secret_base32: 'JBSWY3DPEHPK3PXP',
        issuer: 'Tatva',
        account_label: 'e2e@tatva.local',
      }),
    ),
  );
}

test.describe('ADM-01 Staff sign-in', () => {
  test('the door as drawn, and empty fields validate on submit', async ({ page }) => {
    await page.goto(`${ADMIN}/login`);
    await expect(page.getByRole('heading', { level: 1, name: 'Tatva operations' })).toBeVisible();
    await expect(
      page.getByText('Two-step verification is required for every staff account.'),
    ).toBeVisible();
    await expect(page.getByText('Forgot your password? Ask a super admin.')).toBeVisible();
    const signIn = page.getByRole('button', { name: 'Sign in' });
    await expect(signIn).toHaveAttribute('aria-disabled', 'true');
    await signIn.click({ force: true }); // reads as not ready; pressing it shows what is missing
    await expect(page.getByText('Enter your work email.')).toBeVisible();
    await expect(page.getByText('Enter your password.')).toBeVisible();
    await expect(page.getByLabel('Work email')).toBeFocused();
  });

  test('the password can be shown and hidden', async ({ page }) => {
    await page.goto(`${ADMIN}/login`);
    await page.getByLabel('Password', { exact: true }).fill('granite-Lamp-41-quiet');
    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
    await expect(page.getByRole('button', { name: 'Hide password' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('wrong email or password: one generic notice, password cleared, email kept', async ({
    page,
  }) => {
    await mockAuth(page, () => fail('INVALID_CREDENTIALS', 401));
    await page.goto(`${ADMIN}/login`);
    await page.getByLabel('Work email').fill('meera.nair@tatva.example');
    await page.getByLabel('Password', { exact: true }).fill('wrong-password-1');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Email or password is incorrect.' }),
    ).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
    await expect(page.getByLabel('Work email')).toHaveValue('meera.nair@tatva.example');
  });

  test('locked: the countdown, and Sign in stays disabled', async ({ page }) => {
    await mockAuth(page, () => fail('STAFF_LOCKED', 423, { retry_after_s: 872 }));
    await page.goto(`${ADMIN}/login`);
    await page.getByLabel('Work email').fill('meera.nair@tatva.example');
    await page.getByLabel('Password', { exact: true }).fill('a-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(
      page.getByText(/This account is locked after 5 failed attempts\. Try again in 1[45]:\d\d\./),
    ).toBeVisible();
    await page.getByLabel('Password', { exact: true }).fill('another');
    await expect(page.getByRole('button', { name: 'Sign in' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  test('a signed-out session comes back to ADM-01 with the notice and the route', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'expired-idle');
    await page.goto(`${ADMIN}/categories`);
    await expect(page).toHaveURL(`${ADMIN}/login?ended=idle&next=%2Fcategories`);
    await expect(
      page.getByText(
        'You were signed out after 30 minutes without activity. Sign in again to continue.',
      ),
    ).toBeVisible();
  });
});

test.describe('ADM-23 Two-step verification', () => {
  test('verify: a wrong code, then the right one opens the requested route', async ({ page }) => {
    await mockAuth(page, () => challenge(false));
    await page.goto(`${ADMIN}/login?next=%2Fareas`);
    await page.getByLabel('Work email').fill('e2e@tatva.local');
    await page.getByLabel('Password', { exact: true }).fill('a-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Enter your code' })).toBeVisible();
    const code = page.getByLabel('6-digit code');
    await code.fill('000000');
    await expect(
      page.getByText(
        "That code didn't match. Check the time on your phone is set automatically and enter the newest code.",
      ),
    ).toBeVisible();
    await expect(code).toHaveValue('');
    await page.getByRole('button', { name: /Lost access to your authenticator/ }).click();
    await expect(
      page.getByText('Ask a super admin to reset two-step verification for your account.'),
    ).toBeVisible();
    await code.fill('123456');
    await expect(page.getByRole('heading', { level: 1, name: 'Areas' })).toBeVisible({
      timeout: 15_000,
    });
  });

  test('without a live challenge the code step sends the person back to sign-in', async ({
    page,
  }) => {
    await page.goto(`${ADMIN}/login/2fa`);
    await expect(page.getByText('Your sign-in took too long. Sign in again.')).toBeVisible();
    await page.getByRole('button', { name: 'Back to sign-in' }).click();
    await expect(page).toHaveURL(`${ADMIN}/login`);
  });

  test('enrol: the QR and the key, then "Turn on" opens the console with the toast', async ({
    page,
  }) => {
    await mockAuth(page, () => challenge(true));
    await page.goto(`${ADMIN}/login`);
    await page.getByLabel('Work email').fill('e2e@tatva.local');
    await page.getByLabel('Password', { exact: true }).fill('a-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(`${ADMIN}/setup-2fa`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Set up two-step verification' }),
    ).toBeVisible();
    await expect(
      page.getByRole('img', { name: /QR code for two-step verification/ }),
    ).toBeVisible();
    await expect(page.getByText('JBSW Y3DP EHPK 3PXP')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy key' })).toBeVisible();
    await page.getByLabel('6-digit code').fill('123456');
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText('Two-step verification is on.')).toBeVisible();
  });
});
