import type { AdminVerificationRow } from '@tatva/contracts';
import { CircleCheck, CircleX } from 'lucide-react';
import type { Column } from '@/components/ui/DataTable';
import { StatusPill } from '@/components/ui/Status';
import { exactTime } from '@/components/verification/age';
import { AgeCell, LatePill, ProfessionalCell } from '@/components/verification/Parts';
import {
  documentsLine,
  documentsText,
  kindLabel,
  QUEUE_PATH,
  shortStamp,
  waitingOnProfessional,
  type QueueTab,
} from '@/lib/verification-queue';

type Row = AdminVerificationRow;

/**
 * The two-line professional cell: the display name as the row link (with "Possible duplicate"
 * as a Tag), the business name when it differs, and at 1024 the folded Documents line.
 */
function professional(withDocuments: boolean): Column<Row> {
  return {
    key: 'professional',
    label: 'Professional',
    wrap: true,
    render: (r) => {
      const business =
        r.professional.business_name && r.professional.business_name !== r.professional.display_name
          ? r.professional.business_name
          : null;
      return (
        <ProfessionalCell
          name={r.professional.display_name}
          href={`${QUEUE_PATH}/${r.id}`}
          business={business}
          narrow={withDocuments ? documentsLine(r.documents_count, r.documents_scanning) : null}
          tags={r.possible_duplicate ? ['Possible duplicate'] : []}
        />
      );
    },
  };
}

const category: Column<Row> = {
  key: 'category',
  label: 'Main category',
  render: (r) => r.professional.primary_category.name,
};
const kind: Column<Row> = { key: 'kind', label: 'Kind', render: (r) => kindLabel(r) };
const documents: Column<Row> = {
  key: 'documents',
  label: 'Documents',
  align: 'end',
  wide: true,
  render: (r) => documentsText(r.documents_count, r.documents_scanning),
};

/**
 * The columns for each tab (ADM-03 frames): Pending counts the wait on staff with the 24-hour
 * mark; Needs more counts the wait on the professional and never shows a late pill; the decided
 * tabs show when, by whom and the status pill as the row's single pill. At 1024 Submitted
 * leaves the table and Documents folds into the Professional cell.
 */
export function queueColumns(tab: QueueTab, now = Date.now()): Column<Row>[] {
  if (tab === 'pending') {
    return [
      professional(true),
      category,
      kind,
      {
        key: 'submitted',
        label: 'Submitted',
        wide: true,
        render: (r) => shortStamp(r.submitted_at),
      },
      {
        key: 'waiting',
        label: 'Waiting',
        align: 'end',
        sortable: true,
        render: (r) => (
          <AgeCell seconds={r.waiting_s} submittedAt={r.submitted_at} replacedAt={r.replaced_at} />
        ),
      },
      {
        key: 'mark',
        label: '24-hour mark',
        render: (r) => (r.sla_breached ? <LatePill /> : null),
      },
      documents,
    ];
  }
  if (tab === 'needs_more') {
    return [
      professional(true),
      category,
      kind,
      {
        key: 'sent',
        label: 'Sent back',
        wide: true,
        render: (r) => (r.decided_at ? shortStamp(r.decided_at) : ''),
      },
      {
        key: 'waiting',
        label: 'Waiting on professional',
        align: 'end',
        sortable: true,
        render: (r) => (
          <AgeCell
            seconds={waitingOnProfessional(r, now)}
            submittedAt={r.submitted_at}
            tooltip={r.decided_at ? `Sent back ${exactTime(r.decided_at)}` : undefined}
          />
        ),
      },
      documents,
    ];
  }
  return [
    professional(false),
    category,
    kind,
    {
      key: 'decided',
      label: 'Decided',
      render: (r) => (r.decided_at ? shortStamp(r.decided_at) : ''),
    },
    { key: 'by', label: 'Decided by', render: (r) => r.decided_by_name ?? '' },
    {
      key: 'status',
      label: 'Status',
      render: (r) =>
        r.status === 'verified' ? (
          <StatusPill tone="success" icon={CircleCheck} label="Verified" />
        ) : (
          <StatusPill tone="danger" icon={CircleX} label="Rejected" />
        ),
    },
  ];
}
