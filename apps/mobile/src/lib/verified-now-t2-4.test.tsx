import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { CommunityGate } from '@/components/community/CommunityGate';
import { MakerCard } from '@/components/ideas/MakerCard';
import type * as ApiModule from '@/lib/api';
import { resetCommunityStatus } from './community';
import { makerVerifiedNow } from './ideas';

// MVP-T2-4: the maker's verified line shows only while the professional is verified now, and a
// community screen reached directly leaves while the community switch is off.

type RequestOpts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const mockRedirect = jest.fn<void, [string]>();
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  Redirect: ({ href }: { href: string }) => {
    mockRedirect(href);
    return null;
  },
}));

const flush = () => act(async () => {});

describe('makerVerifiedNow (MVP-T2-4)', () => {
  it('needs a verified idea read and a profile that has not answered not found', () => {
    expect(makerVerifiedNow(true, 'loading', false)).toBe(true);
    expect(makerVerifiedNow(true, 'ready', false)).toBe(true);
    expect(makerVerifiedNow(true, 'failed', false)).toBe(true);
    // Verification lapsed after the idea loaded: the profile now answers not found.
    expect(makerVerifiedNow(true, 'not_found', false)).toBe(false);
    // An offline copy of the profile is never proof of verification now.
    expect(makerVerifiedNow(true, 'ready', true)).toBe(false);
    expect(makerVerifiedNow(undefined, 'ready', false)).toBe(false);
  });
});

describe('MakerCard verified line (MVP-T2-4)', () => {
  const card = (verified: boolean) =>
    render(
      <MakerCard
        name="Meera Shah"
        business={null}
        trade="Carpenter"
        sample={false}
        checks={null}
        verifiedAt={null}
        verified={verified}
        onProfile={() => undefined}
      />,
    );

  it('shows "Verified by Tatva" and says verified while the professional is verified now', () => {
    card(true);
    expect(screen.getByText('Verified by Tatva')).toBeTruthy();
    expect(screen.getByLabelText('Meera Shah, Carpenter, verified')).toBeTruthy();
  });

  it('shows no verified line and no verified word once verification has lapsed', () => {
    card(false);
    expect(screen.queryByText('Verified by Tatva')).toBeNull();
    expect(screen.getByLabelText('Meera Shah, Carpenter')).toBeTruthy();
  });
});

describe('CommunityGate (MVP-T2-4)', () => {
  beforeEach(() => {
    resetCommunityStatus();
    mockRequest.mockReset();
    mockRedirect.mockReset();
  });

  const gate = () =>
    render(
      <CommunityGate away="/account">
        <Text>Interests body</Text>
      </CommunityGate>,
    );

  it('sends a direct link back to Account while the community switch is off', async () => {
    mockRequest.mockResolvedValue({ enabled: false, foryou: false, web: false });
    gate();
    await flush();
    expect(mockRequest).toHaveBeenCalledWith('/community/status', expect.anything());
    expect(mockRedirect).toHaveBeenCalledWith('/account');
    expect(screen.queryByText('Interests body')).toBeNull();
  });

  it('shows the screen while the community switch is on', async () => {
    mockRequest.mockResolvedValue({ enabled: true, foryou: false, web: false });
    gate();
    await flush();
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(screen.getByText('Interests body')).toBeTruthy();
  });
});
