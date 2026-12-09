import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { JobDecisions } from '@/components/member/JobDecisions';
import { siteFeatures } from '@/lib/site-features';

export const metadata: Metadata = { title: { absolute: 'Job | Tatva' } };

/**
 * MVP-T16: one job of a home project (a project record) and the homeowner's decisions on it, on the
 * web. Only with the project spine on (the jobs list that links here lives there).
 */
export default async function MemberJob({
  params,
}: {
  params: Promise<{ id: string; jobId: string }>;
}) {
  const { id, jobId } = await params;
  if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(jobId).success) notFound();
  if (!(await siteFeatures()).projectSpine) notFound();
  return <JobDecisions projectId={id} jobId={jobId} />;
}
