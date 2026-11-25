import { Icon } from '@tatva/icons/web';
import { ImageFrame } from '@tatva/ui-web';
import type { RatioName } from '@tatva/ui-web/types';
import { siteImageSrc, siteImageSrcSet } from './site-image';

/**
 * G-03 task 12: one responsive public image on the G-01 `ImageFrame` (ratio box, focal crop,
 * missing state). It emits `srcset` and `sizes` from the stored variants through
 * `/images/{fileId}/{variant}`; lazy below the fold, eager with `fetchpriority="high"` for the
 * first hero (`priority`). Only for public `files` rows: a member's private images keep their own
 * signed routes.
 */
export function SiteImage({
  fileId,
  alt,
  ratio,
  ratioMd,
  ratioLg,
  sizes,
  priority = false,
  rungs,
  focal,
  className,
}: {
  fileId: string;
  alt: string;
  ratio: RatioName;
  /** G-07: the ratio from 768 px and from 1024 px (G-01 ratio tokens). */
  ratioMd?: RatioName;
  ratioLg?: RatioName;
  sizes: string;
  priority?: boolean;
  /** WebP rungs the caller knows exist for this file (MB-2). */
  rungs?: readonly ('w400' | 'w800')[];
  focal?: { x: number; y: number };
  className?: string;
}) {
  return (
    <ImageFrame
      src={siteImageSrc(fileId, 'display')}
      srcSet={siteImageSrcSet(fileId, rungs)}
      sizes={sizes}
      alt={alt}
      ratio={ratio}
      ratioMd={ratioMd}
      ratioLg={ratioLg}
      priority={priority}
      focal={focal}
      className={className}
      missingIcon={<Icon name="image-missing" size={24} />}
    />
  );
}
