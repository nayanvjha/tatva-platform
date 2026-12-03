'use client';

import type { ReactNode } from 'react';
import { Dialog } from '../ui/Dialog';

/**
 * Scenario 2 W0.04: the one approval sheet. Every place a person approves something (accept an
 * estimate, accept a quote, approve a plan for execution, approve a room redesign) shows the same
 * sheet first: what is approved, at which version, the scope, who approves and the exact wording,
 * then the confirm button that names the action. The dialog traps focus (`showModal`) and returns
 * it to the button that opened it. Decisions are written in words, never colour alone.
 */
export type ApprovalScopeWord = 'commercial' | 'design' | 'execution' | 'material';

export const APPROVAL_SHEET_COPY = {
  scope: {
    commercial: 'Price and terms',
    design: 'Design',
    execution: 'Ready to build',
    // Scenario 2 W3.02: a physical sample of a material or finish.
    material: 'The physical sample of this material',
  } satisfies Record<ApprovalScopeWord, string>,
  decision: {
    approved: 'Approved',
    rejected: 'Rejected',
    withdrawn: 'Withdrawn',
    superseded: 'Replaced by a newer approval',
  },
  what: 'What you approve',
  version: 'Version',
  scopeLabel: 'Covers',
  who: 'Approved by',
  wording: 'You confirm',
  pinned: 'Pinned with it',
  record:
    'This is saved in the project’s Approvals history with the exact version. Tatva AI never approves for you.',
  cancel: 'Cancel',
} as const;

export interface ApprovalSheetProps {
  open: boolean;
  /** The sheet's heading, e.g. "Accept this estimate". */
  title: string;
  /** What is approved, e.g. "Estimate for Kitchen and living room". */
  subject: string;
  version: number;
  scope: ApprovalScopeWord;
  /** The signed-in person's name, as it will be recorded. */
  approverName: string;
  /** The exact words the person agrees to (the flow's own versioned wording), when it has any. */
  wording?: string | null;
  /** Other versions the decision fixes, e.g. "Design Kitchen plan, version 2". */
  pins?: string[];
  /** The confirm button names the action ("Accept estimate version 2"). */
  confirmLabel: string;
  confirmLoadingLabel?: string;
  submitting?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
  /** Extra fields under the summary (W3.02: the reason a sample is rejected). */
  children?: ReactNode;
}

export function ApprovalSheet(p: ApprovalSheetProps) {
  const C = APPROVAL_SHEET_COPY;
  return (
    <Dialog
      open={p.open}
      title={p.title}
      confirmLabel={p.confirmLabel}
      confirmLoadingLabel={p.confirmLoadingLabel}
      submitting={p.submitting}
      error={p.error}
      onConfirm={p.onConfirm}
      onClose={p.onClose}
      footnote={C.record}
      body={`${p.subject}, ${C.version.toLowerCase()} ${p.version}.`}
    >
      {
        <dl data-testid="approval-sheet">
          <dt>{C.what}</dt>
          <dd>{p.subject}</dd>
          <dt>{C.version}</dt>
          <dd>{p.version}</dd>
          <dt>{C.scopeLabel}</dt>
          <dd>{C.scope[p.scope]}</dd>
          <dt>{C.who}</dt>
          <dd>{p.approverName}</dd>
          {p.pins?.length ? (
            <>
              <dt>{C.pinned}</dt>
              {p.pins.map((x) => (
                <dd key={x}>{x}</dd>
              ))}
            </>
          ) : null}
          {p.wording ? (
            <>
              <dt>{C.wording}</dt>
              <dd>{p.wording}</dd>
            </>
          ) : null}
        </dl>
      }
      {p.children}
    </Dialog>
  );
}
