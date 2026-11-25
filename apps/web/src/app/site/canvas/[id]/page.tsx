import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { CanvasEditor } from '@/components/canvas/CanvasEditor';
import { readAppFeatures } from '@/lib/site-features';

export const metadata: Metadata = { title: { absolute: 'Canvas | Tatva' } };

/** G-13: one Creative Canvas, full screen. */
export default async function CanvasPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  // G-14: the interior tools (import sources, cards, presets, Present) follow their own switch.
  const flags = await readAppFeatures();
  const interior =
    (flags?.flags as Record<string, { state: string } | undefined> | undefined)
      ?.canvas_interior_tools?.state === 'on';
  return <CanvasEditor id={id} interior={interior} />;
}
