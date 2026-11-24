import type { AdminCategory } from '@tatva/contracts';
import { StatusPill } from '../ui/Status';

/** Category status as a pill: colour, icon and word together (06 §12.22). */
export function CategoryStatus({ status }: { status: AdminCategory['status'] }) {
  if (status === 'active')
    return <StatusPill tone="success" icon="status-success" label="Active" />;
  if (status === 'draft') return <StatusPill tone="info" icon="edit" label="Draft" />;
  return <StatusPill tone="neutral" icon="status-unavailable" label="Inactive" />;
}

/** Services and localities: Active or Off. */
export function ActiveStatus({ active }: { active: boolean }) {
  return active ? (
    <StatusPill tone="success" icon="status-success" label="Active" />
  ) : (
    <StatusPill tone="neutral" icon="status-unavailable" label="Off" />
  );
}
