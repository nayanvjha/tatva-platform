/**
 * G-03 task 12: the responsive candidates for one public image (`files` row) through the stable
 * re-signing route `/images/{fileId}/{variant}` (D-P8-21). `thumb` (640 px long edge) and
 * `display` (up to 2048 px) exist for every clean image (J-12); the WebP tile rungs `w400` and
 * `w800` (MB-2) only for files processed since MB-2, so they are added only when the caller knows
 * they exist. A variant that is missing answers 404 and the frame shows its missing state.
 */
export type SiteImageVariant = 'thumb' | 'display' | 'w400' | 'w800';

const WIDTH: Record<SiteImageVariant, number> = { w400: 400, thumb: 640, w800: 800, display: 2048 };

export function siteImageSrc(fileId: string, variant: SiteImageVariant = 'display'): string {
  return `/images/${fileId}/${variant}`;
}

export function siteImageSrcSet(fileId: string, rungs: readonly ('w400' | 'w800')[] = []): string {
  const variants: SiteImageVariant[] = [
    ...new Set<SiteImageVariant>([...rungs, 'thumb', 'display']),
  ];
  return variants
    .sort((a, b) => WIDTH[a] - WIDTH[b])
    .map((v) => `${siteImageSrc(fileId, v)} ${WIDTH[v]}w`)
    .join(', ');
}

/** Common `sizes` for the public grids. */
export const SIZES = {
  full: '(min-width: 1280px) 1200px, 100vw',
  half: '(min-width: 768px) 50vw, 100vw',
  third: '(min-width: 1024px) 33vw, (min-width: 768px) 50vw, 100vw',
} as const;
