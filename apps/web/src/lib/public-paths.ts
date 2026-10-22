/**
 * A stable image address on the public host that re-checks visibility and re-signs per request
 * (D-P8-21, D-P8-114), so HTML and `og:image` never hold a private key or an expiring link.
 */
export function imagePath(fileId: string, variant: 'display' | 'thumb' = 'display'): string {
  return `/images/${fileId}/${variant}`;
}
