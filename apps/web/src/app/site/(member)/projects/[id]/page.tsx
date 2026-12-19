import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ProjectOverview } from '@/components/member/ProjectOverview';
import { SpineProject } from '@/components/member/SpineProject';
import { siteFeatures } from '@/lib/site-features';

export const metadata: Metadata = { title: { absolute: 'Project | Tatva' } };

/**
 * G-03: one home project (`GET /home-projects/{id}`): its designs, each opening the Plan Studio.
 * G-10: with `features.project_spine` on, the overview with assets, people and steps.
 */
export default async function MemberProject({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const f = await siteFeatures();
  return f.projectSpine ? (
    <SpineProject
      id={id}
      toPlan={f.canvasToPlan}
      uploadPlan={f.uploadPlan === true}
      journey={
        f.journey
          ? { ideas: f.ideas, collections: f.collections, canvas: f.canvas, plan: f.plan }
          : undefined
      }
    />
  ) : (
    <ProjectOverview id={id} />
  );
}
