import { AdminCatalogueFinishList, type AdminCatalogueFinish } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable, loadFailed, type Column } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { CATALOGUE_FINISHES_PATH, CATALOGUE_PATH } from '@/lib/catalogue-model';
import styles from '../catalogue.module.css';

export const metadata: Metadata = { title: 'Finishes' };

/** "600 x 600 mm" or "Colour only" (no tile size recorded). */
const tile = (f: AdminCatalogueFinish) =>
  f.tile_width_mm && f.tile_height_mm
    ? `${f.tile_width_mm} x ${f.tile_height_mm} mm`
    : 'Colour only';

/** The licence state of a finish's maps, in words (the licence stays in this console only). */
function licenceState(f: AdminCatalogueFinish): string {
  if (f.maps.length === 0) return 'No texture';
  const off = f.maps.filter((m) => !m.live).length;
  const types = [...new Set(f.maps.map((m) => m.licence_type))].join(', ');
  return off
    ? `${off} map(s) hidden: licence ended or file not clean (${types})`
    : `Live (${types})`;
}

/**
 * DS-033 task 13 (BF-092): the finish list with surfaces, tile size, maps present and the licence
 * state. Maps are attached through the API under an existing licence (deviation D-DS-306: no
 * upload widget on this screen yet). Swatches are drawn from data as SVG fills.
 */
export default async function FinishesPage() {
  await requireStaff();
  const res = await adminGet('/studio/catalogue/finishes', AdminCatalogueFinishList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const rows = res.ok ? res.data.data : [];
  const columns: Column<AdminCatalogueFinish>[] = [
    {
      key: 'label',
      label: 'Finish',
      wrap: true,
      render: (f) => (
        <>
          <svg className={styles.swatch} width="16" height="16" aria-hidden="true">
            <rect width="16" height="16" fill={f.swatch_hex} />
          </svg>
          {f.label}
        </>
      ),
    },
    { key: 'family', label: 'Family', render: (f) => f.family },
    { key: 'surfaces', label: 'Surfaces', render: (f) => f.surfaces.join(', ') },
    { key: 'tile', label: 'Tile size', render: tile },
    {
      key: 'maps',
      label: 'Maps',
      render: (f) =>
        f.maps.length ? f.maps.map((m) => m.map.replace(/_/g, ' ')).join(', ') : 'None',
    },
    { key: 'licence', label: 'Licence', wrap: true, render: licenceState },
    {
      key: 'kind',
      label: 'Kind',
      render: (f) => (f.verification === 'demo_template' ? 'Demo finish' : "Maker's finish"),
    },
  ];
  return (
    <>
      <PageHeader
        eyebrow="Platform / Studio / Catalogue"
        title="Finishes"
        description={<Link href={CATALOGUE_PATH}>Back to the catalogue</Link>}
      />
      <DataTable
        caption="Finishes"
        columns={columns}
        rows={rows}
        rowKey={(f) => f.id}
        state={res.ok ? 'ready' : 'error'}
        resultCount={res.ok ? `${rows.length} finishes` : null}
        empty={{ kind: 'filtered', title: 'No finishes yet.' }}
        error={loadFailed("We couldn't load the finishes.", CATALOGUE_FINISHES_PATH)}
      />
    </>
  );
}
