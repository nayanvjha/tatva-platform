import type { AdminCategory } from '@tatva/contracts';
import { CircleCheck, CircleSlash, PencilLine } from 'lucide-react';
import { StatusPill } from '../ui/Status';

/** Category status as a pill: colour, icon and word together (06 §12.22). */
export function CategoryStatus({ status }: { status: AdminCategory['status'] }) {
  if (status === 'active') return <StatusPill tone="success" icon={CircleCheck} label="Active" />;
  if (status === 'draft') return <StatusPill tone="info" icon={PencilLine} label="Draft" />;
  return <StatusPill tone="neutral" icon={CircleSlash} label="Inactive" />;
}

export function ActiveStatus({ active }: { active: boolean }) {
  return active ? (
    <StatusPill tone="success" icon={CircleCheck} label="Active" />
  ) : (
    <StatusPill tone="neutral" icon={CircleSlash} label="Off" />
  );
}

const DATE = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

export const formatDate = (iso: string | null) => (iso ? DATE.format(new Date(iso)) : '');

export const SUPER_ONLY = 'Requires Super admin role.';
