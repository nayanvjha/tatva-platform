'use client';

/*
 * AI3-14: RR-7 "Similar products" in the web Inspector, the same words as the phone's Design details.
 * Real, approved catalogue products that share the concept's style or a material
 * (`GET /workspace/projects/:id/concepts/:outputId/products`). Each says "Similar product", never
 * "this exact item", and shows no price. Nothing at all when the list is empty or the read fails.
 */

import type { ConceptSimilarProduct } from '@tatva/contracts';
import Link from 'next/link';
import { useEffect, useId, useState } from 'react';
import type { MemberResult } from '@/lib/member-api';
import { itemPath } from '@/components/products/paths';
import { readConceptProducts } from './workspace-client';
import styles from './workspace.module.css';

export const SIMILAR_COPY = {
  title: 'Similar products',
  label: 'Similar product',
  hint: "Real products from the Tatva catalogue that share this design's style or materials. The picture was made with Tatva AI, so it does not show these exact items.",
  by: 'by {brand}',
  style: 'Same style',
  material: 'Same material',
} as const;

export type SimilarLoader = (
  projectId: string,
  outputId: string,
  signal: AbortSignal,
) => Promise<MemberResult<{ products: ConceptSimilarProduct[] }>>;

const defaultLoad: SimilarLoader = (projectId, outputId, signal) =>
  readConceptProducts(projectId, outputId, { signal });

export function SimilarProducts({
  projectId,
  outputId,
  load = defaultLoad,
}: {
  projectId: string;
  outputId: string;
  load?: SimilarLoader;
}) {
  const headingId = useId();
  const [shown, setShown] = useState<{ key: string; items: ConceptSimilarProduct[] } | null>(null);
  const key = `${projectId}:${outputId}`;

  useEffect(() => {
    const ctl = new AbortController();
    void load(projectId, outputId, ctl.signal).then((r) => {
      if (ctl.signal.aborted) return;
      setShown({ key, items: r.ok ? r.data.products : [] });
    });
    return () => ctl.abort();
  }, [projectId, outputId, key, load]);

  const items = shown?.key === key ? shown.items : [];
  if (items.length === 0) return null;
  return (
    <section className={styles.section} aria-labelledby={headingId} data-similar="">
      <h3 id={headingId} className={styles.label}>
        {SIMILAR_COPY.title}
      </h3>
      <p className={styles.help}>{SIMILAR_COPY.hint}</p>
      <ul className={styles.spine}>
        {items.map((item) => {
          const card = item.product;
          const why = item.reasons
            .map((r) => (r === 'style' ? SIMILAR_COPY.style : SIMILAR_COPY.material))
            .join(', ');
          return (
            <li key={card.id} className={styles.row}>
              {card.cover ? (
                // A catalogue photo by its own address; never next/image (remote hosts vary).
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  className={styles.versionThumb}
                  src={card.cover.image.url}
                  alt={card.cover.image.alt}
                />
              ) : null}
              <span className={styles.spineText}>
                <span className={styles.badge}>{SIMILAR_COPY.label}</span>
                <Link href={itemPath(card.id)}>{card.name}</Link>
                <span className={styles.meta}>
                  {SIMILAR_COPY.by.replace('{brand}', card.brand)}
                  {why ? `. ${why}` : ''}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
