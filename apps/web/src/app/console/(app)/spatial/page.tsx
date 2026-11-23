import { SpatialCalibrationSetting } from '@tatva/contracts';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/admin/PageHeader';
import { SpatialCalibrationControl } from '@/components/admin/SpatialCalibrationControl';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';

export const metadata: Metadata = { title: 'Spatial calibration' };

/**
 * SI-A-01 Spatial calibration (SI-008, D-SI-16): `GET`/`PUT /admin/spatial/calibration`. Super admin
 * only; other roles never see the item and get a 404 here (the API checks too). Records whether the
 * Spatial Intelligence index is calibrated against architects and whether the founder has signed off;
 * only both together let the index be called a professional assessment.
 */
export default async function SpatialCalibrationPage() {
  const me = await requireStaff();
  if (me.role !== 'super_admin') notFound();
  const res = await adminGet('/spatial/calibration', SpatialCalibrationSetting);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  return (
    <>
      <PageHeader eyebrow="Spatial Intelligence" title="Spatial calibration" />
      {res.ok ? (
        <SpatialCalibrationControl initial={res.data} />
      ) : (
        <p role="alert">The calibration record could not be loaded. Try again.</p>
      )}
    </>
  );
}
