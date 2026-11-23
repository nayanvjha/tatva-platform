import { SPATIAL_CALIBRATION_DEFAULT, type SpatialCalibrationSetting } from '@tatva/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * SI-008 (D-SI-16): the Spatial calibration console page. Super admin only; it shows whether the
 * index may be called a professional assessment (only when calibrated AND founder-approved), and
 * the nav lists it for Super admin alone.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/spatial',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error('notFound');
  },
}));
const adminGet = vi.fn<(path: string) => Promise<unknown>>();
vi.mock('@/lib/admin-api', () => ({ adminGet: (path: string) => adminGet(path) }));
const role = { current: 'super_admin' as 'ops' | 'support' | 'super_admin' };
vi.mock('@/lib/admin-session', () => ({
  requireStaff: () => Promise.resolve({ id: 's1', role: role.current }),
  signInAgain: vi.fn(),
}));

const { ToastProvider } = await import('@/components/ui/Toast');
const { navFor } = await import('@/components/admin/nav');
const { SpatialCalibrationControl } = await import('@/components/admin/SpatialCalibrationControl');
const { default: SpatialCalibrationPage } = await import('./(app)/spatial/page');

const html = (ui: ReactElement) =>
  renderToStaticMarkup(<ToastProvider>{ui}</ToastProvider>)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

beforeEach(() => {
  adminGet.mockReset();
  role.current = 'super_admin';
});

describe('Spatial calibration (SI-008)', () => {
  it('shows the estimate wording while uncalibrated', () => {
    const out = html(<SpatialCalibrationControl initial={SPATIAL_CALIBRATION_DEFAULT} />);
    expect(out).toContain('shown as an estimate, not a professional assessment');
  });

  it('allows the assessment wording only when calibrated and founder-approved', () => {
    const onlyCalibrated: SpatialCalibrationSetting = {
      ...SPATIAL_CALIBRATION_DEFAULT,
      calibrated: true,
      architectCount: 8,
      agreement: 0.82,
    };
    expect(html(<SpatialCalibrationControl initial={onlyCalibrated} />)).toContain(
      'not a professional assessment',
    );
    const both = { ...onlyCalibrated, founderApproved: true };
    expect(html(<SpatialCalibrationControl initial={both} />)).toContain(
      'may be called a professional assessment',
    );
  });

  it('the page reads the record for Super admin and 404s for other roles', async () => {
    adminGet.mockResolvedValue({ ok: true, data: SPATIAL_CALIBRATION_DEFAULT });
    const out = html(await SpatialCalibrationPage());
    expect(adminGet).toHaveBeenCalledWith('/spatial/calibration');
    expect(out).toContain('Spatial calibration');

    role.current = 'ops';
    await expect(SpatialCalibrationPage()).rejects.toThrow('notFound');
  });

  it('lists Spatial calibration in the nav for Super admin only', () => {
    const hrefs = (r: 'ops' | 'support' | 'super_admin') =>
      navFor(r).flatMap((g) => g.items.map((i) => i.href));
    expect(hrefs('super_admin')).toContain('/spatial');
    expect(hrefs('ops')).not.toContain('/spatial');
    expect(hrefs('support')).not.toContain('/spatial');
  });
});
