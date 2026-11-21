'use client';

import { ConversationPlan, SharedPlan } from '@tatva/contracts';
import {
  checksView,
  focusLevel,
  planElementNames,
  VASTU_GUIDANCE_LINE,
  vastuSectionView,
} from '@tatva/design';
import { useEffect, useMemo, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import { signInHref } from '../../sharing/return-path';
import { ChecksList } from '../ChecksList';
import { PlanThumb } from '../PlanThumb';
import { View3D } from '../View3D';
import styles from '../studio.module.css';
import { SHARED_VIEW_COPY as V } from './share-copy';

export type SharedSource =
  | { kind: 'token'; token: string }
  | { kind: 'conversation'; conversationId: string; planId: string };

type Loaded =
  | { kind: 'loading' }
  | { kind: 'stopped' }
  | { kind: 'sign_in' }
  | { kind: 'ready'; plan: SharedPlan; homeowner?: string | null; sentVersion?: number };

/**
 * BF-140 section 7 item 6 with DS-059 item 9 and DS-061 item 6: a plan shared with someone, in
 * beginner form. The plan, "See in 3D", the checks as BF-120 finding cards with the screening line,
 * and the Vastu summary when the plan has one. The banner says it is view only. No editing tools,
 * no conversation box and no Advanced switch. The link holder's read needs no sign-in; a
 * professional's read through a conversation needs Tatva sign-in on the web.
 */
export function SharedPlanView({ source }: { source: SharedSource }) {
  const [state, setState] = useState<Loaded>({ kind: 'loading' });
  const [view, setView] = useState<'2d' | '3d'>('2d');
  useEffect(() => {
    let live = true;
    const run = async () => {
      if (source.kind === 'token') {
        const r = await memberFetch(`/plans/shared/${source.token}`, SharedPlan);
        if (!live) return;
        setState(r.ok ? { kind: 'ready', plan: r.data } : { kind: 'stopped' });
        return;
      }
      const r = await memberFetch(
        `/plans/by-conversation/${source.conversationId}/${source.planId}`,
        ConversationPlan,
      );
      if (!live) return;
      if (r.ok)
        setState({
          kind: 'ready',
          plan: r.data,
          homeowner: r.data.homeowner_first_name,
          sentVersion: r.data.sent_version,
        });
      else setState({ kind: r.status === 401 ? 'sign_in' : 'stopped' });
    };
    void run();
    return () => {
      live = false;
    };
  }, [source]);

  const ready = state.kind === 'ready' ? state.plan : null;
  const level = ready?.scene.levels[0]?.id;
  const shown = useMemo(
    () => (ready && level ? focusLevel(ready.scene, level) : (ready?.scene ?? null)),
    [ready, level],
  );
  const checks = useMemo(
    () =>
      ready
        ? checksView(ready.scene, ready.findings, {
            today: new Date().toISOString().slice(0, 10),
            separateVastu: true,
          })
        : null,
    [ready],
  );
  const vastu = useMemo(() => (ready ? vastuSectionView(ready.scene) : null), [ready]);
  const names = useMemo(() => (ready ? planElementNames(ready.scene) : {}), [ready]);

  if (state.kind === 'loading')
    return (
      <p className={styles.muted} role="status">
        {V.loading}
      </p>
    );
  if (state.kind === 'sign_in')
    return (
      <div className={styles.sharedStopped}>
        <p className={styles.notice} role="alert">
          {V.sign_in}
        </p>
        {/* EC-018 (003a gap): sign in, then come back to this plan. */}
        <a
          className={`${styles.btn} ${styles.btnPrimary}`}
          href={signInHref(typeof window === 'undefined' ? '/' : window.location.pathname)}
        >
          {V.sign_in_button}
        </a>
      </div>
    );
  if (state.kind === 'stopped')
    return (
      <div className={styles.sharedStopped} data-testid="shared-stopped">
        <p>{source.kind === 'token' ? V.stopped : V.received_stopped}</p>
        <a className={styles.linkBtn} href="/studio/plan">
          {V.make_own}
        </a>
      </div>
    );
  const plan = state.plan;
  return (
    <div className={styles.sharedView} data-testid="shared-view">
      <p className={styles.sharedBanner} role="note" data-testid="shared-banner">
        {source.kind === 'conversation' && state.homeowner
          ? V.received_banner(state.homeowner)
          : V.banner}
      </p>
      <header className={styles.sharedHead}>
        <h1 className={styles.h2}>{plan.title}</h1>
        <span className={styles.muted}>{V.version(plan.version)}</span>
        {state.sentVersion && state.sentVersion !== plan.version ? (
          <span className={styles.muted}>{V.updated_since(state.sentVersion, plan.version)}</span>
        ) : null}
      </header>
      <div className={styles.shareRow}>
        <button
          type="button"
          className={styles.btn}
          aria-pressed={view === '3d'}
          onClick={() => setView((v) => (v === '2d' ? '3d' : '2d'))}
          disabled={plan.scene.walls.length === 0}
        >
          {view === '2d' ? V.see_3d : V.see_2d}
        </button>
      </div>
      <div className={styles.sharedPlan}>
        {view === '2d' || !shown ? (
          <PlanThumb scene={shown ?? plan.scene} label={plan.title} />
        ) : (
          <View3D
            plan={shown}
            mode="orbit"
            doc={plan.scene}
            levelId={level}
            onBack={() => setView('2d')}
          />
        )}
      </div>
      {checks ? (
        <section className={styles.sharedChecks} aria-label={V.checks}>
          <h2 className={styles.h3}>{V.checks}</h2>
          <ChecksList view={checks} names={names} onShowOnPlan={() => setView('2d')} />
        </section>
      ) : null}
      {vastu && vastu.state === 'ready' && vastu.label ? (
        <section className={styles.sharedChecks} aria-label={V.vastu} data-testid="shared-vastu">
          <h2 className={styles.h3}>{V.vastu}</h2>
          <p>{vastu.label_words ?? vastu.label}</p>
          <p className={styles.caption}>{VASTU_GUIDANCE_LINE}</p>
        </section>
      ) : null}
      {source.kind === 'conversation' ? <p className={styles.muted}>{V.pack_later}</p> : null}
      <a className={styles.linkBtn} href="/studio/plan">
        {V.make_own}
      </a>
    </div>
  );
}
