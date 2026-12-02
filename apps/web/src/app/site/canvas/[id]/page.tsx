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
  // G-14 and G-15: the interior tools, export, comments and sharing follow their own switches.
  const flags = (await readAppFeatures())?.flags as
    Record<string, { state: string } | undefined> | undefined;
  const on = (k: string) => flags?.[k]?.state === 'on';
  return (
    <CanvasEditor
      id={id}
      interior={on('canvas_interior_tools')}
      features={{
        export: on('canvas_export'),
        comments: on('canvas_comments'),
        sharing: on('canvas_sharing'),
        realtime: on('canvas_realtime'),
        boardBrief: on('board_brief'),
        roomImage: on('image_generate'),
        planThis: on('plan_studio'),
        revisionReasons: on('dataset_signals'),
      }}
    />
  );
}
