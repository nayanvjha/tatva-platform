import type { CatalogueEventKind } from '@tatva/contracts';
import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../common/database/transaction';

/** Today in India, as the database sees it (permission dates are calendar dates in India). */
export const TODAY_IN_INDIA = sql`(now() AT TIME ZONE 'Asia/Kolkata')::date`;

/**
 * EC-004 (D-EC-05): a permission counts when it is not revoked, has started, has not ended and
 * allows display. `perm` is the alias of a `catalogue_source_permissions` row.
 */
export function permissionCurrent(perm: string): SQL {
  const p = sql.raw(perm);
  return sql`(${p}.revoked_at IS NULL AND ${p}.allow_display AND ${p}.granted_on <= ${TODAY_IN_INDIA}
              AND (${p}.expires_on IS NULL OR ${p}.expires_on >= ${TODAY_IN_INDIA}))`;
}

/** Whether the source aliased `src` may supply products today: Tatva's own, or permission on file. */
export function sourcePermitted(src: string): SQL {
  const s = sql.raw(src);
  return sql`(${s}.kind = 'tatva_own' OR EXISTS (
                SELECT 1 FROM catalogue_source_permissions cp
                 WHERE cp.source_id = ${s}.id AND ${permissionCurrent('cp')}))`;
}

/**
 * EC-004 member visibility of the product aliased `prod` (spec 12.3 rules 1 and 3, D-EC-05):
 * approved, from an active source with a permission on file (or Tatva's own), and from an active
 * supplier when it names one. The maker and product status checks stay where they were.
 */
export function memberVisible(prod: string): SQL {
  const p = sql.raw(prod);
  return sql`(${p}.review_state = 'approved'
              AND EXISTS (SELECT 1 FROM catalogue_sources vs
                           WHERE vs.id = ${p}.source_id AND vs.status = 'active'
                             AND ${sourcePermitted('vs')})
              AND (${p}.supplier_id IS NULL OR EXISTS (
                     SELECT 1 FROM catalogue_suppliers vsu
                      WHERE vsu.id = ${p}.supplier_id AND vsu.status = 'active')))`;
}

/**
 * Appends one history entry and moves the product to its next version (versioned updates,
 * Prompt 004). Returns the new version. `bump: false` records at the current version (creation).
 */
export async function recordEvent(
  tx: Tx,
  e: {
    productId: string;
    kind: CatalogueEventKind;
    staffId: string | null;
    reason: string | null;
    changes?: Record<string, unknown>;
    bump?: boolean;
  },
): Promise<number> {
  const [row] = (await tx.execute(
    e.bump === false
      ? sql`SELECT version FROM catalogue_products WHERE id = ${e.productId}`
      : sql`UPDATE catalogue_products SET version = version + 1 WHERE id = ${e.productId}
            RETURNING version`,
  )) as unknown as { version: number }[];
  await tx.execute(sql`
    INSERT INTO catalogue_product_events (product_id, version, kind, staff_id, reason, changes)
    VALUES (${e.productId}, ${row!.version}, ${e.kind}, ${e.staffId},
            ${e.reason ? e.reason.slice(0, 500) : null}, ${JSON.stringify(e.changes ?? {})}::jsonb)`);
  return row!.version;
}

/**
 * EC-017 (D-EC-1707): whether the supplier aliased `su` can take "Ask the supplier" enquiries now:
 * active, with at least one live member who has signed in (someone can answer).
 */
export function takesEnquiriesSql(su: string): SQL {
  const s = sql.raw(su);
  return sql`(${s}.status = 'active' AND EXISTS (
                SELECT 1 FROM catalogue_supplier_members tm
                 WHERE tm.supplier_id = ${s}.id AND tm.status = 'active'))`;
}
