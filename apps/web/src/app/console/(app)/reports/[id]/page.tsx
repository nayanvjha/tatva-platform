import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { param } from '@/lib/admin-list';
import { requireStaff } from '@/lib/admin-session';
import { ReportCase } from './ReportCase';

export const metadata: Metadata = { title: 'Report case' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ADM-26 Report case (P14.4-6). Read in the browser after the access reason, so the reason
 * travels in `X-Access-Reason` and the read is audited with it (08 §4.6.2). `t=message` (set by
 * the queue row) picks the conversation wording of the reason dialog; it names a type, nothing
 * personal. Each case is its own view (keyed) and asks for its own reason.
 */
export default async function ReportCasePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireStaff();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const message = param((await searchParams).t) === 'message';
  return <ReportCase key={id} reportId={id} role={me.role} staffId={me.id} message={message} />;
}
