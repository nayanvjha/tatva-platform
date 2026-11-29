'use client';

import {
  AdminKnowledgeRow,
  type CreateKnowledgeDraft,
  type KnowledgeTransitionRequest,
  type UpdateKnowledgeDraft,
} from '@tatva/contracts';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/Status';
import { useToast } from '@/components/ui/Toast';
import { AdminApiError, adminSend, isSignedOut } from '@/lib/admin-client';
import { shortDate } from '@/lib/admin-list';
import {
  AI_KNOWLEDGE_COPY,
  KNOWLEDGE_KIND_LABEL,
  knowledgeFiltersText,
  knowledgeLabel,
  knowledgeNextAction,
  knowledgeRefusalText,
} from '@/lib/ai-knowledge-model';
import { RULE_STATUS_LABEL, RULE_STATUS_TONE } from '@/lib/ai-rules-model';
import consoleStyles from '../console.module.css';
import styles from '../operations.module.css';
import { ReasonDialog } from '../ReasonDialog';

type Role = 'ops' | 'support' | 'super_admin';

/** One knowledge version as drawn (pure for render tests). */
export function KnowledgeCard({
  row,
  role,
  showVersionsLink = false,
  onStep,
}: {
  row: AdminKnowledgeRow;
  role: Role;
  showVersionsLink?: boolean;
  onStep?: (to: KnowledgeTransitionRequest['to']) => void;
}) {
  const next = knowledgeNextAction(row, role);
  const filters = knowledgeFiltersText(row);
  const versionsHref = `/ai/knowledge?kind=${row.kind}&key=${encodeURIComponent(row.key)}${
    row.region ? `&region=${encodeURIComponent(row.region)}` : ''
  }`;
  return (
    <article className={styles.region} aria-label={knowledgeLabel(row)}>
      <h2 className="t-title-3">
        {row.title}{' '}
        <StatusPill
          tone={RULE_STATUS_TONE[row.status]}
          icon="status-info"
          label={RULE_STATUS_LABEL[row.status]}
        />
      </h2>
      <p className="t-small">
        {knowledgeLabel(row)}, {KNOWLEDGE_KIND_LABEL[row.kind]}, basis {row.basis}
        {row.source_kind === 'ai' ? ', suggested by Tatva AI' : ''}. Updated{' '}
        {shortDate(row.updated_at)}.
      </p>
      <p className="t-body">{row.body}</p>
      {filters ? <p className="t-small">{filters}</p> : null}
      <p className="t-small">Source: {row.source_id ?? 'None given'}</p>
      {showVersionsLink ? (
        <p className="t-small">
          <a href={versionsHref}>All versions of {row.key}</a>
        </p>
      ) : null}
      {next ? (
        <Button size="sm" variant="secondary" onClick={() => onStep?.(next.to)}>
          {next.label}
        </Button>
      ) : null}
    </article>
  );
}

function problem(err: unknown): string {
  if (err instanceof AdminApiError && err.status === 403) return AI_KNOWLEDGE_COPY.forbidden;
  if (err instanceof AdminApiError && err.code === 'INVALID_STATE') {
    return knowledgeRefusalText((err.details as { reason?: string }).reason);
  }
  if (err instanceof AdminApiError && err.code === 'VALIDATION_FAILED') {
    const rule = (err.details as { fields?: { rule?: string }[] }).fields?.[0]?.rule;
    return knowledgeRefusalText(rule);
  }
  return AI_KNOWLEDGE_COPY.saveFailed;
}

/**
 * The knowledge list or one item's versions, with the one-step review. On a versions view staff
 * can edit the newest version while it is a draft, or start a new draft version from it. Every
 * write asks for a reason (the API writes it to the audit log).
 */
export function KnowledgeBook({
  rows,
  role,
  versionsOf = null,
}: {
  rows: AdminKnowledgeRow[];
  role: Role;
  versionsOf?: string | null;
}) {
  const toast = useToast();
  const [list, setList] = useState(rows);
  const latest = versionsOf ? (list[0] ?? null) : null;
  const [title, setTitle] = useState(latest?.title ?? '');
  const [body, setBody] = useState(latest?.body ?? '');
  const [source, setSource] = useState(latest?.source_id ?? '');
  const [pending, setPending] = useState<
    | { kind: 'step'; row: AdminKnowledgeRow; to: KnowledgeTransitionRequest['to'] }
    | { kind: 'edit'; row: AdminKnowledgeRow; patch: UpdateKnowledgeDraft }
    | { kind: 'draft'; row: AdminKnowledgeRow; draft: CreateKnowledgeDraft }
    | null
  >(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const replace = (r: AdminKnowledgeRow) => setList((l) => l.map((x) => (x.id === r.id ? r : x)));

  async function confirm(reason: string) {
    if (!pending) return;
    setSaving(true);
    setError(null);
    try {
      if (pending.kind === 'step') {
        const row = await adminSend(
          'POST',
          `/ai/knowledge/items/${pending.row.id}/status`,
          { to: pending.to },
          AdminKnowledgeRow,
          reason,
        );
        // Activating retires the old active version: reload so every version shows its state.
        if (pending.to === 'active') window.location.reload();
        else replace(row);
      } else if (pending.kind === 'edit') {
        const row = await adminSend(
          'PATCH',
          `/ai/knowledge/items/${pending.row.id}`,
          pending.patch,
          AdminKnowledgeRow,
          reason,
        );
        replace(row);
      } else {
        const row = await adminSend(
          'POST',
          `/ai/knowledge/${pending.row.kind}/${encodeURIComponent(pending.row.key)}/versions`,
          pending.draft,
          AdminKnowledgeRow,
          reason,
        );
        setList((l) => [row, ...l]);
      }
      setPending(null);
      toast(AI_KNOWLEDGE_COPY.saved);
    } catch (err) {
      if (!isSignedOut(err)) setError(problem(err));
    } finally {
      setSaving(false);
    }
  }

  const canWrite = role !== 'support';
  const fields = () => ({ title: title.trim(), body: body.trim(), source: source.trim() });

  return (
    <div data-testid="ai-knowledge">
      {latest && canWrite ? (
        <form
          className={styles.region}
          aria-label={
            latest.status === 'draft' ? AI_KNOWLEDGE_COPY.editDraft : AI_KNOWLEDGE_COPY.newVersion
          }
          onSubmit={(e) => {
            e.preventDefault();
            const f = fields();
            if (!f.title || !f.body) {
              setError('Enter a title and the note.');
              return;
            }
            setError(null);
            if (latest.status === 'draft') {
              setPending({
                kind: 'edit',
                row: latest,
                patch: { title: f.title, body: f.body, source_id: f.source || null },
              });
            } else {
              setPending({
                kind: 'draft',
                row: latest,
                draft: {
                  region: latest.region,
                  title: f.title,
                  body: f.body,
                  value: latest.value,
                  basis: latest.basis,
                  source_id: f.source || null,
                  tags: latest.tags,
                  room_types: latest.room_types,
                  styles: latest.styles,
                  materials: latest.materials,
                  budget_band: latest.budget_band,
                },
              });
            }
          }}
        >
          <h2 className="t-title-3">
            {latest.status === 'draft'
              ? `Edit draft v${latest.version}`
              : AI_KNOWLEDGE_COPY.newVersion}
          </h2>
          <label className={consoleStyles.ctl}>
            <span>Title</span>
            <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className={consoleStyles.ctl}>
            <span>Note (Tatva wording only)</span>
            <textarea
              value={body}
              maxLength={1200}
              rows={4}
              onChange={(e) => setBody(e.target.value)}
            />
          </label>
          <label className={consoleStyles.ctl}>
            <span>Source</span>
            <input value={source} maxLength={200} onChange={(e) => setSource(e.target.value)} />
          </label>
          <Button size="sm" variant="secondary" type="submit">
            {latest.status === 'draft' ? AI_KNOWLEDGE_COPY.editDraft : AI_KNOWLEDGE_COPY.newVersion}
          </Button>
        </form>
      ) : null}
      {list.map((r) => (
        <KnowledgeCard
          key={r.id}
          row={r}
          role={role}
          showVersionsLink={!versionsOf}
          onStep={(to) => {
            setError(null);
            setPending({ kind: 'step', row: r, to });
          }}
        />
      ))}
      <ReasonDialog
        open={pending !== null}
        title={
          pending?.kind === 'edit'
            ? `Save the draft ${knowledgeLabel(pending.row)}?`
            : pending?.kind === 'draft'
              ? `Make a new draft version of ${pending.row.key}?`
              : pending
                ? `${RULE_STATUS_LABEL[pending.to]}: ${knowledgeLabel(pending.row)}?`
                : ''
        }
        body={
          pending?.kind === 'step' && pending.to === 'active' ? (
            <p className="t-small">
              The current active version is retired. Tatva AI uses this note from now on.
            </p>
          ) : null
        }
        confirmLabel="Confirm"
        confirmLoadingLabel="Saving"
        level="C1"
        submitting={saving}
        error={error}
        onConfirm={(reason) => void confirm(reason)}
        onClose={() => setPending(null)}
      />
      {error && !pending ? <p role="alert">{error}</p> : null}
    </div>
  );
}
