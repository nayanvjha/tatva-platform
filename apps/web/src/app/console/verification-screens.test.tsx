import type { AdminMe, AdminVerificationList, AdminVerificationRow } from '@tatva/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { caseFixture, documentFixture, readyCase } from '@/lib/verification-case.fixture';

// ADM-03 and ADM-24 screen tests (ST-ADM-03, ST-ADM-24): the server pages rendered with the
// admin read mocked, one test per designed state; the browser flows are in e2e/verification-*.

const state = vi.hoisted(() => {
  const s: { role: AdminMe['role']; read: unknown; reads: string[] } = {
    role: 'ops',
    read: null,
    reads: [],
  };
  return s;
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/verifications',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/lib/admin-session', () => ({
  requireStaff: () =>
    Promise.resolve({
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Priya Nair',
      email: 'priya@tatva.example',
      role: state.role,
      status: 'active',
      totp_enrolled: true,
      session_expires_at: '2099-01-01T00:00:00.000Z',
      idle_expires_at: '2099-01-01T00:00:00.000Z',
      active_grants: [],
    }),
  signInAgain: () => Promise.reject(new Error('SIGN_IN')),
}));
vi.mock('@/lib/admin-api', () => ({
  adminGet: (path: string) => {
    state.reads.push(path);
    return Promise.resolve(state.read);
  },
}));

const { default: VerificationsPage } = await import('./(app)/verifications/page');
const { default: VerificationsLoading } = await import('./(app)/verifications/loading');
const { default: VerificationCasePage } = await import('./(app)/verifications/[id]/page');
const { CaseMeta, ChecksSummary, PreviewContent, ProfileRegion } =
  await import('./(app)/verifications/[id]/CaseParts');
const { SessionEndedDialog } = await import('@/components/verification/SessionEnded');
const { ToastProvider } = await import('@/components/ui/Toast');
const { DocumentDecisionControl } =
  await import('@/components/verification/DocumentDecisionControl');
const { DocumentViewer } = await import('@/components/verification/DocumentViewer');

const html = (ui: ReactElement) =>
  renderToStaticMarkup(ui)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
const text = (out: string) =>
  out
    .replace(/<[^>]+>/g, ' | ')
    .replace(/(\s*\|\s*)+/g, ' | ')
    .trim()
    .replace(/^\| ?| ?\|$/g, '')
    .trim();

const HOUR = 3600;
function row(n: number, name: string, extra: Partial<AdminVerificationRow> = {}) {
  return {
    id: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`,
    kind: 'initial',
    status: 'pending',
    professional: {
      id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
      display_name: name,
      business_name: null,
      primary_category: { id: '00000000-0000-4000-8000-000000000200', name: 'Interior Designer' },
    },
    submitted_at: '2026-10-01T23:30:00Z',
    waiting_s: 31 * HOUR,
    sla_due_at: '2026-10-02T23:30:00Z',
    sla_breached: true,
    replaced_at: null,
    documents_count: 2,
    documents_scanning: 0,
    possible_duplicate: false,
    requires_coa: false,
    decided_at: null,
    decided_by_name: null,
    ...extra,
  } satisfies AdminVerificationRow;
}
const list = (items: AdminVerificationRow[], total = items.length): AdminVerificationList => ({
  items,
  counts: { pending: 5, needs_more: 3, past_24h: 1 },
  total,
  page: 1,
});
const PENDING = [
  row(1, 'Anil Verma Interiors'),
  row(2, 'Sharma Woodworks', {
    waiting_s: 6 * HOUR,
    sla_breached: false,
    replaced_at: '2026-10-03T00:30:00Z',
  }),
  row(3, 'Deepak Yadav', {
    waiting_s: 42 * 60,
    sla_breached: false,
    possible_duplicate: true,
    documents_scanning: 1,
    professional: {
      id: '00000000-0000-4000-8000-000000000103',
      display_name: 'Deepak Yadav',
      business_name: 'Gurugram Tile and Stone Works',
      primary_category: {
        id: '00000000-0000-4000-8000-000000000201',
        name: 'Tile and stone contractor',
      },
    },
  }),
];

async function queue(sp: Record<string, string> = {}) {
  return html(await VerificationsPage({ searchParams: Promise.resolve(sp) }));
}

beforeEach(() => {
  state.role = 'ops';
  state.read = { ok: true, data: list(PENDING) };
  state.reads = [];
});

describe('ST-ADM-03 Verification queue', () => {
  it('Pending, default: oldest first, counts, one pill per row, Kind, Possible duplicate, Open oldest', async () => {
    const out = await queue();
    const t = text(out);
    expect(state.reads).toEqual(['/verifications?status=pending&sort=waiting']);
    expect(out).toContain(
      '<caption class="visually-hidden">Verification cases, pending, oldest first</caption>',
    );
    expect(t).toContain('Waiting on us | Verifications | Open oldest');
    expect(out).toContain('aria-label="Pending, 5"');
    expect(out).toContain('aria-label="Needs more, 3"');
    expect(t).toContain('Verified | Rejected');
    expect(t).toContain('3 cases');
    expect(t).toContain(
      'Professional | Main category | Kind | Submitted | Waiting | 24-hour mark | Documents',
    );
    expect(t).toContain(
      'Anil Verma Interiors | 2 documents | Interior Designer | Initial | 2 Oct, 5:00 am | 31 h',
    );
    expect((t.match(/Past 24 h(?!ours)/g) ?? []).length).toBe(1);
    expect(t).toContain('Sharma Woodworks | 2 documents | Interior Designer | Re-review');
    expect(t).toContain(
      'Deepak Yadav | Possible duplicate | Gurugram Tile and Stone Works | 2 documents, 1 checking',
    );
    expect(t).toContain('42 min');
    expect(t).toContain('2, 1 checking');
    expect(out).toContain('href="/verifications/00000000-0000-4000-8000-000000000001"');
    expect(out).toContain('aria-sort="descending"');
    expect(t).toContain('1 to 3 of 3');
  });

  it('Needs more: the wait is on the professional, no late pill, no Open oldest', async () => {
    state.read = {
      ok: true,
      data: list([
        row(4, 'Ritu Malhotra Design', {
          status: 'needs_more',
          sla_breached: false,
          decided_at: '2026-09-30T10:40:00Z',
          decided_by_name: 'Meera Nair',
        }),
      ]),
    };
    const t = text(await queue({ status: 'needs_more' }));
    expect(state.reads[0]).toBe('/verifications?status=needs_more&sort=waiting');
    expect(t).toContain('Sent back | Waiting on professional | Documents');
    expect(t).toContain('30 Sep, 4:10 pm');
    expect(t).not.toMatch(/Past 24 h(?!ours)/);
    expect(t).not.toContain('Open oldest');
    expect(t).toContain('Sent back Wed 30 Sep 2026, 4:10 pm');
  });

  it('Verified and Rejected: decided, by whom, the status pill; newest first, no sort', async () => {
    state.read = {
      ok: true,
      data: list([
        row(5, 'Meera Krishnan Design Studio', {
          status: 'verified',
          decided_at: '2026-10-02T12:50:00Z',
          decided_by_name: 'Meera Nair',
        }),
      ]),
    };
    const out = await queue({ status: 'verified' });
    expect(state.reads[0]).toBe('/verifications?status=verified');
    expect(out).toContain('Verification cases, verified, newest first');
    const t = text(out);
    expect(t).toContain('Decided | Decided by | Status');
    expect(t).toContain('2 Oct, 6:20 pm | Meera Nair | Verified');
    expect(out).not.toContain('aria-sort');
    state.read = {
      ok: true,
      data: list([
        row(6, 'Decor Point Gurugram', {
          status: 'rejected',
          decided_at: '2026-09-29T07:00:00Z',
          decided_by_name: 'Kabir Sethi',
        }),
      ]),
    };
    expect(text(await queue({ status: 'rejected' }))).toContain('Kabir Sethi | Rejected');
  });

  it('Search active and no match; filtered empty; Clear filters', async () => {
    state.read = { ok: true, data: list([PENDING[0]!]) };
    let t = text(await queue({ q: 'anil' }));
    expect(state.reads[0]).toBe('/verifications?status=pending&q=anil&sort=waiting');
    expect(t).toContain('1 case');
    expect(t).toContain('Clear filters');
    state.read = { ok: true, data: list([]) };
    t = text(await queue({ q: 'kanika b' }));
    expect(t).toContain(
      "No case matches 'kanika b' | Check the spelling or clear the search. | Clear filters",
    );
    expect(t).toContain('0 cases');
    expect(t).not.toContain('Open oldest');
    t = text(await queue({ kind: 're_review', late: '1' }));
    expect(state.reads.at(-1)).toBe(
      '/verifications?status=pending&kind=re_review&past_24h=true&sort=waiting',
    );
    expect(t).toContain('No results for these filters | Clear filters');
  });

  it('Pending cleared, Needs more empty, decided tabs empty', async () => {
    state.read = { ok: true, data: list([]) };
    expect(text(await queue())).toContain(
      'No verifications waiting. | New submissions appear here. | Back to Today',
    );
    const more = await queue({ status: 'needs_more' });
    expect(text(more)).toContain('No cases are waiting on a professional.');
    expect(more).toContain('Verification cases, needs more</caption>');
    const decided = await queue({ status: 'verified' });
    expect(text(decided)).toContain('No decided cases yet.');
    expect(decided).toContain('Verification cases, verified</caption>');
  });

  it('Error, nothing loaded: tabs and filters stay, Try again keeps them', async () => {
    state.read = { ok: false, status: 503 };
    const out = await queue({ kind: 'initial' });
    const t = text(out);
    expect(t).toContain(
      "We couldn't load the queue. | Try again. Your tab and filters are kept. | Try again",
    );
    expect(out).toContain('href="/verifications?kind=initial"');
    expect(out).toContain('role="alert"');
    expect(t).toContain('Pending | Needs more | Verified | Rejected');
  });

  it('Long names and paging: 50 per page with the range and Next', async () => {
    const rows = Array.from({ length: 50 }, (_, i) => row(i + 10, `Professional ${i + 1}`));
    rows[0] = row(
      9,
      'Gurugram Heritage Stone, Marble and Granite Flooring Works, Sohna Road and New Gurugram',
    );
    state.read = { ok: true, data: list(rows, 68) };
    const out = await queue();
    expect(text(out)).toContain('68 cases');
    expect(text(out)).toContain('1 to 50 of 68');
    expect(out).toContain('href="/verifications?page=2"');
  });

  it('Support, forbidden: the page and no case data requested', async () => {
    state.role = 'support';
    const t = text(await queue());
    expect(t).toContain(
      'Verifications require the Ops role. | Your role does not include verification. No case data was requested. | Back to Today',
    );
    expect(state.reads).toEqual([]);
  });

  it('Loading: five skeleton rows under the real headers and tabs', () => {
    const out = html(<VerificationsLoading />);
    expect(out).toContain('Loading verifications');
    expect(out).toContain('Verification cases, pending, oldest first, loading');
    expect((out.match(/<tr aria-hidden="true">/g) ?? []).length).toBe(5);
    expect(text(out)).toContain('Pending | Needs more | Verified | Rejected');
  });

  it('Session ended: one action, the return promise', () => {
    const t = text(
      html(
        <SessionEndedDialog
          href="/login?ended=idle&next=%2Fverifications"
          body="Your session ended. You will return to this tab with the same filters."
        />,
      ),
    );
    expect(t).toBe(
      'Sign in again to continue | Your session ended. You will return to this tab with the same filters. | Sign in',
    );
  });
});

describe('ST-ADM-24 Verification case', () => {
  it('Access reason: no case data is rendered or requested before the reason', async () => {
    const out = html(
      <ToastProvider>
        {await VerificationCasePage({ params: Promise.resolve({ id: caseFixture().id }) })}
      </ToastProvider>,
    );
    expect(text(out)).toContain('Waiting on us / | Verifications | Verification case');
    expect(out).not.toContain('Studio Kanika Bhalla');
    expect(out).toContain('aria-busy="true"');
    expect(state.reads).toEqual([]);
  });

  it('Support, forbidden', async () => {
    state.role = 'support';
    const t = text(
      html(await VerificationCasePage({ params: Promise.resolve({ id: caseFixture().id }) })),
    );
    expect(t).toContain(
      'Verification cases require the Ops role. | Your role does not include verification. No case data was requested.',
    );
  });

  it('Not available for a malformed id', async () => {
    await expect(VerificationCasePage({ params: Promise.resolve({ id: 'nope' }) })).rejects.toThrow(
      'NOT_FOUND',
    );
  });

  it('Case header, on time and late', () => {
    const now = Date.parse('2026-10-03T06:30:00Z');
    expect(text(html(<CaseMeta c={caseFixture()} now={now} />))).toBe(
      'Pending | Architect · Initial · submitted Fri 2 Oct 2026, 5:00 pm · waiting 19 h',
    );
    expect(text(html(<CaseMeta c={caseFixture({ sla_breached: true })} now={now} />))).toMatch(
      /^Past 24 h \| Architect/,
    );
  });

  it('Profile: facts, preview link, previous decisions; the 1024 strip; re-review comparison', () => {
    const t = text(
      html(
        <ProfileRegion c={caseFixture()} open={false} onToggle={() => {}} onPreview={() => {}} />,
      ),
    );
    expect(t).toContain(
      'Architect · Sushant Lok, DLF Phase 2, Golf Course Road · 12 years · GSTIN ending 01Z5 · COA CA/2014/63317 | Show profile details',
    );
    expect(t).toContain('Profile | Display name | Studio Kanika Bhalla | Business name');
    expect(t).toContain(
      'COA registration number | CA/2014/63317 | Portfolio | 2 published projects | Preview public profile | Previous decisions | No earlier decisions.',
    );
    const re = text(
      html(
        <ProfileRegion
          c={caseFixture({
            kind: 're_review',
            proposed_change: {
              field: 'business_name',
              from: 'Qureshi Electricals',
              to: 'Qureshi Electric Works',
            },
          })}
          open
          onToggle={() => {}}
          onPreview={() => {}}
        />,
      ),
    );
    expect(re).toContain(
      'Changed detail under re-review | Business name, public now | Qureshi Electricals | Business name, proposed | Qureshi Electric Works',
    );
  });

  it('Stacked: the checks summary', () => {
    const t = text(html(<ChecksSummary c={caseFixture()} />));
    expect(t).toContain(
      'Checks summary | Photo ID | Accepted | Business proof: GST certificate | Pending',
    );
    expect(t).toContain(
      'References | 1 of 2 confirmed | Council of Architecture | Check not recorded',
    );
  });

  it('Public profile preview: not live, no Verified mark, the published projects', () => {
    const t = text(html(<PreviewContent c={caseFixture()} reason="Verification review" />));
    expect(t).toContain(
      'A preview, not a live page. An unverified professional has no public page.',
    );
    expect(t).toContain(
      'Architect · Sushant Lok, Gurugram | Studio Kanika Bhalla | The Verified mark is added only when you verify this case.',
    );
    expect(t).toContain(
      'Published projects (2) | Courtyard villa, Sector 56 | 2 photos | Builder floor, Sushant Lok | 1 photo',
    );
    const none = text(
      html(
        <PreviewContent
          c={caseFixture({
            preview: { headline: null, bio: null, cover_file_id: null, projects: [] },
          })}
          reason={null}
        />,
      ),
    );
    expect(none).toContain('Published projects (0) | No published projects yet.');
  });

  it('Colleague decided first: the control is read-only and says so', () => {
    const t = text(
      html(
        <DocumentDecisionControl
          name="Business proof: GST certificate"
          docType="gst_certificate"
          fileState="ready"
          readOnly
          onSave={() => Promise.resolve('')}
        />,
      ),
    );
    expect(t).toContain('Read-only. Reload to see the decision.');
    expect(t).not.toContain('Save');
  });

  it('Decided, read-only: nothing selected, opening is still a recorded read', () => {
    const t = text(
      html(
        <DocumentViewer
          document={null}
          state="none"
          position={{ index: 0, total: 2 }}
          onPrevious={() => {}}
          onNext={() => {}}
          idleNotice="Opening a document on a decided case is still a recorded read."
        />,
      ),
    );
    expect(t).toContain('Documents | 0 of 2');
    expect(t).toContain('Select a document to view it.');
    expect(t).toContain('Opening a document on a decided case is still a recorded read.');
  });

  it('fixtures stay valid against the contract', async () => {
    const { AdminVerificationCase } = await import('@tatva/contracts');
    expect(AdminVerificationCase.safeParse(caseFixture()).success).toBe(true);
    expect(AdminVerificationCase.safeParse(readyCase()).success).toBe(true);
    expect(documentFixture().doc_type).toBe('gst_certificate');
  });
});
