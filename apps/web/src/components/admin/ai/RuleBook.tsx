'use client';

import {
  AdminAiRuleRow,
  AiRuleTestRun,
  type AiRuleTransitionRequest,
  type CreateAiRuleDraft,
} from '@tatva/contracts';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/Status';
import { useToast } from '@/components/ui/Toast';
import { AdminApiError, adminSend, isSignedOut } from '@/lib/admin-client';
import { shortDate } from '@/lib/admin-list';
import {
  AI_RULES_COPY,
  RULE_DOMAIN_LABEL,
  RULE_STATUS_LABEL,
  RULE_STATUS_TONE,
  ruleNextAction,
  ruleRefusalText,
  ruleTestsText,
  ruleValueText,
} from '@/lib/ai-rules-model';
import consoleStyles from '../console.module.css';
import styles from '../operations.module.css';
import { ReasonDialog } from '../ReasonDialog';

type Role = 'ops' | 'support' | 'super_admin';

/** One rule version as drawn (pure for render tests). */
export function RuleCard({
  row,
  role,
  showVersionsLink = false,
  onRunTests,
  onStep,
}: {
  row: AdminAiRuleRow;
  role: Role;
  showVersionsLink?: boolean;
  onRunTests?: () => void;
  onStep?: (to: AiRuleTransitionRequest['to']) => void;
}) {
  const next = ruleNextAction(row, role);
  const canDraftWork = role !== 'support';
  return (
    <article className={styles.region} aria-label={`${row.id} version ${row.version}`}>
      <h2 className="t-title-3">
        {row.id} v{row.version} {row.title}{' '}
        <StatusPill
          tone={RULE_STATUS_TONE[row.status]}
          icon="status-info"
          label={RULE_STATUS_LABEL[row.status]}
        />
      </h2>
      <p className="t-small">
        {RULE_DOMAIN_LABEL[row.domain]}, {row.kind}, basis {row.basis}, confidence {row.confidence}
        {row.source_kind === 'ai' ? ', suggested by Tatva AI' : ''}. Updated{' '}
        {shortDate(row.updated_at)}.
      </p>
      <p className="t-body">{ruleValueText(row)}</p>
      <p className="t-small">Source: {row.source}</p>
      <p className="t-small">Tests: {ruleTestsText(row)}</p>
      {row.domain === 'engineering' && (row.status === 'tested' || row.status === 'draft') ? (
        <p className="t-small">{AI_RULES_COPY.needsEngineer}</p>
      ) : null}
      {row.approver_note ? <p className="t-small">Approver note: {row.approver_note}</p> : null}
      {showVersionsLink ? (
        <p className="t-small">
          <a href={`/ai/rules?id=${encodeURIComponent(row.id)}`}>All versions of {row.id}</a>
        </p>
      ) : null}
      {canDraftWork && row.tests.length > 0 ? (
        <Button size="sm" variant="secondary" onClick={onRunTests}>
          {AI_RULES_COPY.runTests}
        </Button>
      ) : null}{' '}
      {next ? (
        <Button size="sm" variant="secondary" onClick={() => onStep?.(next.to)}>
          {next.label}
        </Button>
      ) : null}
    </article>
  );
}

function problem(err: unknown): string {
  if (err instanceof AdminApiError && err.status === 403) return AI_RULES_COPY.forbidden;
  if (err instanceof AdminApiError && err.code === 'INVALID_STATE') {
    return ruleRefusalText((err.details as { reason?: string }).reason);
  }
  if (err instanceof AdminApiError && err.code === 'VALIDATION_FAILED') {
    return 'This value was refused. Nothing was changed.';
  }
  return AI_RULES_COPY.saveFailed;
}

/**
 * The rulebook list or one rule's versions, with run tests and the one-step promotion. Every
 * write asks for a reason (the API writes it to the audit log). On a versions view, a new draft
 * version of a constraint can be made with new millimetre values.
 */
export function RuleBook({
  rows,
  role,
  versionsOf = null,
}: {
  rows: AdminAiRuleRow[];
  role: Role;
  versionsOf?: string | null;
}) {
  const toast = useToast();
  const [list, setList] = useState(rows);
  const [pending, setPending] = useState<
    | { kind: 'step'; row: AdminAiRuleRow; to: AiRuleTransitionRequest['to'] }
    | { kind: 'tests'; row: AdminAiRuleRow }
    | { kind: 'draft'; row: AdminAiRuleRow; body: CreateAiRuleDraft }
    | null
  >(null);
  const [note, setNote] = useState('');
  const [valueMm, setValueMm] = useState('');
  const [preferredMm, setPreferredMm] = useState('');
  const [source, setSource] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const path = (r: AdminAiRuleRow) => `/ai/rules/${encodeURIComponent(r.id)}/versions/${r.version}`;
  const replace = (r: AdminAiRuleRow) =>
    setList((l) => l.map((x) => (x.id === r.id && x.version === r.version ? r : x)));

  async function confirm(reason: string) {
    if (!pending) return;
    setSaving(true);
    setError(null);
    try {
      if (pending.kind === 'tests') {
        const run = await adminSend(
          'POST',
          `${path(pending.row)}/tests/run`,
          {},
          AiRuleTestRun,
          reason,
        );
        replace({ ...pending.row, tests: run.tests });
      } else if (pending.kind === 'step') {
        const body: AiRuleTransitionRequest = {
          to: pending.to,
          ...(note.trim() ? { approver_note: note.trim() } : {}),
        };
        const row = await adminSend(
          'POST',
          `${path(pending.row)}/status`,
          body,
          AdminAiRuleRow,
          reason,
        );
        // Activating retires the old active version: reload so every version shows its state.
        if (pending.to === 'active') window.location.reload();
        else replace(row);
      } else {
        const row = await adminSend(
          'POST',
          `/ai/rules/${encodeURIComponent(pending.row.id)}/versions`,
          pending.body,
          AdminAiRuleRow,
          reason,
        );
        setList((l) => [row, ...l]);
      }
      setPending(null);
      setNote('');
      toast(AI_RULES_COPY.saved);
    } catch (err) {
      if (!isSignedOut(err)) setError(problem(err));
    } finally {
      setSaving(false);
    }
  }

  const latest = versionsOf ? list[0] : null;
  const draftBody = (): CreateAiRuleDraft | null => {
    if (!latest || latest.kind !== 'constraint') return null;
    const v = Number.parseInt(valueMm, 10);
    const p = preferredMm.trim() ? Number.parseInt(preferredMm, 10) : undefined;
    if (!Number.isInteger(v) || !source.trim()) return null;
    return {
      domain: latest.domain,
      kind: 'constraint',
      title: latest.title,
      description: latest.description,
      intended_behaviour: latest.intended_behaviour,
      value: p === undefined ? { value_mm: v } : { value_mm: v, preferred_mm: p },
      applies_to: latest.applies_to,
      source: source.trim(),
      basis: latest.basis,
      confidence: latest.confidence,
    };
  };

  return (
    <div data-testid="ai-rules">
      {latest && latest.kind === 'constraint' && role !== 'support' ? (
        <form
          className={styles.region}
          aria-label={AI_RULES_COPY.newVersion}
          onSubmit={(e) => {
            e.preventDefault();
            const body = draftBody();
            if (body) {
              setError(null);
              setPending({ kind: 'draft', row: latest, body });
            } else setError('Enter a whole number of millimetres and a source.');
          }}
        >
          <h2 className="t-title-3">{AI_RULES_COPY.newVersion}</h2>
          <label className={consoleStyles.ctl}>
            <span>Minimum (mm)</span>
            <input
              inputMode="numeric"
              value={valueMm}
              onChange={(e) => setValueMm(e.target.value)}
            />
          </label>
          <label className={consoleStyles.ctl}>
            <span>Preferred (mm, if the rule has one)</span>
            <input
              inputMode="numeric"
              value={preferredMm}
              onChange={(e) => setPreferredMm(e.target.value)}
            />
          </label>
          <label className={consoleStyles.ctl}>
            <span>Source</span>
            <input value={source} onChange={(e) => setSource(e.target.value)} />
          </label>
          <Button size="sm" variant="secondary" type="submit">
            {AI_RULES_COPY.newVersion}
          </Button>
        </form>
      ) : null}
      {list.map((r) => (
        <RuleCard
          key={`${r.id}@${r.version}`}
          row={r}
          role={role}
          showVersionsLink={!versionsOf}
          onRunTests={() => {
            setError(null);
            setPending({ kind: 'tests', row: r });
          }}
          onStep={(to) => {
            setError(null);
            setPending({ kind: 'step', row: r, to });
          }}
        />
      ))}
      <ReasonDialog
        open={pending !== null}
        title={
          pending?.kind === 'tests'
            ? `Run the tests for ${pending.row.id} v${pending.row.version}?`
            : pending?.kind === 'draft'
              ? `Make a new draft version of ${pending.row.id}?`
              : pending
                ? `${RULE_STATUS_LABEL[pending.to]}: ${pending.row.id} v${pending.row.version}?`
                : ''
        }
        body={
          pending?.kind === 'step' && pending.to === 'approved' ? (
            <label className={consoleStyles.ctl}>
              <span>
                Approver note
                {pending.row.domain === 'engineering' ? ' (required: needs engineer)' : ''}
              </span>
              <input value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          ) : pending?.kind === 'step' && pending.to === 'active' ? (
            <p className="t-small">
              The current active version is retired. The design checks use this value at once.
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
