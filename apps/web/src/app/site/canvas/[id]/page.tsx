import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { CanvasEditor } from '@/components/canvas/CanvasEditor';

export const metadata: Metadata = { title: { absolute: 'Canvas | Tatva' } };

/** G-13: one Creative Canvas, full screen. */
export default async function CanvasPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  return <CanvasEditor id={id} />;
}
