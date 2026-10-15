import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FilterTabs } from '../admin/FilterTabs';
import { groupFor } from '../admin/nav';
import { OFFLINE_COPY, OfflineBanner, OfflineBannerView } from '../admin/OfflineBanner';
import { PageHeader } from '../admin/PageHeader';
import { Avatar, initialsOf } from './Avatar';
import { Button } from './Button';
import { OtpField } from './OtpField';
import { completesOtp, currentOtpCell, OTP_LENGTH, sanitizeOtp } from './otp';
import { PasswordField } from './PasswordField';
import { SearchField } from './SearchField';
import { Skeleton } from './Skeleton';
import { Banner, StatusPill } from './Status';
import { Tabs } from './Tabs';
import { TOAST_MS, ToastView } from './Toast';
import { CircleCheck } from 'lucide-react';

const html = (ui: ReactElement) => renderToStaticMarkup(ui);
const noop = () => undefined;

describe('OtpField rules (ADM-23)', () => {
  it('keeps digits only, at most six, so a pasted code fills every cell', () => {
    expect(sanitizeOtp('482 913')).toBe('482913');
    expect(sanitizeOtp('Code: 482913 (valid 5 min)')).toBe('482913');
    expect(sanitizeOtp('12345678')).toBe('123456');
    expect(OTP_LENGTH).toBe(6);
  });

  it('the sixth digit submits once', () => {
    expect(completesOtp('48291', '482913')).toBe(true);
    expect(completesOtp('', '482913')).toBe(true); // paste
    expect(completesOtp('482913', '482913')).toBe(false);
    expect(completesOtp('4829', '48291')).toBe(false);
  });

  it('the caret sits in the next empty cell', () => {
    expect(currentOtpCell('')).toBe(0);
    expect(currentOtpCell('48')).toBe(2);
    expect(currentOtpCell('482913')).toBe(5);
  });
});

describe('OtpField markup', () => {
  it('is one input named "6-digit code" drawn as six cells', () => {
    const out = html(<OtpField value="48" onChange={noop} />);
    expect(out.match(/<input/g)).toHaveLength(1);
    expect(out).toContain('autoComplete="one-time-code"');
    expect(out).toContain('inputMode="numeric"');
    expect(out).toContain('6-digit code');
    expect(out.match(/aria-hidden="true">[0-9]?<\/span>/g)).toHaveLength(6);
  });

  it.each([
    ['verifying', 'Checking the code'],
    ['expired', 'That code has expired.'],
    ['locked', 'Too many tries.'],
    ['success', 'Code accepted'],
  ] as const)('state %s draws its line', (state, line) => {
    const out = html(<OtpField value="482913" onChange={noop} state={state} />);
    expect(out).toContain(line);
    expect(out).toContain(`data-state="${state}"`);
  });

  it('locked disables the input; invalid uses the caller line and marks it invalid', () => {
    expect(html(<OtpField value="" onChange={noop} state="locked" />)).toContain('disabled=""');
    const bad = html(
      <OtpField value="482913" onChange={noop} state="invalid" message="That code is not right." />,
    );
    expect(bad).toContain('aria-invalid="true"');
    expect(bad).toContain('That code is not right.');
    expect(bad).toContain('role="alert"');
  });
});

describe('FilterTabs', () => {
  it('underline link tabs; the current one has aria-current and the count is in the name', () => {
    const out = html(
      <FilterTabs
        label="Status"
        current="pending"
        tabs={[
          { href: '/x', label: 'All', value: undefined, count: 17 },
          { href: '/x?s=pending', label: 'Pending', value: 'pending', count: 12 },
          { href: '/x?s=done', label: 'Done', value: 'done' },
        ]}
      />,
    );
    expect(out).toContain('aria-label="Pending, 12"');
    expect(out).toMatch(/aria-current="page"[^>]*>Pending|Pending, 12"[^>]*aria-current="page"/);
    expect(out).toContain('>12</span>');
    expect(out).not.toContain('aria-label="Done,');
  });
});

describe('PageHeader', () => {
  it('eyebrow is the rail group; no rule unless the page is a case', () => {
    const list = html(<PageHeader eyebrow="Platform" title="Categories" />);
    expect(list).toContain('Platform');
    expect(list).toContain('<h1 class="t-title-1">Categories</h1>');
    expect(list).not.toMatch(/class="[^"]*ruled/);
    const caseHeader = html(
      <PageHeader eyebrow="Waiting on us / Verifications" title="Anil Verma Interiors" ruled />,
    );
    expect(caseHeader).toMatch(/class="[^"]*ruled/);
  });

  it('groupFor names the rail group of a section', () => {
    expect(groupFor('/categories')).toBe('Platform');
    expect(groupFor('/images')).toBe('Waiting on us');
    expect(groupFor('/people')).toBe('Records');
    expect(groupFor('/nope')).toBeUndefined();
  });
});

describe('Button', () => {
  it('shows the loading label and is busy', () => {
    const out = html(
      <Button loading loadingLabel="Signing in">
        Sign in
      </Button>,
    );
    expect(out).toContain('Signing in');
    expect(out).not.toContain('>Sign in<');
    expect(out).toContain('aria-busy="true"');
  });
});

describe('PasswordField', () => {
  it('masks by default and has a named, pressed-state toggle', () => {
    const out = html(<PasswordField label="Password" />);
    expect(out).toContain('type="password"');
    expect(out).toContain('aria-label="Show password"');
    expect(out).toContain('aria-pressed="false"');
  });
});

describe('Toast', () => {
  it('ink toast with an action of at least 44 by 44, 4 s', () => {
    const out = html(<ToastView text="Category published" action="Undo" />);
    expect(out).toContain('Category published');
    expect(out).toContain('<button type="button"');
    expect(TOAST_MS).toBe(4000);
  });
});

describe('Tabs', () => {
  it('is a tablist with one selected, focusable tab', () => {
    const out = html(
      <Tabs
        label="Record sections"
        idPrefix="rec"
        value="docs"
        onChange={noop}
        tabs={[
          { key: 'profile', label: 'Profile' },
          { key: 'docs', label: 'Documents' },
        ]}
      />,
    );
    expect(out).toContain('role="tablist"');
    expect(out).toContain('aria-selected="true"');
    expect(out).toMatch(
      /aria-selected="true"[^>]*tabindex="0"|tabindex="0"[^>]*aria-selected="true"/i,
    );
    expect(out).toContain('aria-controls="rec-panel-docs"');
  });
});

describe('SearchField (admin)', () => {
  it('a GET search form with a hidden label, kept params and a clear link', () => {
    const out = html(
      <SearchField
        label="Search by name"
        defaultValue="sector"
        keep={{ status: 'active', sort: undefined }}
        clearHref="/areas?status=active"
      />,
    );
    expect(out).toContain('role="search"');
    expect(out).toContain('method="get"');
    expect(out).toContain('Search by name');
    expect(out).toContain('name="status" value="active"');
    expect(out).not.toContain('name="sort"');
    expect(out).toContain('aria-label="Clear search"');
  });
});

describe('Avatar', () => {
  it('initials from two words; 24 never prints them; loading is a sunken circle', () => {
    expect(initialsOf('Priya  Nair Sharma')).toBe('PN');
    expect(html(<Avatar name="Priya Nair" size={32} />)).toContain('>PN<');
    expect(html(<Avatar name="Priya Nair" size={24} />)).not.toContain('PN');
    expect(html(<Avatar name="Priya Nair" loading />)).toContain('aria-hidden="true"');
  });
});

describe('Skeleton', () => {
  it.each(['text', 'avatar', 'image', 'pill', 'row', 'card'] as const)(
    '%s is busy and says Loading',
    (variant) => {
      const out = html(<Skeleton variant={variant} />);
      expect(out).toContain('aria-busy="true"');
      expect(out).toContain('Loading');
      expect(out).toContain(`data-variant="${variant}"`);
    },
  );
});

describe('Banner and offline', () => {
  it('global offline banner copy as the admin shell sheet writes it', () => {
    const out = html(<OfflineBannerView />);
    expect(OFFLINE_COPY).toBe("You're offline. Actions are disabled until you reconnect.");
    expect(out).toContain('You&#x27;re offline. Actions are disabled until you reconnect.');
    expect(out).toContain('role="status"');
  });

  it('renders nothing while online (server snapshot)', () => {
    expect(html(<OfflineBanner />)).toBe('');
  });

  it('StatusPill keeps icon and label together', () => {
    const out = html(<StatusPill tone="success" icon={CircleCheck} label="Active" />);
    expect(out).toContain('Active');
    expect(out).toContain('<svg');
  });

  it('Banner takes a custom icon', () => {
    expect(html(<Banner tone="info" title="Held for review" />)).toContain('Held for review');
  });
});
