import type { Metadata } from 'next';
import { CanvasList } from '@/components/canvas/CanvasList';
import { readAppFeatures } from '@/lib/site-features';

export const metadata: Metadata = { title: { absolute: 'Canvas | Tatva' } };

/** G-13: the member's canvases (own and in their projects). */
export default async function CanvasListPage() {
  const flags = (await readAppFeatures())?.flags as
    Record<string, { state: string } | undefined> | undefined;
  return (
    <CanvasList
      templates={flags?.smc_templates?.state === 'on'}
      moodboard={flags?.mvx_moodboard_entry?.state === 'on'}
    />
  );
}
