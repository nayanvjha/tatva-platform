import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ProjectOverview } from '@/components/member/ProjectOverview';

export const metadata: Metadata = { title: { absolute: 'Project | Tatva' } };

/** G-03: one home project (`GET /home-projects/{id}`): its designs, each opening the Plan Studio. */
export default async function MemberProject({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  return <ProjectOverview id={id} />;
}
