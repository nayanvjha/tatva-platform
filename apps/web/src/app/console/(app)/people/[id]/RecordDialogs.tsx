'use client';

import {
  AdminHideResult,
  AdminRestoreResult,
  PublishingResult,
  ReinstateResult,
  RevokeSessionsResult,
  SuspendResult,
  SuspensionReasonCode,
  type AdminPersonRecord,
} from '@tatva/contracts';
import { useState } from 'react';
import { WhatHappens } from '@/components/admin/Operations';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import { SelectField } from '@/components/ui/Field';
import { Banner } from '@/components/ui/Status';
import { AdminApiError, adminSend, isSignedOut, writeError } from '@/lib/admin-client';
import {
  firstName,
  personName,
  RECORD_COPY,
  suspendEffects,
  SUSPENSION_WORD,
} from '@/lib/operations';
import type { ZodType } from 'zod';

export type RecordAction =
  | { kind: 'suspend' }
  | { kind: 'reinstate' }
  | { kind: 'signout' }
  | { kind: 'hide'; project: AdminPersonRecord['projects'][number] }
  | { kind: 'restore'; project: AdminPersonRecord['projects'][number] }
  | { kind: 'publishing' };

/** What a refused write says inside its dialog; 409 also tells the record to show "Changed". */
function problemOf(err: unknown, action: RecordAction): { text: string; changed: boolean } {
  if (err instanceof AdminApiError) {
    if (err.code === 'SELF_ACTION_NOT_ALLOWED') {
      return {
        text: action.kind === 'reinstate' ? RECORD_COPY.ownSuspension : RECORD_COPY.ownAccount,
        changed: false,
      };
    }
    if (err.status === 409) {
      const state =
        action.kind === 'suspend' ? 'suspended' : action.kind === 'reinstate' ? 'active' : null;
      if (state) return { text: RECORD_COPY.changed(state), changed: true };
      if (action.kind === 'signout') return { text: RECORD_COPY.noSessions, changed: true };
      return {
        text: 'This was changed by someone else. Reload to see the current state.',
        changed: true,
      };
    }
  }
  return {
    text:
      action.kind === 'suspend' || action.kind === 'reinstate' || action.kind === 'signout'
        ? RECORD_COPY.failed
        : writeError(err),
    changed: false,
  };
}

/**
 * ADM-25 account and project dialogs (tatva-admin-operations.html "Account dialogs" and "Project
 * dialogs"). Each is a ReasonDialog at its matrix level: Suspend C2 (alertdialog, focus on
 * Cancel, the effects listed with this person's counts first), Reinstate, Sign out everywhere,
 * Hide and Restore project and Restore publishing C1. The typed text is kept when a save fails.
 */
export function RecordDialogs({
  record,
  action,
  onClose,
  onDone,
  onChanged,
}: {
  record: AdminPersonRecord;
  action: RecordAction | null;
  onClose: () => void;
  /** The toast that states the result; the record is read again. */
  onDone: (toast: string) => void;
  onChanged: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [category, setCategory] = useState<'' | SuspensionReasonCode>('');
  const [categoryShown, setCategoryShown] = useState(false);
  const [lastKind, setLastKind] = useState<string | null>(null);
  const kind = action?.kind ?? null;
  // A fresh dialog each time one opens (adjusting state during render, not in an effect).
  if (kind !== lastKind) {
    setLastKind(kind);
    setError(null);
    setBlocked(false);
    setCategory('');
    setCategoryShown(false);
  }

  const id = record.account.id;
  const name = personName(record.account.name);
  const first = firstName(record.account.name);

  async function save<T>(
    path: string,
    body: unknown,
    schema: ZodType<T>,
    reason: string,
    toast: string,
  ) {
    if (!action) return;
    setSaving(true);
    setError(null);
    try {
      await adminSend('POST', path, body, schema, reason);
      onDone(toast);
    } catch (err) {
      if (isSignedOut(err)) return;
      const p = problemOf(err, action);
      setError(p.text);
      if (p.changed) {
        setBlocked(true);
        onChanged();
      }
    } finally {
      setSaving(false);
    }
  }

  const common = {
    submitting: saving,
    error,
    onClose,
    confirmDisabled: blocked,
    guide: true,
  };

  return (
    <>
      <ReasonDialog
        {...common}
        open={kind === 'suspend'}
        title={`Suspend ${name}?`}
        body={null}
        destructive
        level="C2"
        reasonLabel="Note"
        reasonHelpText={RECORD_COPY.suspendHelp}
        confirmLabel="Suspend account"
        confirmLoadingLabel="Suspending"
        confirmDisabled={blocked || category === ''}
        onConfirmBlocked={() => setCategoryShown(true)}
        onConfirm={(note) =>
          void save(
            `/users/${id}/suspend`,
            { reason_code: category, note },
            SuspendResult,
            note,
            `${name} is suspended. They have been signed out and notified.`,
          )
        }
      >
        <WhatHappens title="What happens" items={suspendEffects(record)} />
        <SelectField
          label="Reason"
          value={category}
          disabled={saving}
          error={categoryShown && category === '' ? 'Choose a reason.' : null}
          onChange={(e) => setCategory(e.target.value as SuspensionReasonCode)}
        >
          <option value="" disabled>
            Choose a reason
          </option>
          {SuspensionReasonCode.options.map((c) => (
            <option key={c} value={c}>
              {SUSPENSION_WORD[c]}
            </option>
          ))}
        </SelectField>
      </ReasonDialog>

      <ReasonDialog
        {...common}
        open={kind === 'reinstate'}
        title={`Reinstate ${name}?`}
        body="They can sign in and use Tatva again. A professional's profile returns to public view only if their verification is still in place. They will be notified."
        level="C1"
        reasonLabel="Note"
        missingText={RECORD_COPY.reinstateMissing}
        confirmLabel="Reinstate account"
        confirmLoadingLabel="Reinstating"
        notice={
          record.account.suspended_by_you ? (
            <Banner tone="info" title={RECORD_COPY.ownSuspension} live={false} />
          ) : null
        }
        onConfirm={(note) =>
          void save(
            `/users/${id}/reinstate`,
            { note },
            ReinstateResult,
            note,
            `${name} is active again and has been notified.`,
          )
        }
      />

      <ReasonDialog
        {...common}
        open={kind === 'signout'}
        title={`Sign ${name} out of all devices?`}
        body="They will need to sign in again with a code sent to their phone. Use this when a phone is lost or a number may be compromised. They will be told."
        level="C1"
        confirmLabel="Sign out everywhere"
        confirmLoadingLabel="Signing out"
        onConfirm={(reason) =>
          void save(
            `/users/${id}/sessions/revoke`,
            {},
            RevokeSessionsResult,
            reason,
            `${name} was signed out of all devices.`,
          )
        }
      />

      <ReasonDialog
        {...common}
        open={kind === 'hide'}
        title={action?.kind === 'hide' ? `Hide '${action.project.title}'?` : 'Hide project?'}
        body={`It leaves the public profile straight away. ${first} will be told.`}
        level="C1"
        confirmLabel="Hide project"
        confirmLoadingLabel="Hiding"
        onConfirm={(reason) =>
          action?.kind === 'hide' &&
          void save(
            '/moderation/hide',
            {
              target_type: 'portfolio_project',
              target_id: action.project.id,
              reason_code: 'other',
              note: reason,
            },
            AdminHideResult,
            reason,
            `Project hidden. ${first} has been told.`,
          )
        }
      />

      <ReasonDialog
        {...common}
        open={kind === 'restore'}
        title={
          action?.kind === 'restore' ? `Restore '${action.project.title}'?` : 'Restore project?'
        }
        body="It returns to the public profile straight away when nothing else holds it."
        level="C1"
        confirmLabel="Restore project"
        confirmLoadingLabel="Restoring"
        onConfirm={(reason) =>
          action?.kind === 'restore' &&
          void save(
            '/moderation/restore',
            {
              target_type: 'portfolio_project',
              target_id: action.project.id,
              reason_code: 'no_violation',
              note: reason,
            },
            AdminRestoreResult,
            reason,
            'Project restored.',
          )
        }
      />

      <ReasonDialog
        {...common}
        open={kind === 'publishing'}
        title={`Restore publishing for ${name}?`}
        body={`${first} will be able to publish projects again.`}
        level="C1"
        confirmLabel="Restore publishing"
        confirmLoadingLabel="Restoring"
        onConfirm={(note) =>
          record.professional &&
          void save(
            `/professionals/${record.professional.id}/publishing`,
            { action: 'reinstate', note },
            PublishingResult,
            note,
            'Publishing restored.',
          )
        }
      />
    </>
  );
}
