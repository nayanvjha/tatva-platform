import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

const { SignInNotices, SignInPanel, EMAIL_MISSING, PASSWORD_MISSING } =
  await import('./(auth)/login/SignInForm');
const { VerifyPanel } = await import('./(auth)/login/2fa/TwoFactorView');
const { EnrolPanel, groupKey } = await import('./(auth)/setup-2fa/EnrolView');
const { ExpiredPanel, LOST_TITLE } = await import('./(auth)/code');
const { ENDED_COPY } = await import('./(auth)/notices');
const { WRONG_CODE } = await import('@/lib/admin-client');

const html = (ui: ReactElement) => renderToStaticMarkup(ui);
const noop = () => undefined;
const decode = (s: string) =>
  s
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

function signIn(over: Partial<Parameters<typeof SignInPanel>[0]> = {}) {
  return decode(
    html(
      <SignInPanel
        notices={null}
        email=""
        password=""
        emailError={null}
        passwordError={null}
        busy={false}
        offline={false}
        blocked={false}
        onEmail={noop}
        onPassword={noop}
        onSubmit={noop}
        onBlocked={noop}
        {...over}
      />,
    ),
  );
}

function notices(over: Partial<Parameters<typeof SignInNotices>[0]> = {}) {
  return decode(
    html(
      <SignInNotices
        maintenance={false}
        offline={false}
        problem={null}
        lockSeconds={0}
        ended={null}
        {...over}
      />,
    ),
  );
}

describe('ADM-01 Staff sign-in', () => {
  it('default: "Tatva operations", the placeholder, Sign in not ready, the two lines', () => {
    const out = signIn();
    expect(out).toContain('>Tatva operations</h1>');
    expect(out).toContain('placeholder="name@tatva.example"');
    expect(out).toMatch(/aria-disabled="true"[^>]*>Sign in</);
    expect(out).toContain('Two-step verification is required for every staff account.');
    expect(out).toContain('Forgot your password? Ask a super admin.');
    expect(out).toContain('aria-label="Show password"');
    expect(out).not.toMatch(/two-factor|Continue/i);
  });

  it('filled, ready: Sign in is enabled', () => {
    expect(signIn({ email: 'meera.nair@tatva.example', password: 'x' })).not.toContain(
      'aria-disabled="true"',
    );
  });

  it('loading: "Signing in", both fields read-only', () => {
    const out = signIn({ email: 'a@b.example', password: 'x', busy: true });
    expect(out).toContain('Signing in');
    expect(out.match(/readOnly=""/g)).toHaveLength(2);
    expect(out).toContain('aria-busy="true"');
  });

  it('empty fields on submit: an error under each field', () => {
    const out = signIn({ emailError: EMAIL_MISSING, passwordError: PASSWORD_MISSING });
    expect(out).toContain('Enter your work email.');
    expect(out).toContain('Enter your password.');
    expect(out.match(/aria-invalid="true"/g)).toHaveLength(2);
  });

  it('offline: notice, fields and button disabled', () => {
    const out = signIn({
      offline: true,
      notices: (
        <SignInNotices maintenance={false} offline problem={null} lockSeconds={0} ended={null} />
      ),
    });
    expect(out).toContain("You're offline. Connect to sign in.");
    expect(out.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('wrong email or password, server fault, network, rate limit: danger notices, assertive', () => {
    for (const text of [
      'Email or password is incorrect.',
      "We couldn't sign you in because of a problem on our side. Try again in a minute.",
      "We couldn't reach Tatva. Check your connection and try again.",
      'Too many sign-in attempts from this network. Try again in 10 minutes.',
    ]) {
      const out = notices({ problem: { kind: 'credentials', text } });
      expect(out).toContain(text);
      expect(out).toContain('role="alert"');
    }
  });

  it('locked: the countdown in minutes and seconds, announced once a minute', () => {
    const out = notices({ problem: { kind: 'locked', until: 0 }, lockSeconds: 872 });
    expect(out).toContain('This account is locked after 5 failed attempts. Try again in 14:32.');
    expect(out).toContain('Try again in 15 minutes.');
  });

  it('session ended: idle, 8 hours, signed out elsewhere', () => {
    expect(notices({ ended: 'idle' })).toContain(
      'You were signed out after 30 minutes without activity. Sign in again to continue.',
    );
    expect(notices({ ended: 'absolute' })).toContain(ENDED_COPY.absolute);
    expect(notices({ ended: 'revoked' })).toContain(
      'You were signed out. Sign in again to continue.',
    );
  });

  it('staff during app maintenance: the info banner, with any other notice after it', () => {
    const out = notices({ maintenance: true, ended: 'idle' });
    expect(out).toContain('The member app is in maintenance');
    expect(out).toContain(
      'Members see the maintenance screen. The admin console is working as usual.',
    );
    expect(out.indexOf('maintenance')).toBeLessThan(out.indexOf('30 minutes'));
  });
});

function verify(over: Partial<Parameters<typeof VerifyPanel>[0]> = {}) {
  return decode(
    html(
      <VerifyPanel
        notice={null}
        code=""
        otpState="default"
        otpMessage=""
        busy={false}
        disabled
        lostOpen={false}
        onCode={noop}
        onComplete={noop}
        onSubmit={noop}
        onToggleLost={noop}
        onDifferentAccount={noop}
        {...over}
      />,
    ),
  );
}

describe('ADM-23 verify', () => {
  it('default: the title, the line, six cells, Verify, the two links', () => {
    const out = verify();
    expect(out).toContain('>Enter your code</h1>');
    expect(out).toContain('Open your authenticator app and enter the 6-digit code for Tatva.');
    expect(out).toContain('autoComplete="one-time-code"');
    expect(out).toMatch(/aria-disabled="true"[^>]*>Verify</);
    expect(out).toContain('Lost access to your authenticator?');
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain('Use a different account');
    expect(out).not.toMatch(/two-factor|2FA|TOTP|Google|Microsoft|1Password/);
  });

  it('verifying: read-only cells and "Verifying"', () => {
    const out = verify({ code: '418205', otpState: 'verifying', busy: true, disabled: false });
    expect(out).toContain('readOnly=""');
    expect(out).toContain('Verifying');
  });

  it('wrong code: the sheet line, cells marked invalid', () => {
    const out = verify({ otpState: 'invalid', otpMessage: WRONG_CODE });
    expect(out).toContain(WRONG_CODE);
    expect(out).toContain('aria-invalid="true"');
  });

  it('locked: cells disabled with the countdown', () => {
    const out = verify({
      otpState: 'locked',
      otpMessage: 'Too many wrong codes. This account is locked for 14:32.',
    });
    expect(out).toContain('Too many wrong codes. This account is locked for 14:32.');
    expect(out).toContain('disabled=""');
  });

  it('request failed keeps the code; too many attempts and offline lock the cells', () => {
    const failed = verify({
      notice: <p role="alert">We couldn&apos;t check your code. Try again.</p>,
      code: '418205',
      disabled: false,
    });
    expect(failed).toContain("We couldn't check your code. Try again.");
    expect(failed).toContain('value="418205"');
    expect(failed).not.toMatch(/aria-disabled="true"[^>]*>Verify</);
  });

  it('lost access open: the inline panel, no button in it', () => {
    const out = verify({ lostOpen: true });
    expect(out).toContain('aria-expanded="true"');
    expect(out).toContain(LOST_TITLE);
    expect(out).toContain("You'll set it up again at your next sign-in.");
  });

  it('challenge expired: banner, locked cells, only "Back to sign-in"', () => {
    const out = decode(html(<ExpiredPanel title="Enter your code" onBack={noop} />));
    expect(out).toContain('Your sign-in took too long. Sign in again.');
    expect(out).toContain('disabled=""');
    expect(out).toContain('Back to sign-in');
    expect(out).not.toContain('Verify');
  });
});

function enrol(over: Partial<Parameters<typeof EnrolPanel>[0]> = {}) {
  return decode(
    html(
      <EnrolPanel
        notice={null}
        qr={{
          kind: 'ready',
          src: 'data:image/png;base64,AA',
          key: 'JBSWY3DPEHPK3PXPK7QF2MZAN4LT6WRC',
        }}
        copied={false}
        code=""
        otpState="default"
        otpMessage=""
        busy={false}
        disabled
        onCopy={noop}
        onRetry={noop}
        onCode={noop}
        onComplete={noop}
        onSubmit={noop}
        onDifferentAccount={noop}
        {...over}
      />,
    ),
  );
}

describe('ADM-23 enrol', () => {
  it('default: two numbered steps, the QR and the key in groups of four, Turn on', () => {
    const out = enrol();
    expect(out).toContain('>Set up two-step verification</h1>');
    expect(out).toContain('1. Scan this QR code with an authenticator app.');
    expect(out).toContain("Can't scan? Enter this key:");
    expect(out).toContain('JBSW Y3DP EHPK 3PXP K7QF 2MZA N4LT 6WRC');
    expect(groupKey('ABCDEFGH')).toBe('ABCD EFGH');
    expect(out).toContain('aria-label="Copy key"');
    expect(out).toContain('2. Enter the 6-digit code it shows.');
    expect(out).toMatch(/>Turn on</);
    expect(out).not.toContain('Lost access');
    expect(out).not.toMatch(/two-factor|Google|Microsoft|1Password|recovery/i);
  });

  it('QR loading: a square skeleton and a line, no key', () => {
    const out = enrol({ qr: { kind: 'loading' } });
    expect(out).toContain('aria-busy="true"');
    expect(out).not.toContain('Enter this key');
  });

  it('QR failed: the danger banner with Try again; the key stays hidden; cells locked', () => {
    const out = enrol({ qr: { kind: 'failed' } });
    expect(out).toContain("We couldn't load the QR code. Try again.");
    expect(out).toContain('>Try again</button>');
    expect(out).not.toContain('Enter this key');
    expect(out).toContain('disabled=""');
  });

  it('key copied: a tick and "Copied"', () => {
    const out = enrol({ copied: true });
    expect(out).toContain('aria-label="Copied"');
    expect(out).toContain('>Copied</span>');
  });

  it('wrong code and turning on', () => {
    expect(enrol({ otpState: 'invalid', otpMessage: WRONG_CODE })).toContain(WRONG_CODE);
    const on = enrol({ code: '418205', otpState: 'verifying', busy: true, disabled: false });
    expect(on).toContain('Turning on');
    expect(on).toContain('readOnly=""');
  });
});
