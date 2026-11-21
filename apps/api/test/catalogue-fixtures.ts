import type { Harness } from './harness';

/**
 * EC-004 (D-EC-05): products a test imported land in review, hidden from members. This fixture
 * gives them what the console would: an active, verified TEST supplier, a supplier-sheet source
 * and a current written-permission record, then approves every product still in review. Test
 * data only ("TEST FIXTURE" names); never a real supplier.
 */
export async function permitAndApproveImported(h: Harness): Promise<void> {
  const [sup] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_suppliers (slug, name, status, verified_at)
    VALUES ('test-fixture-supplier', 'TEST FIXTURE supplier', 'active', now())
    ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
    RETURNING id`;
  const [src] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_sources (kind, name, supplier_id)
    VALUES ('supplier_sheet', 'TEST FIXTURE sheet', ${sup!.id}) RETURNING id`;
  await h.db.sql`
    INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_on, evidence_ref,
      allow_display, allow_download, allow_transform, allow_commercial)
    VALUES (${src!.id}, 'TEST FIXTURE owner', '2026-01-01', 'TEST FIXTURE letter', true, false,
            false, true)`;
  await h.db.sql`
    UPDATE catalogue_products SET review_state = 'approved', source_id = ${src!.id},
           reviewed_at = now()
     WHERE review_state = 'in_review'`;
}
