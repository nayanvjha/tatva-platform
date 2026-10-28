import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/admin-session';
import { PersonRecord } from './PersonRecord';

export const metadata: Metadata = { title: 'Person record' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ADM-25 Person record (P14.2-4). The record is read in the browser after the access reason is
 * given, so the reason travels in `X-Access-Reason` and the read is audited with it before any
 * data returns (08 §4.5.3). Each record is its own view (keyed) and asks for its own reason.
 * The page title never carries the person's name.
 */
export default async function PersonRecordPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireStaff();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  return <PersonRecord key={id} userId={id} role={me.role} />;
}
