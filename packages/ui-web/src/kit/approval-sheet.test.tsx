import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_SHEET_COPY, ApprovalSheet } from './ApprovalSheet';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Scenario 2 W0.04: the shared approval sheet names what, which version, scope, who and the words. */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  // jsdom has no <dialog> modal behaviour.
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('ApprovalSheet', () => {
  it('shows the subject, version, scope, approver, pins and wording, and confirms by name', () => {
    const onConfirm = vi.fn();
    act(() =>
      root.render(
        <ApprovalSheet
          open
          title="Accept this estimate"
          subject="Estimate for Kitchen"
          version={2}
          scope="commercial"
          approverName="Priya Kapoor"
          wording="I accept this estimate."
          pins={['Design Kitchen plan, version 1']}
          confirmLabel="Accept estimate version 2"
          onConfirm={onConfirm}
          onClose={() => undefined}
        />,
      ),
    );
    const sheet = host.querySelector('[data-testid="approval-sheet"]')!.textContent;
    for (const t of [
      'Estimate for Kitchen',
      '2',
      APPROVAL_SHEET_COPY.scope.commercial,
      'Priya Kapoor',
      'Design Kitchen plan, version 1',
      'I accept this estimate.',
    ])
      expect(sheet).toContain(t);
    expect(host.textContent).toContain('Tatva AI never approves for you.');
    const confirm = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === 'Accept estimate version 2',
    )!;
    act(() => confirm.click());
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('names every decision in words', () => {
    expect(Object.values(APPROVAL_SHEET_COPY.decision)).toEqual([
      'Approved',
      'Rejected',
      'Withdrawn',
      'Replaced by a newer approval',
    ]);
  });
});
