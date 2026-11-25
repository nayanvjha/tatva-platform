'use client';

import type { AdminAiPromptRow, AdminAiSettings, AdminAiSettingsView } from '@tatva/contracts';
import { CircleCheck } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/Status';
import { useToast } from '@/components/ui/Toast';
import { adminSend, isSignedOut } from '@/lib/admin-client';
import { shortDate } from '@/lib/admin-list';
import { AI_ADMIN_COPY, settingsDiff } from '@/lib/ai-admin-model';
import { CAPABILITY_LABEL } from '@/lib/ai-model';
import aiStyles from './ai.module.css';
import { DiffPreview, saveProblem } from './AiSettingsEditor';
import styles from '../operations.module.css';
import { ReasonDialog } from '../ReasonDialog';

const Empty = z.unknown();

/** One stored prompt version with its text, as drawn (pure for render tests). */
export function PromptCard({
  row,
  canWrite,
  onActivate,
}: {
  row: AdminAiPromptRow;
  canWrite: boolean;
  onActivate?: () => void;
}) {
  return (
    <article
      className={styles.region}
      aria-label={`${CAPABILITY_LABEL[row.capability]} ${row.version}`}
    >
      <h2 className="t-title-3">
        {CAPABILITY_LABEL[row.capability]} {row.version}{' '}
        {row.active ? (
          <StatusPill tone="success" icon={CircleCheck} label={AI_ADMIN_COPY.active} />
        ) : null}
      </h2>
      <p className="t-small">
        Owner {row.owner}, stored {shortDate(row.created_at)}
      </p>
      <details>
        <summary>System text</summary>
        <pre className={aiStyles.outputData}>{row.system}</pre>
      </details>
      <details>
        <summary>Template text</summary>
        <pre className={aiStyles.outputData}>{row.template}</pre>
      </details>
      {canWrite && !row.active ? (
        <Button size="sm" variant="secondary" onClick={onActivate}>
          {AI_ADMIN_COPY.makeActive}
        </Button>
      ) : null}
    </article>
  );
}

/**
 * ARD 13 prompt versions (prompt 13 E "Staff console" 3 and 4): read the stored versions and make
 * one active through `POST /admin/ai/settings` `prompt_activation`, with a reason and a diff.
 * New prompt text is written only in reviewed seed files.
 */
export function PromptVersions({
  rows,
  view,
  canWrite,
}: {
  rows: AdminAiPromptRow[];
  view: AdminAiSettingsView | null;
  canWrite: boolean;
}) {
  const toast = useToast();
  const [list, setList] = useState(rows);
  const [patch, setPatch] = useState<AdminAiSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = Object.fromEntries(
    list.filter((r) => r.active).map((r) => [r.capability, r.version]),
  );
  const base: AdminAiSettingsView | null = view
    ? { ...view, active_prompts: { ...view.active_prompts, ...active } }
    : null;

  async function confirm(reason: string) {
    if (!patch?.prompt_activation) return;
    setSaving(true);
    setError(null);
    try {
      await adminSend('POST', '/ai/settings', patch, Empty, reason);
      const { capability, version } = patch.prompt_activation;
      setList(
        list.map((r) =>
          r.capability === capability ? { ...r, active: r.version === version } : r,
        ),
      );
      setPatch(null);
      toast(AI_ADMIN_COPY.saved);
    } catch (err) {
      if (!isSignedOut(err)) setError(saveProblem(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div data-testid="ai-prompts">
      {list.map((r) => (
        <PromptCard
          key={r.id}
          row={r}
          canWrite={canWrite}
          onActivate={() => {
            setError(null);
            setPatch({ prompt_activation: { capability: r.capability, version: r.version } });
          }}
        />
      ))}
      <ReasonDialog
        open={patch !== null}
        title="Make this prompt version active?"
        body={<DiffPreview rows={patch && base ? settingsDiff(base, patch) : []} />}
        confirmLabel={AI_ADMIN_COPY.makeActive}
        confirmLoadingLabel="Saving"
        level="C1"
        submitting={saving}
        error={error}
        onConfirm={(reason) => void confirm(reason)}
        onClose={() => setPatch(null)}
      />
    </div>
  );
}
