'use client';

/*
 * AI3-07 "Start from an idea": a picture with no photo, in four categories (furniture, ceiling, wall,
 * exterior). The form is a short structured brief; the API compiles it with Tatva's stored prompt
 * and rules and starts an `image_generate` run; the results open in the workspace at
 * `/studio/ai/workspace/idea/<runId>`, read every 2 s (the shared job-status hook) until the run ends.
 * Every picture is a "Visual idea" and carries "Made with Tatva AI". Behind `features.image_generate`:
 * with the flag off the entry is not shown and the route answers 404; with no image key it answers
 * "not set up" and the words say so.
 */

import {
  CONCEPT_CATEGORIES,
  CONCEPT_SUBJECTS,
  type AiImageRun,
  type ConceptCategory,
  type WorkspaceRun,
} from '@tatva/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { needsConsent } from '@/components/ai-helpers/ai-model';
import type { AiContext } from '@/components/ai-helpers/AiFrame';
import { buttonClass } from '@/components/ui/button-class';
import { Button } from '@/components/ui/Button';
import { Field, SelectField, TextAreaField } from '@/components/ui/Field';
import { useOnline } from '@/components/ui/useOnline';
import { fileSrc } from '@/components/wall-studio/paths';
import { NotAvailable } from '@/components/states/NotAvailable';
import { useJobStatus } from '@/lib/use-job-status';
import { NOT_AVAILABLE_COPY } from '@/lib/web-features';
import { DesignStatusChip } from './DesignStatusChip';
import {
  CATEGORY_WORDS,
  IDEA_COPY,
  SUBJECT_WORDS,
  bodyFromDraft,
  emptyDraft,
  ideaOn,
  runState,
  type IdeaDraft,
} from './idea-model';
import { WORKSPACE_PATH, ideaPath, ideaRunPath } from './paths';
import { readImageRun, startConcept } from './studio-client';
import { WorkspaceFrame } from './WorkspaceFrame';
import { errorLine, runErrorLine } from './workspace-model';
import styles from './workspace.module.css';

/** The workspace home's entry: four category links, shown only while the flag is not off. */
export function IdeaEntry({ features }: { features: AiContext['features'] }) {
  if (!ideaOn(features)) return null;
  return (
    <section className={styles.panel} aria-labelledby="ws-idea" data-idea-entry>
      <h2 id="ws-idea" className="t-title-3">
        {IDEA_COPY.entryTitle}
      </h2>
      <p className={styles.lede}>{IDEA_COPY.entryBody}</p>
      <ul className={styles.chips} role="list">
        {CONCEPT_CATEGORIES.map((c) => (
          <li key={c}>
            <Link className={styles.chip} href={ideaPath(c)} data-category={c}>
              {CATEGORY_WORDS[c].title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The brief form. */
export function IdeaStart({ ai, initial }: { ai: AiContext; initial: ConceptCategory }) {
  const router = useRouter();
  const online = useOnline();
  const [draft, setDraft] = useState<IdeaDraft>(() => emptyDraft(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<IdeaDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const pick = (category: ConceptCategory) =>
    setDraft((d) => ({ ...emptyDraft(category), count: d.count }));

  async function send() {
    const body = bodyFromDraft(draft);
    if (!body) return setError(errorLine({ code: 'VALIDATION_FAILED', details: {} }));
    setBusy(true);
    setError(null);
    const r = await startConcept(body);
    setBusy(false);
    if (!r.ok) return setError(errorLine(r));
    router.push(ideaRunPath(r.data.run_id));
  }
  const submit = () => {
    if (needsConsent(ai.status)) ai.withConsent(() => void send());
    else void send();
  };

  return (
    <div className={styles.home} data-tatva-theme="workspace">
      <header className={styles.homeHeader}>
        <div>
          <h1 className="t-display">{IDEA_COPY.title}</h1>
          <p className={styles.lede}>{IDEA_COPY.lede}</p>
        </div>
      </header>
      <form
        className={styles.panel}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <fieldset className={styles.dialogFields}>
          <legend className={styles.label}>{IDEA_COPY.category}</legend>
          <div className={styles.chips} role="radiogroup" aria-label={IDEA_COPY.category}>
            {CONCEPT_CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={draft.category === c}
                className={styles.chip}
                onClick={() => pick(c)}
              >
                {CATEGORY_WORDS[c].title}
              </button>
            ))}
          </div>
          <p className={styles.meta}>{CATEGORY_WORDS[draft.category].sub}</p>
        </fieldset>
        <SelectField
          label={IDEA_COPY.subject}
          value={draft.subject}
          onChange={(e) => set({ subject: e.target.value })}
        >
          {CONCEPT_SUBJECTS[draft.category].map((s) => (
            <option key={s} value={s}>
              {SUBJECT_WORDS[s] ?? s}
            </option>
          ))}
        </SelectField>
        <Field
          label={IDEA_COPY.style}
          placeholder={IDEA_COPY.stylePlaceholder}
          maxLength={60}
          value={draft.style}
          onChange={(e) => set({ style: e.target.value })}
        />
        <Field
          label={IDEA_COPY.materials}
          helper={IDEA_COPY.materialsHelp}
          value={draft.materials}
          onChange={(e) => set({ materials: e.target.value })}
        />
        <Field
          label={IDEA_COPY.colours}
          helper={IDEA_COPY.coloursHelp}
          value={draft.colours}
          onChange={(e) => set({ colours: e.target.value })}
        />
        <TextAreaField
          label={IDEA_COPY.notes}
          maxLength={500}
          rows={3}
          value={draft.notes}
          onChange={(e) => set({ notes: e.target.value })}
        />
        <SelectField
          label={IDEA_COPY.count}
          value={String(draft.count)}
          onChange={(e) => set({ count: Number(e.target.value) })}
        >
          {[1, 2, 3, 4].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </SelectField>
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
        {online ? null : <p className={styles.meta}>{IDEA_COPY.offline}</p>}
        <div>
          <Button type="submit" disabled={busy || !online}>
            {busy ? IDEA_COPY.starting : IDEA_COPY.start}
          </Button>
        </div>
      </form>
      <p>
        <Link href={WORKSPACE_PATH}>{IDEA_COPY.back}</Link>
      </p>
    </div>
  );
}

/** The results, read every 2 s until the run ends. */
export function IdeaRun({ runId }: { runId: string }) {
  const [first, setFirst] = useState<AiImageRun | null | 'missing' | 'lost'>(null);
  const poll = useJobStatus<AiImageRun>({
    read: async () => ((r) => (r.ok ? r.data : null))(await readImageRun(runId)),
    terminal: (x) => runState(x) !== 'working',
    signature: (x) => `${x.status}:${x.outputs.length}`,
  });

  useEffect(() => {
    let live = true;
    void readImageRun(runId).then((r) => {
      if (!live) return;
      // Only a 404 is "not found"; any other failed read is "could not check".
      setFirst(r.ok ? r.data : r.status === 404 ? 'missing' : 'lost');
      if (r.ok && runState(r.data) === 'working') poll.start();
    });
    return () => {
      live = false;
      poll.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per run
  }, [runId]);

  const polled =
    poll.poll.kind === 'done' || poll.poll.kind === 'polling' || poll.poll.kind === 'stalled'
      ? poll.poll.data
      : null;
  const run: AiImageRun | null =
    polled ?? (first && first !== 'missing' && first !== 'lost' ? first : null);

  if (first === 'missing' || (first === 'lost' && !polled))
    return (
      <div className={styles.home} data-tatva-theme="workspace">
        <p className={styles.error} role="alert">
          {first === 'missing' ? IDEA_COPY.notFound : IDEA_COPY.lost}
        </p>
        <Link href={WORKSPACE_PATH}>{IDEA_COPY.back}</Link>
      </div>
    );
  const state = run ? runState(run) : 'working';
  const line =
    poll.poll.kind === 'stalled'
      ? IDEA_COPY.stalled
      : state === 'working'
        ? IDEA_COPY.working
        : state === 'failed' && run
          ? runErrorLine(run as unknown as WorkspaceRun)
          : IDEA_COPY[state];
  const category = run?.concept_category;
  const subject = category ? CATEGORY_WORDS[category].title : IDEA_COPY.title;

  return (
    <div className={styles.home} data-tatva-theme="workspace" data-run-state={state}>
      <header className={styles.homeHeader}>
        <div>
          <h1 className="t-display">{subject}</h1>
          <p className={styles.lede} role="status" aria-live="polite">
            {line}
          </p>
        </div>
      </header>
      <DesignStatusChip status={run?.design_status ?? 'visual_concept'} />
      <ul className={styles.cards} role="list">
        {(run?.outputs ?? []).map((o, i) => (
          <li key={o.output_id} className={styles.card}>
            {o.file_id ? (
              <img
                className={styles.cardImage}
                src={fileSrc(o.file_id)}
                alt={IDEA_COPY.pictureAlt(i + 1, subject)}
              />
            ) : (
              <div className={styles.cardPlaceholder} />
            )}
            <span className={styles.meta}>{IDEA_COPY.madeWith}</span>
          </li>
        ))}
      </ul>
      {state !== 'working' ? (
        <p className={styles.chips}>
          <Link className={buttonClass('primary')} href={ideaPath(category)}>
            {IDEA_COPY.another}
          </Link>
          <Link className={buttonClass('secondary')} href={WORKSPACE_PATH}>
            {IDEA_COPY.back}
          </Link>
        </p>
      ) : null}
    </div>
  );
}

/** `/studio/ai/workspace/idea`: members only (a guest is sent to sign in by the frame). */
export function IdeaStartPage({ category }: { category: ConceptCategory }) {
  return (
    <WorkspaceFrame title={IDEA_COPY.title} here={ideaPath(category)} allowGuest={false}>
      {(ctx) =>
        ctx.guest ? null : ideaOn(ctx.features) ? (
          <IdeaStart ai={ctx.ai} initial={category} />
        ) : (
          <IdeaOff />
        )
      }
    </WorkspaceFrame>
  );
}

/** `/studio/ai/workspace/idea/<runId>`: the caller's own run only (another member's is 404). */
export function IdeaRunPage({ runId }: { runId: string }) {
  return (
    <WorkspaceFrame title={IDEA_COPY.title} here={ideaRunPath(runId)} allowGuest={false}>
      {(ctx) => (ctx.guest ? null : <IdeaRun runId={runId} />)}
    </WorkspaceFrame>
  );
}

function IdeaOff() {
  return (
    <NotAvailable
      title={NOT_AVAILABLE_COPY.title}
      code={NOT_AVAILABLE_COPY.code}
      action={<Link href={WORKSPACE_PATH}>{IDEA_COPY.back}</Link>}
    >
      {NOT_AVAILABLE_COPY.body}
    </NotAvailable>
  );
}
