'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  ArrowRight,
  CircleAlert,
  FileUp,
  FolderOpen,
  HardDrive,
  Images,
  Trash2,
} from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { PlanThumb } from './BriefWizard';
import { download, safeFileName } from './format';
import { loadRawPlan, type StoredPlanMeta } from './store';
import styles from './studio.module.css';

/**
 * BF-012: the words of the Simple home screen, by their `copy.md` key (BF-010 copy deck,
 * `TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/design-sheets/copy.md`).
 * Change them there first; the deck is the single source.
 */
export const HOME_COPY = {
  'brand.name': 'Tatva',
  'home.title': 'What would you like to build?',
  'home.welcome':
    'Tell Tatva about the home you want. Tatva asks only what it needs, then shows you designs you can change in your own words.',
  'home.ask_label': 'Describe your home in your own words',
  'home.ask_hint':
    'For example: a 3BHK house on a 30 by 40 feet plot, east facing, with a pooja room. Hindi or Hinglish is fine.',
  'home.submit': 'Start my design',
  'home.error_empty': 'Please describe your home first, or tap one of the examples.',
  'home.examples_title': 'Or start from one of these',
  'home.example.1': 'I want a beautiful 3BHK house for my family',
  'home.example.2': 'A 2BHK flat with an open kitchen',
  'home.example.3': 'A two-floor house on a 30 by 40 feet plot, east facing',
  'home.example.4':
    'A 4BHK house with a bedroom for my parents on the ground floor and parking for one car',
  'home.example.5': 'Teen kamre ka ghar chahiye, ek pooja room bhi',
  'home.continue': 'Continue my design',
  'home.continue_draft': 'Continue where I left off',
  'home.continue_title': 'Your designs',
  'home.continue_changed': 'Last changed {date}',
  'home.open': 'Open {project}',
  'home.open_visible': 'Open',
  'home.delete': 'Delete {project}',
  'home.unreadable': 'This plan could not be read. Download the saved file to keep it.',
  'home.unreadable_download': 'Download the saved file',
  'home.upload': 'Upload a plan I have',
  'home.examples': 'See examples',
  'home.other_ways': 'Other ways to start',
  'home.other.file': 'Open a Tatva plan file',
  'home.saving': 'Your designs are kept in this browser on this device only.',
  'home.saving_blocked':
    'This browser does not allow saving, so your design will be lost when you close the tab.',
  'save.device': 'Saved on this device only',
} as const;

const C = HOME_COPY;
export const HOME_EXAMPLES = [
  C['home.example.1'],
  C['home.example.2'],
  C['home.example.3'],
  C['home.example.4'],
  C['home.example.5'],
] as const;

/** The same limit as `PlanBriefReadRequest.text` (1 to 2,000 characters). */
export const ASK_MAX = 2_000;

/** "12 Nov 2026". */
export function changedDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * BF-012: the Simple home screen, "What would you like to build?" (bf-home sheet). It holds only
 * the words being typed; the mode, the saved plans and every start live in `PlanStudioApp`
 * (D-BF-0115), which passes them in. Submitting hands the words to `onAsk` (D-BF-0120).
 * BF-020: `onAsk` now starts or continues the draft conversation. With a draft, "Continue my
 * design" shows "Continue where I left off" first.
 */
export function HomeAsk({
  plans,
  canSave,
  onAsk,
  onOpen,
  onDelete,
  onUpload,
  onOtherWays,
  hasDraft = false,
  onContinueDraft,
  examplesHref = '/studio/plan/examples',
  scenes = {},
  notice = null,
}: {
  plans: readonly StoredPlanMeta[];
  canSave: boolean;
  onAsk: (text: string) => void;
  onOpen: (id: string, scene: PlanScene) => void;
  onDelete: (plan: StoredPlanMeta) => void;
  onUpload: () => void;
  onOtherWays: () => void;
  /** BF-020: a draft conversation is kept on this device. */
  hasDraft?: boolean;
  onContinueDraft?: () => void;
  examplesHref?: string;
  /** BF-080: each saved plan, read from the browser database by `PlanStudioApp` (null: damaged). */
  scenes?: Readonly<Record<string, PlanScene | null>>;
  /** BF-080: a storage note (private window, a design that could not be moved). */
  notice?: ReactNode;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState(false);
  const [showPlans, setShowPlans] = useState(false);
  const askRef = useRef<HTMLTextAreaElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const hintId = useId();
  const errorId = useId();
  const listId = useId();
  const hasPlans = plans.length > 0;
  const draft = hasDraft && onContinueDraft !== undefined;
  const canContinue = hasPlans || draft;

  // First load only: the ask box when nothing is saved yet, otherwise the heading.
  const hadPlansAtStart = useRef(canContinue);
  useEffect(() => {
    if (hadPlansAtStart.current) headingRef.current?.focus();
    else askRef.current?.focus();
  }, []);

  const submit = () => {
    const words = text.trim();
    if (!words) {
      setError(true);
      askRef.current?.focus();
      return;
    }
    setError(false);
    onAsk(words.slice(0, ASK_MAX));
  };

  return (
    <>
      <header className={styles.topbar}>
        <span className={styles.brand}>{C['brand.name']}</span>
      </header>
      <main className={styles.home}>
        <div className={styles.askInner}>
          {notice}
          <div className={styles.askHead}>
            <h1 ref={headingRef} tabIndex={-1} className={styles.askTitle}>
              {C['home.title']}
            </h1>
            <p className={styles.lede}>{C['home.welcome']}</p>
          </div>
          <form
            className={styles.askBox}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <label className={styles.askLabel} htmlFor={`${hintId}-ask`}>
              {C['home.ask_label']}
            </label>
            <p className={styles.askHint} id={hintId}>
              {C['home.ask_hint']}
            </p>
            <textarea
              ref={askRef}
              id={`${hintId}-ask`}
              className={`${styles.askField} ${error ? styles.inputError : ''}`}
              rows={4}
              maxLength={ASK_MAX}
              value={text}
              aria-describedby={error ? `${hintId} ${errorId}` : hintId}
              aria-invalid={error || undefined}
              onChange={(e) => {
                setText(e.target.value);
                if (error && e.target.value.trim()) setError(false);
              }}
            />
            <div role="alert" id={errorId} className={styles.askAlert}>
              {error ? (
                <p className={styles.askError}>
                  <CircleAlert size={16} aria-hidden="true" />
                  <span>{C['home.error_empty']}</span>
                </p>
              ) : null}
            </div>
            <button type="submit" className={`${styles.btnPrimary} ${styles.askSubmit}`}>
              {C['home.submit']}
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </form>
          <div className={styles.askGroup}>
            <p className={styles.askLabel} id={`${listId}-ex`}>
              {C['home.examples_title']}
            </p>
            <ul className={styles.askChips} aria-labelledby={`${listId}-ex`}>
              {HOME_EXAMPLES.map((s) => (
                <li key={s}>
                  <button
                    type="button"
                    className={styles.askChip}
                    onClick={() => {
                      setText(s);
                      setError(false);
                      askRef.current?.focus();
                    }}
                  >
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className={styles.askActions}>
            {canContinue ? (
              <button
                type="button"
                className={`${styles.btn} ${styles.askAction}`}
                aria-expanded={showPlans}
                aria-controls={listId}
                onClick={() => setShowPlans((v) => !v)}
              >
                <FolderOpen size={16} aria-hidden="true" />
                {C['home.continue']}
              </button>
            ) : null}
            <button
              type="button"
              className={`${styles.btn} ${styles.askAction}`}
              onClick={onUpload}
            >
              <FileUp size={16} aria-hidden="true" />
              {C['home.upload']}
            </button>
            <a className={`${styles.btn} ${styles.askAction}`} href={examplesHref}>
              <Images size={16} aria-hidden="true" />
              {C['home.examples']}
            </a>
          </div>
          {canContinue && showPlans ? (
            <section id={listId} className={styles.askGroup} aria-labelledby={`${listId}-t`}>
              <h2 id={`${listId}-t`} className={styles.h2}>
                {C['home.continue_title']}
              </h2>
              <p className={styles.askSave}>
                <HardDrive size={16} aria-hidden="true" />
                {C['save.device']}
              </p>
              {draft ? (
                <p>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.askAction}`}
                    onClick={onContinueDraft}
                  >
                    <ArrowRight size={16} aria-hidden="true" />
                    {C['home.continue_draft']}
                  </button>
                </p>
              ) : null}
              <ul className={styles.askPlans}>
                {plans.map((p) => (
                  <SavedPlan
                    key={p.id}
                    meta={p}
                    scene={scenes[p.id] ?? null}
                    onOpen={onOpen}
                    onDelete={onDelete}
                  />
                ))}
              </ul>
            </section>
          ) : null}
          <p className={styles.askOther}>
            <button
              type="button"
              className={`${styles.btnGhost} ${styles.askAction}`}
              aria-haspopup="dialog"
              onClick={onOtherWays}
            >
              {C['home.other_ways']}
            </button>
          </p>
          <p
            className={canSave ? styles.caption : styles.error}
            role={canSave ? undefined : 'status'}
          >
            {canSave ? C['home.saving'] : C['home.saving_blocked']}
          </p>
        </div>
      </main>
    </>
  );
}

function SavedPlan({
  meta,
  scene,
  onOpen,
  onDelete,
}: {
  meta: StoredPlanMeta;
  scene: PlanScene | null;
  onOpen: (id: string, scene: PlanScene) => void;
  onDelete: (plan: StoredPlanMeta) => void;
}) {
  return (
    <li className={styles.askPlan}>
      <div className={styles.askThumb}>
        {scene ? <PlanThumb scene={scene} label={meta.name} /> : null}
      </div>
      <div className={styles.askPlanText}>
        <span className={styles.cardTitle}>{meta.name}</span>
        <span className={styles.caption}>
          {C['home.continue_changed'].replace('{date}', changedDate(meta.updated_at))}
        </span>
        {!scene ? (
          <span className={styles.error} role="status">
            {C['home.unreadable']}{' '}
            <button
              type="button"
              className={styles.btn}
              onClick={() =>
                void loadRawPlan(meta.id).then((raw) => {
                  if (raw)
                    download(`${safeFileName(meta.name)}.unreadable.json`, 'application/json', raw);
                })
              }
            >
              {C['home.unreadable_download']}
            </button>
          </span>
        ) : null}
      </div>
      <div className={styles.row}>
        <button
          type="button"
          className={`${styles.btn} ${styles.askAction}`}
          disabled={!scene}
          aria-label={C['home.open'].replace('{project}', meta.name)}
          onClick={() => scene && onOpen(meta.id, scene)}
        >
          {C['home.open_visible']}
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${styles.askAction}`}
          aria-label={C['home.delete'].replace('{project}', meta.name)}
          onClick={() => onDelete(meta)}
        >
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}
