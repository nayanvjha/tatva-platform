import type { Metadata } from 'next';
import { CanvasList } from '@/components/canvas/CanvasList';

export const metadata: Metadata = { title: { absolute: 'Canvas | Tatva' } };

/** G-13: the member's canvases (own and in their projects). */
export default function CanvasListPage() {
  return <CanvasList />;
}
