'use client';

import type { ProjectAsset, ProjectAssetKind } from '@tatva/contracts';
import { Icon } from '@tatva/icons/web';
import { SiteImage } from '@/components/images/SiteImage';
import { assetHref, assetMeta, KIND_ICON, KIND_LABEL, showsPicture } from '@/lib/project-spine';
import styles from './spine.module.css';

const SIZES = '(min-width: 1280px) 25vw, (min-width: 768px) 33vw, 50vw';

/**
 * G-10: project assets as cards. A public library or Collections picture is drawn through the
 * image route; private files (uploads, room versions, AI images) show their kind's icon until the
 * member image route exists. A card links only where something on the web can open it; there is
 * no "Open in Studio", "Send to Canvas" or "Animate" until G-12, G-13 and G-18 make them work.
 */
export function AssetCard({
  asset,
  onRemove,
}: {
  asset: ProjectAsset;
  onRemove?: (a: ProjectAsset) => void;
}) {
  const href = assetHref(asset);
  const picture = showsPicture(asset) ? (
    <SiteImage
      fileId={asset.file_id!}
      alt={asset.made_with_ai ? `Made with AI. ${asset.title}` : asset.title}
      ratio="landscape"
      sizes={SIZES}
    />
  ) : (
    <span className={styles.tile} aria-hidden="true">
      <Icon name={KIND_ICON[asset.kind]} size={32} />
    </span>
  );
  const body = (
    <>
      {picture}
      <span className={styles.title}>{asset.title}</span>
    </>
  );
  return (
    <article className={styles.card} data-testid="asset-card" data-kind={asset.kind}>
      {href ? (
        <a href={href} className={styles.cardLink}>
          {body}
        </a>
      ) : (
        <div className={styles.cardLink}>{body}</div>
      )}
      <ul className={styles.meta} aria-label="About this item">
        {assetMeta(asset).map((m) => (
          <li key={m}>{m === 'Made with AI' ? <><Icon name="ai" size={16} /> {m}</> : m}</li>
        ))}
      </ul>
      {onRemove ? (
        <button type="button" className={styles.chip} onClick={() => onRemove(asset)}>
          Remove from project
        </button>
      ) : null}
    </article>
  );
}

export function AssetGrid({
  assets,
  label,
  onRemove,
}: {
  assets: ProjectAsset[];
  label: string;
  onRemove?: (a: ProjectAsset) => void;
}) {
  return (
    <ul className={styles.grid} aria-label={label} data-testid="asset-grid">
      {assets.map((a) => (
        <li key={a.id}>
          <AssetCard asset={a} onRemove={onRemove} />
        </li>
      ))}
    </ul>
  );
}

/** Kind filter chips from the API's counts (a kind with nothing in it is absent). */
export function KindChips({
  counts,
  current,
  onPick,
}: {
  counts: Partial<Record<ProjectAssetKind, number>>;
  current: ProjectAssetKind | undefined;
  onPick: (k: ProjectAssetKind | undefined) => void;
}) {
  const kinds = (Object.keys(KIND_LABEL) as ProjectAssetKind[]).filter((k) => (counts[k] ?? 0) > 0);
  if (kinds.length < 2 && !current) return null;
  const total = Object.values(counts).reduce((a, n) => a + (n ?? 0), 0);
  return (
    <ul className={styles.chips} aria-label="Show">
      <li>
        <button type="button" className={styles.chip} aria-pressed={!current} onClick={() => onPick(undefined)}>
          All ({total})
        </button>
      </li>
      {kinds.map((k) => (
        <li key={k}>
          <button type="button" className={styles.chip} aria-pressed={current === k} onClick={() => onPick(k)}>
            {KIND_LABEL[k]} ({counts[k]})
          </button>
        </li>
      ))}
    </ul>
  );
}
