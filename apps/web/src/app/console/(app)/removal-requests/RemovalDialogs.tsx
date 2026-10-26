'use client';

import {
  RemovalKind,
  RemovalRequest,
  RemovalResolution,
  RemovalTargetKind,
  type CreateRemovalRequest,
} from '@tatva/contracts';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import { RoleLocked } from '@/components/admin/RoleLocked';
import styles from '@/components/admin/console.module.css';
import { Button } from '@/components/ui/Button';
import { Field, SelectField, TextAreaField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { useOnline } from '@/components/ui/useOnline';
import { AdminApiError, adminSend, OFFLINE_LINE, writeError } from '@/lib/admin-client';
import { CLOCK_LINE, REMOVAL_KIND, REMOVAL_TARGET, RESOLUTION } from '@/lib/content-model';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ALREADY_OPEN = 'An open request of this kind already exists for this target.';
export const ID_FORMAT = 'Paste the full id from the record, 36 characters.';
export const REFERENCE_NEEDED = 'A government order needs its reference.';
export const NOTE_NEEDED = 'A rejection needs a note for the record.';

/** What resolving does, by resolution (the member sees only the outcome, never the note). */
export const RESOLVE_LINE: Record<RemovalResolution, string> = {
  removed:
    'The content is taken down everywhere, its public copies are deleted and the owner is told.',
  rejected_with_reason: 'Nothing changes for the content. The note stays with the staff record.',
  withdrawn: 'The person who asked withdrew it. Nothing changes for the content.',
};

/** "Log a request" (Operations and Super admin, R): the clock starts from the receipt time. */
export function LogRemoval({ canAdd }: { canAdd: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [targetKind, setTargetKind] = useState<RemovalTargetKind>('file');
  const [targetId, setTargetId] = useState('');
  const [kind, setKind] = useState<RemovalKind>('rights_holder');
  const [reference, setReference] = useState('');
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const icon = <Plus size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />;

  if (!canAdd) {
    return (
      <RoleLocked line="Requires Ops role">
        {(id) => (
          <Button size="sm" icon={icon} disabled aria-describedby={id}>
            Log a request
          </Button>
        )}
      </RoleLocked>
    );
  }

  const idProblem = UUID.test(targetId.trim()) ? null : ID_FORMAT;
  const refProblem = kind === 'government_order' && !reference.trim() ? REFERENCE_NEEDED : null;

  async function save(reason: string) {
    setSubmitting(true);
    setError(null);
    const body: CreateRemovalRequest = {
      target_kind: targetKind,
      target_id: targetId.trim(),
      kind,
      ...(reference.trim() ? { reference: reference.trim() } : {}),
    };
    try {
      await adminSend('POST', '/removal-requests', body, RemovalRequest, reason);
      toast('Removal request logged');
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(
        err instanceof AdminApiError && err.code === 'REMOVAL_REQUEST_EXISTS'
          ? ALREADY_OPEN
          : writeError(err),
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Button
        size="sm"
        icon={icon}
        disabled={!online}
        onClick={() => {
          setTargetKind('file');
          setTargetId('');
          setKind('rights_holder');
          setReference('');
          setShown(false);
          setError(null);
          setOpen(true);
        }}
      >
        Log a request
      </Button>
      <ReasonDialog
        open={open}
        title="Log a removal request"
        body={CLOCK_LINE[kind]}
        confirmLabel="Log request"
        confirmLoadingLabel="Logging"
        level="R"
        submitting={submitting}
        error={!online ? OFFLINE_LINE : error}
        confirmDisabled={!online || idProblem !== null || refProblem !== null}
        onConfirmBlocked={() => setShown(true)}
        onConfirm={(reason) => void save(reason)}
        onClose={() => setOpen(false)}
      >
        <SelectField
          label="What it is about"
          value={targetKind}
          onChange={(e) => setTargetKind(e.target.value as RemovalTargetKind)}
        >
          {RemovalTargetKind.options.map((k) => (
            <option key={k} value={k}>
              {REMOVAL_TARGET[k]}
            </option>
          ))}
        </SelectField>
        <Field
          label="Id of the image, project or board"
          value={targetId}
          error={shown ? idProblem : null}
          onChange={(e) => setTargetId(e.target.value)}
        />
        <SelectField
          label="Kind of notice"
          value={kind}
          onChange={(e) => setKind(e.target.value as RemovalKind)}
        >
          {RemovalKind.options.map((k) => (
            <option key={k} value={k}>
              {REMOVAL_KIND[k]}
            </option>
          ))}
        </SelectField>
        <Field
          label={kind === 'government_order' ? 'Order reference' : 'Reference (optional)'}
          value={reference}
          maxLength={200}
          error={shown ? refProblem : null}
          onChange={(e) => setReference(e.target.value)}
        />
      </ReasonDialog>
    </>
  );
}

/**
 * Row actions: "Acknowledge" while open (R) and "Resolve" until resolved (C1, with the
 * resolution and a staff note, required for a rejection). Support sees them disabled.
 */
export function RemovalRowActions({
  request,
  canAct,
}: {
  request: RemovalRequest;
  canAct: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [mode, setMode] = useState<'acknowledge' | 'resolve' | null>(null);
  const [resolution, setResolution] = useState<RemovalResolution>('removed');
  const [note, setNote] = useState('');
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (request.status === 'resolved') return null;
  const off = !canAct || !online;
  const noteProblem = resolution === 'rejected_with_reason' && !note.trim() ? NOTE_NEEDED : null;

  async function confirm(reason: string) {
    setSubmitting(true);
    setError(null);
    try {
      if (mode === 'acknowledge') {
        await adminSend(
          'POST',
          `/removal-requests/${request.id}/acknowledge`,
          {},
          RemovalRequest,
          reason,
        );
        toast('Request acknowledged');
      } else {
        await adminSend(
          'POST',
          `/removal-requests/${request.id}/resolve`,
          { resolution, ...(note.trim() ? { note: note.trim() } : {}) },
          RemovalRequest,
          reason,
        );
        toast(`Request resolved: ${RESOLUTION[resolution]}`);
      }
      setMode(null);
      router.refresh();
    } catch (err) {
      setError(writeError(err));
    } finally {
      setSubmitting(false);
    }
  }

  const control = (label: string, next: 'acknowledge' | 'resolve') => (
    <button
      type="button"
      className={styles.linkButton}
      aria-label={`${label} request ${request.id.slice(0, 8)}`}
      aria-disabled={off || undefined}
      title={canAct ? undefined : 'Requires Ops role'}
      onClick={() => {
        if (off) return;
        setResolution('removed');
        setNote('');
        setShown(false);
        setError(null);
        setMode(next);
      }}
    >
      {label}
    </button>
  );

  return (
    <>
      <span className={styles.actions}>
        {request.status === 'open' ? control('Acknowledge', 'acknowledge') : null}
        {control('Resolve', 'resolve')}
      </span>
      <ReasonDialog
        open={mode !== null}
        title={mode === 'acknowledge' ? 'Acknowledge this request?' : 'Resolve this request?'}
        body={
          mode === 'acknowledge'
            ? 'Records that Tatva has received the notice. The resolve clock keeps running.'
            : RESOLVE_LINE[resolution]
        }
        confirmLabel={mode === 'acknowledge' ? 'Acknowledge' : 'Resolve request'}
        confirmLoadingLabel={mode === 'acknowledge' ? 'Acknowledging' : 'Resolving'}
        destructive={mode === 'resolve' && resolution === 'removed'}
        level={mode === 'acknowledge' ? 'R' : 'C1'}
        submitting={submitting}
        error={!online ? OFFLINE_LINE : error}
        confirmDisabled={!online || (mode === 'resolve' && noteProblem !== null)}
        onConfirmBlocked={() => setShown(true)}
        onConfirm={(reason) => void confirm(reason)}
        onClose={() => setMode(null)}
      >
        {mode === 'resolve' ? (
          <>
            <SelectField
              label="Outcome"
              value={resolution}
              onChange={(e) => setResolution(e.target.value as RemovalResolution)}
            >
              {RemovalResolution.options.map((r) => (
                <option key={r} value={r}>
                  {RESOLUTION[r]}
                </option>
              ))}
            </SelectField>
            <TextAreaField
              label={resolution === 'rejected_with_reason' ? 'Staff note' : 'Staff note (optional)'}
              value={note}
              maxLength={1000}
              helper="Only staff see this note."
              error={shown ? noteProblem : null}
              onChange={(e) => setNote(e.target.value)}
            />
          </>
        ) : null}
      </ReasonDialog>
    </>
  );
}
