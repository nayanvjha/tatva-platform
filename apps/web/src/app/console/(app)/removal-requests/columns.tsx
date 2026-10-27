import type { RemovalRequest } from '@tatva/contracts';
import { CircleAlert, CircleCheck, Clock, Inbox } from 'lucide-react';
import type { ReactNode } from 'react';
import content from '@/components/admin/content.module.css';
import type { Column } from '@/components/ui/DataTable';
import { StatusPill } from '@/components/ui/Status';
import {
  dueText,
  REMOVAL_KIND,
  REMOVAL_TARGET,
  removalState,
  RESOLUTION,
  shortId,
} from '@/lib/content-model';

/** One pill for where the request stands; Overdue is the only warning colour. */
export function RemovalStatusPill({ request }: { request: RemovalRequest }) {
  switch (removalState(request)) {
    case 'overdue':
      return <StatusPill tone="danger" icon={CircleAlert} label="Overdue" />;
    case 'acknowledged':
      return <StatusPill tone="info" icon={Clock} label="Acknowledged" />;
    case 'resolved':
      return (
        <StatusPill
          tone="neutral"
          icon={CircleCheck}
          label={request.resolution ? RESOLUTION[request.resolution] : 'Resolved'}
        />
      );
    default:
      return <StatusPill tone="warning" icon={Inbox} label="Open" />;
  }
}

/**
 * Removal request columns (21/07 section 9.3): what is targeted, the kind of notice, when it
 * came in, when it is due (the acknowledgement clock under it for a rights holder) and status.
 */
export function removalColumns(
  actions: ((r: RemovalRequest) => ReactNode) | null,
): Column<RemovalRequest>[] {
  return [
    {
      key: 'target',
      label: 'Target',
      render: (r) => `${REMOVAL_TARGET[r.target_kind]} ${shortId(r.target_id)}`,
    },
    {
      key: 'kind',
      label: 'Kind',
      wrap: true,
      render: (r) => (
        <span className={content.stack}>
          <span>{REMOVAL_KIND[r.kind]}</span>
          {r.reference ? <span>Ref. {r.reference}</span> : null}
        </span>
      ),
    },
    { key: 'received', label: 'Received', wide: true, render: (r) => dueText(r.received_at) },
    {
      key: 'due',
      label: 'Due',
      render: (r) => (
        <span className={content.stack}>
          <span>{dueText(r.due_at)}</span>
          {r.acknowledge_due_at && !r.acknowledged_at && r.status !== 'resolved' ? (
            <span>Acknowledge by {dueText(r.acknowledge_due_at)}</span>
          ) : null}
        </span>
      ),
    },
    { key: 'status', label: 'Status', render: (r) => <RemovalStatusPill request={r} /> },
    ...(actions ? [{ key: 'actions', label: 'Actions', render: actions }] : []),
  ];
}
