'use client';

import type { ProjectAsset, ProjectAssetKind } from '@tatva/contracts';
import { Icon } from '@tatva/icons/web';
import { ImageFrame } from '@tatva/ui-web';
import { SiteImage } from '@/components/images/SiteImage';
import {
  assetHref,
  assetMeta,
  canBeCover,
  KIND_ICON,
  KIND_LABEL,
  memberImageSrc,
  showsMemberPicture,
  showsPicture,
} from '@/lib/project-spine';
import styles from './spine.module.css';

const SIZES = '(min-width: 1280px) 25vw, (min-width: 768px) 33vw, 50vw';

/**
 * G-10: project assets as cards. A public library or Collections picture is drawn through the
 * image route; a private file (upload, room version, AI image) through the project's signed read,
 * which answers only someone on the project (the kind's icon shows when it cannot be drawn). A
 * card links only where something on the web can open it; there is no "Open in Studio", "Send to
 * Canvas" or "Animate" until G-12, G-13 and G-18 make them work. Owners and editors may make a
 * picture the project's cover.
 */
export function AssetCard({
  asset,
  onRemove,
  onMakeCover,
  isCover = false,
}: {
  asset: ProjectAsset;
  onRemove?: (a: ProjectAsset) => void;
  onMakeCover?: (a: ProjectAsset) => void;
  isCover?: boolean;
}) {
  const href = assetHref(asset);
  const alt = asset.made_with_ai ? `Made with Tatva AI. ${asset.title}` : asset.title;
  const picture = showsPicture(asset) ? (
    <SiteImage fileId={asset.file_id!} alt={alt} ratio="landscape" sizes={SIZES} />
  ) : showsMemberPicture(asset) ? (
    <ImageFrame
      src={memberImageSrc(asset, 'display')}
      srcSet={`${memberImageSrc(asset, 'thumb')} 640w, ${memberImageSrc(asset, 'display')} 2048w`}
      sizes={SIZES}
      alt={alt}
      ratio="landscape"
      missingIcon={<Icon name={KIND_ICON[asset.kind]} size={24} />}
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
          <li key={m}>
            {m === 'Made with Tatva AI' ? (
              <>
                <Icon name="ai" size={16} /> {m}
              </>
            ) : (
              m
            )}
          </li>
        ))}
      </ul>
      {isCover ? <span className={styles.muted}>Project cover</span> : null}
      {onMakeCover && !isCover && canBeCover(asset) ? (
        <button type="button" className={styles.chip} onClick={() => onMakeCover(asset)}>
          Make cover
        </button>
      ) : null}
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
  onMakeCover,
  coverFileId = null,
}: {
  assets: ProjectAsset[];
  label: string;
  onRemove?: (a: ProjectAsset) => void;
  onMakeCover?: (a: ProjectAsset) => void;
  coverFileId?: string | null;
}) {
  return (
    <ul className={styles.grid} aria-label={label} data-testid="asset-grid">
      {assets.map((a) => (
        <li key={a.id}>
          <AssetCard
            asset={a}
            onRemove={onRemove}
            onMakeCover={onMakeCover}
            isCover={coverFileId !== null && a.file_id === coverFileId}
          />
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
        <button
          type="button"
          className={styles.chip}
          aria-pressed={!current}
          onClick={() => onPick(undefined)}
        >
          All ({total})
        </button>
      </li>
      {kinds.map((k) => (
        <li key={k}>
          <button
            type="button"
            className={styles.chip}
            aria-pressed={current === k}
            onClick={() => onPick(k)}
          >
            {KIND_LABEL[k]} ({counts[k]})
          </button>
        </li>
      ))}
    </ul>
  );
}
