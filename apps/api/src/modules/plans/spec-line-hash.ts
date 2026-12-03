import { createHash } from 'node:crypto';
import { canonicalJson, specLineSnapshot } from '@tatva/core';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../common/database/transaction';

type Runner = Pick<Tx, 'execute'>;

/**
 * Scenario 2 W3.02: the content hash of a specification line, as a sample is recorded and approved
 * against it. It covers the maker, the code (maker SKU, variant code or colour code), the variant,
 * the finish, the colour and the sheen (`@tatva/core` `specLineSnapshot`). Used by the samples
 * service (record, lock) and by the approvals service (approve), from the same SQL, so both agree.
 */
export interface LineFacts {
  id: string;
  plan_id: string;
  state: 'draft' | 'proposed' | 'locked';
  variant_id: string | null;
  finish_id: string | null;
  colour_id: string | null;
  sheen: string | null;
  maker: string | null;
  code: string | null;
  product: string;
}

export const lineHash = (l: Omit<LineFacts, 'plan_id' | 'state' | 'product'>) =>
  createHash('sha256')
    .update(
      canonicalJson(
        specLineSnapshot({
          line_id: l.id,
          variant_id: l.variant_id,
          finish_id: l.finish_id,
          colour_id: l.colour_id,
          maker: l.maker,
          code: l.code,
          sheen: l.sheen,
        }),
      ),
    )
    .digest('hex');

/** The line's facts for the hash, locked FOR UPDATE when `lock` (inside the caller's transaction). */
export async function lineFacts(
  tx: Runner,
  lineId: string,
  lock: boolean,
): Promise<LineFacts | null> {
  const [row] = (await tx.execute(sql`
    SELECT s.id, s.plan_id, s.state, s.variant_id, s.finish_id, s.colour_id, s.sheen,
           coalesce(vm.name, cm.name) AS maker,
           coalesce(v.maker_sku, v.code, c.code) AS code,
           coalesce(p.name || ', ' || v.label, f.label, c.name, 'the product') AS product
      FROM spec_items s
      LEFT JOIN catalogue_variants v ON v.id = s.variant_id
      LEFT JOIN catalogue_products p ON p.id = v.product_id
      LEFT JOIN catalogue_makers vm ON vm.id = p.maker_id
      LEFT JOIN catalogue_finishes f ON f.id = s.finish_id
      LEFT JOIN spec_colours c ON c.id = s.colour_id
      LEFT JOIN catalogue_makers cm ON cm.id = c.maker_id
     WHERE s.id = ${lineId}
     ${lock ? sql`FOR UPDATE OF s` : sql``}`)) as unknown as LineFacts[];
  return row ?? null;
}
