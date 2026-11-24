import { BrandMark } from '@tatva/icons/web';

/** The official wordmark as SVG (G-02, TD-52; packages/icons/brand). `tone` follows the surface. */
export function Wordmark({ width, tone = 'ink' }: { width: number; tone?: 'ink' | 'ivory' }) {
  return <BrandMark kind="wordmark" tone={tone} width={width} />;
}
