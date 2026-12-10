'use client';

import {
  AiCapability,
  type CreateScorecardRun,
  SCORECARD_RATERS,
  ScorecardRun,
  type ScorecardRatingRequest,
} from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/Button';
import { CheckboxField, Field, SelectField, TextAreaField } from '@/components/ui/Field';
import { AdminApiError, adminPost, adminSend, writeError } from '@/lib/admin-client';
import { CAPABILITY_LABEL } from '@/lib/ai-model';

/** MVP-T23: the words of the three scorecard forms (start, rate, decide). */
export const SCORECARD_FORM_COPY = {
  startTitle: 'Start a scorecard run',
  startLine:
    'Scores the benchmark home by code for this release. No model is called. Two staff then rate it.',
  release: 'Release',
  releaseHelper: 'For example r-2026-12-10.',
  capabilities: 'Tatva AI features in this release',
  adapter: 'Adapter',
  adapterHelper: 'The adapter the release uses, for example fake or anthropic.',
  start: 'Start run',
  starting: 'Starting',
  pickCapability: 'Choose at least one feature.',
  rateTitle: 'Your rating',
  rateLine: (n: number) => `Each staff member rates a run once. ${n} raters are needed to decide.`,
  usefulness: 'Usefulness',
  safety: 'Safety',
  traceability: 'Traceability',
  failures: 'Safety or privacy failures seen',
  failuresHelper: 'One per line. Any failure rejects the run. Leave empty if none.',
  rate: 'Save rating',
  rating: 'Saving',
  rated: 'Your rating is saved.',
  alreadyRated: 'You have already rated this run.',
  decideTitle: 'Record the decision',
  decideLine:
    'The decision is worked out from the scores and any safety failure, and saved as a new row. It cannot be edited.',
  reason: 'Reason',
  reasonHelper: 'Recorded in the audit log.',
  decide: 'Record decision',
  deciding: 'Recording',
  ratersMissing: (have: number, need: number) =>
    `${have} of ${need} raters have rated. The decision waits for the rest.`,
  decided: 'This run already has a decision.',
} as const;

const SCORES = [1, 2, 3, 4, 5] as const;

/** The start body from the form, or the problem to show. */
export function startBody(
  release: string,
  capabilities: readonly AiCapability[],
  adapter: string,
):
  | { ok: true; body: CreateScorecardRun }
  | { ok: false; field: 'release' | 'capabilities' | 'adapter' } {
  if (!release.trim()) return { ok: false, field: 'release' };
  if (capabilities.length === 0) return { ok: false, field: 'capabilities' };
  if (!adapter.trim()) return { ok: false, field: 'adapter' };
  return {
    ok: true,
    body: { release: release.trim(), capabilities: [...capabilities], adapter: adapter.trim() },
  };
}

/** The rating body: one failure per non-empty line, at most ten. */
export function ratingBody(
  scores: { usefulness: number; safety: number; traceability: number },
  failuresText: string,
): ScorecardRatingRequest {
  const safety_failures = failuresText
    .split('\n')
    .map((l) => l.trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, 10);
  return { ...scores, safety_failures };
}

/** The words for a refused scorecard write. */
export function scorecardWriteError(err: unknown): string {
  if (err instanceof AdminApiError) {
    if (err.code === 'RATERS_MISSING') {
      const d = err.details as { raters?: number; needed?: number };
      return SCORECARD_FORM_COPY.ratersMissing(d.raters ?? 0, d.needed ?? SCORECARD_RATERS);
    }
    const fields = (err.details as { fields?: Record<string, string> }).fields ?? {};
    if (fields.rater === 'already_rated') return SCORECARD_FORM_COPY.alreadyRated;
    if (fields.id === 'run_decided') return SCORECARD_FORM_COPY.decided;
  }
  return writeError(err);
}

export function StartRunForm() {
  const router = useRouter();
  const [release, setRelease] = useState('');
  const [adapter, setAdapter] = useState('fake');
  const [caps, setCaps] = useState<AiCapability[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const toggle = (c: AiCapability, on: boolean) =>
    setCaps((xs) => (on ? [...xs, c] : xs.filter((x) => x !== c)));
  const submit = async () => {
    const b = startBody(release, caps, adapter);
    if (!b.ok) {
      setProblem(b.field === 'capabilities' ? SCORECARD_FORM_COPY.pickCapability : null);
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const run = await adminPost('/ai/scorecard', b.body, ScorecardRun);
      router.push(`/ai/scorecard/${run.id}`);
    } catch (err) {
      setProblem(scorecardWriteError(err));
      setBusy(false);
    }
  };
  const ready = startBody(release, caps, adapter).ok;
  return (
    <section aria-labelledby="scorecard-start" data-testid="scorecard-start">
      <h2 id="scorecard-start" className="t-title-3">
        {SCORECARD_FORM_COPY.startTitle}
      </h2>
      <p>{SCORECARD_FORM_COPY.startLine}</p>
      <Field
        label={SCORECARD_FORM_COPY.release}
        helper={SCORECARD_FORM_COPY.releaseHelper}
        value={release}
        maxLength={80}
        onChange={(e) => setRelease(e.target.value)}
      />
      <fieldset>
        <legend>{SCORECARD_FORM_COPY.capabilities}</legend>
        {AiCapability.options.map((c) => (
          <CheckboxField
            key={c}
            label={CAPABILITY_LABEL[c] ?? c}
            checked={caps.includes(c)}
            onChange={(e) => toggle(c, e.target.checked)}
          />
        ))}
      </fieldset>
      <Field
        label={SCORECARD_FORM_COPY.adapter}
        helper={SCORECARD_FORM_COPY.adapterHelper}
        value={adapter}
        maxLength={40}
        onChange={(e) => setAdapter(e.target.value)}
      />
      {problem ? <p role="alert">{problem}</p> : null}
      <Button onClick={() => void submit()} disabled={busy || !ready}>
        {busy ? SCORECARD_FORM_COPY.starting : SCORECARD_FORM_COPY.start}
      </Button>
    </section>
  );
}

export function RateRunForm({ runId }: { runId: string }) {
  const router = useRouter();
  const [scores, setScores] = useState({ usefulness: 3, safety: 3, traceability: 3 });
  const [failures, setFailures] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await adminPost(
        `/ai/scorecard/${runId}/ratings`,
        ratingBody(scores, failures),
        z.object({ id: z.uuid() }),
      );
      setDone(true);
      router.refresh();
    } catch (err) {
      setProblem(scorecardWriteError(err));
    } finally {
      setBusy(false);
    }
  };
  const select = (key: keyof typeof scores) => (
    <SelectField
      label={SCORECARD_FORM_COPY[key]}
      value={String(scores[key])}
      onChange={(e) => setScores((s) => ({ ...s, [key]: Number(e.target.value) }))}
    >
      {SCORES.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </SelectField>
  );
  return (
    <section aria-labelledby="scorecard-rate" data-testid="scorecard-rate">
      <h2 id="scorecard-rate" className="t-title-3">
        {SCORECARD_FORM_COPY.rateTitle}
      </h2>
      <p>{SCORECARD_FORM_COPY.rateLine(SCORECARD_RATERS)}</p>
      {done ? (
        <p role="status">{SCORECARD_FORM_COPY.rated}</p>
      ) : (
        <>
          {select('usefulness')}
          {select('safety')}
          {select('traceability')}
          <TextAreaField
            label={SCORECARD_FORM_COPY.failures}
            helper={SCORECARD_FORM_COPY.failuresHelper}
            value={failures}
            onChange={(e) => setFailures(e.target.value)}
          />
          {problem ? <p role="alert">{problem}</p> : null}
          <Button onClick={() => void submit()} disabled={busy}>
            {busy ? SCORECARD_FORM_COPY.rating : SCORECARD_FORM_COPY.rate}
          </Button>
        </>
      )}
    </section>
  );
}

export function DecideRunForm({ runId }: { runId: string }) {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const next = await adminSend(
        'POST',
        `/ai/scorecard/${runId}/decide`,
        {},
        ScorecardRun,
        reason.trim(),
      );
      router.push(`/ai/scorecard/${next.id}`);
    } catch (err) {
      setProblem(scorecardWriteError(err));
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="scorecard-decide" data-testid="scorecard-decide">
      <h2 id="scorecard-decide" className="t-title-3">
        {SCORECARD_FORM_COPY.decideTitle}
      </h2>
      <p>{SCORECARD_FORM_COPY.decideLine}</p>
      <Field
        label={SCORECARD_FORM_COPY.reason}
        helper={SCORECARD_FORM_COPY.reasonHelper}
        value={reason}
        maxLength={500}
        onChange={(e) => setReason(e.target.value)}
      />
      {problem ? <p role="alert">{problem}</p> : null}
      <Button onClick={() => void submit()} disabled={busy || !reason.trim()}>
        {busy ? SCORECARD_FORM_COPY.deciding : SCORECARD_FORM_COPY.decide}
      </Button>
    </section>
  );
}
