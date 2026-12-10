'use client';

import type { Style } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { CheckboxField, Field } from '@/components/ui/Field';
import { Banner } from '@/components/ui/Status';
import { aiError, createBrief, readRun, readStyles } from './ai-client';
import {
  aiErrorView,
  type AiErrorView,
  type BriefAnswers,
  briefBody,
  briefMissing,
  EMPTY_ANSWERS,
  featureState,
  readAnalysis,
} from './ai-model';
import { AiFrame, type AiContext } from './AiFrame';
import { BRIEF, BRIEF_NEEDS, BRIEF_TIMES, HELPER, ROOMS, slugName } from './copy';
import { ErrorView, StatePanel, UsageLine } from './parts';
import { AI_NEW_BRIEF_PATH, aiBriefPath, newBriefFromReading } from './paths';
import styles from './ai.module.css';

export function BriefFormPage({ from }: { from: string | null }) {
  return (
    <AiFrame title={BRIEF.title} here={from ? newBriefFromReading(from) : AI_NEW_BRIEF_PATH}>
      {(ctx) => <BriefForm ctx={ctx} from={from} />}
    </AiFrame>
  );
}

const toggle = (list: string[], v: string) =>
  list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

/**
 * Web AI-05 design brief, the questions: the phone's five steps on one form (room, style, needs,
 * what must stay, timeline; no budget question while MVP-D-043 is open, D-TB-24). A room reading
 * prefills the room and offers its furniture as things that must stay. Consent comes first.
 */
export function BriefForm({ ctx, from }: { ctx: AiContext; from: string | null }) {
  const router = useRouter();
  const [a, setA] = useState<BriefAnswers>(EMPTY_ANSWERS);
  const [styleList, setStyleList] = useState<Style[] | null>(null);
  const [keepChoices, setKeepChoices] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<string | null>(null);
  const [error, setError] = useState<AiErrorView | null>(null);

  useEffect(() => {
    let live = true;
    void readStyles().then((r) => live && setStyleList(r.ok ? r.data.data : []));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!from) return;
    let live = true;
    void readRun(from).then((r) => {
      if (!live || !r.ok) return;
      const view = readAnalysis(r.data);
      if (!view) return;
      setKeepChoices(view.analysis.visible_furniture.map(slugName));
      if (view.room) setA((x) => ({ ...x, room: view.room }));
    });
    return () => {
      live = false;
    };
  }, [from]);

  const flag = featureState(ctx.features, 'design_brief');
  const usage = ctx.status?.capabilities.design_brief;
  const paused = !!ctx.status && (ctx.status.paused || !ctx.status.enabled);
  if (ctx.suspended) return <StatePanel state="account_restricted" />;
  if (ctx.role === 'professional') return <StatePanel state="not_set_up" />;
  if (flag !== 'on') return <StatePanel state="not_set_up" />;

  async function write() {
    setBusy(true);
    setError(null);
    const r = await createBrief(briefBody(a, from));
    setBusy(false);
    if (!r.ok) return setError(aiErrorView(r, aiError(r)));
    router.push(aiBriefPath(r.data.id));
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const why = briefMissing(a);
    setMissing(why);
    if (why) return;
    ctx.withConsent(() => void write());
  }

  return (
    <>
      {paused ? <StatePanel state="service_paused" /> : null}
      {usage?.remaining === 0 ? <StatePanel state="limit_reached" /> : null}
      <p className={styles.lede}>{HELPER.brief.sub}</p>
      <UsageLine status={usage} />
      <form className={styles.form} onSubmit={submit} noValidate>
        <fieldset className={styles.fieldset}>
          <legend className="t-title-3">{BRIEF.room}</legend>
          {from ? <p className={styles.meta}>{BRIEF.fromReading}</p> : null}
          <div className={styles.choices}>
            {ROOMS.map((r) => (
              <label key={r.value} className={styles.choice}>
                <input
                  type="radio"
                  name="room"
                  value={r.value}
                  checked={a.room === r.value}
                  onChange={() => setA({ ...a, room: r.value })}
                />
                {r.label}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className={styles.fieldset}>
          <legend className="t-title-3">{BRIEF.style}</legend>
          <p className={styles.meta}>{BRIEF.styleWhy}</p>
          {styleList && styleList.length === 0 ? (
            <p className={styles.meta}>{BRIEF.stylesNone}</p>
          ) : null}
          <div className={styles.choices}>
            {(styleList ?? []).map((s) => (
              <CheckboxField
                key={s.id}
                label={s.name}
                helper={s.descriptor ?? undefined}
                checked={a.styleIds.includes(s.id)}
                disabled={!a.styleIds.includes(s.id) && a.styleIds.length >= 2}
                onChange={() => setA({ ...a, styleIds: toggle(a.styleIds, s.id) })}
              />
            ))}
          </div>
        </fieldset>

        <fieldset className={styles.fieldset}>
          <legend className="t-title-3">{BRIEF.needs}</legend>
          <p className={styles.meta}>{BRIEF.needsWhy}</p>
          <div className={styles.choices}>
            {BRIEF_NEEDS.map((n) => (
              <CheckboxField
                key={n}
                label={n}
                checked={a.needs.includes(n)}
                onChange={() => setA({ ...a, needs: toggle(a.needs, n) })}
              />
            ))}
          </div>
          <Field
            label={BRIEF.needOwn}
            value={a.needOwn}
            maxLength={200}
            onChange={(e) => setA({ ...a, needOwn: e.target.value })}
          />
        </fieldset>

        <fieldset className={styles.fieldset}>
          <legend className="t-title-3">{BRIEF.keep}</legend>
          <p className={styles.meta}>{BRIEF.keepWhy}</p>
          <div className={styles.choices}>
            {[...keepChoices, BRIEF.nothing].map((k) => (
              <CheckboxField
                key={k}
                label={k}
                checked={a.keep.includes(k)}
                onChange={() =>
                  setA({
                    ...a,
                    keep:
                      k === BRIEF.nothing
                        ? a.keep.includes(k)
                          ? []
                          : [k]
                        : toggle(
                            a.keep.filter((x) => x !== BRIEF.nothing),
                            k,
                          ),
                  })
                }
              />
            ))}
          </div>
          <Field
            label={BRIEF.keepOwn}
            value={a.keepOwn}
            maxLength={200}
            onChange={(e) => setA({ ...a, keepOwn: e.target.value })}
          />
          <p className={styles.meta}>{BRIEF.keepLocked}</p>
        </fieldset>

        <fieldset className={styles.fieldset}>
          <legend className="t-title-3">{BRIEF.time}</legend>
          <p className={styles.meta}>{BRIEF.timeWhy}</p>
          <div className={styles.choices}>
            {BRIEF_TIMES.map((t) => (
              <label key={t.value} className={styles.choice}>
                <input
                  type="radio"
                  name="timeline"
                  value={t.value}
                  checked={a.timeline === t.value}
                  onChange={() => setA({ ...a, timeline: t.value })}
                />
                {t.label}
              </label>
            ))}
            <label className={styles.choice}>
              <input
                type="radio"
                name="timeline"
                value=""
                checked={a.timeline === null}
                onChange={() => setA({ ...a, timeline: null })}
              />
              {BRIEF.skipTime}
            </label>
          </div>
        </fieldset>

        {missing ? <Banner tone="warning" urgent title={missing} /> : null}
        <ErrorView error={error} />
        <div className={styles.actions}>
          <Button
            type="submit"
            loading={busy}
            loadingLabel={BRIEF.writing}
            disabled={paused || usage?.remaining === 0}
          >
            {BRIEF.write}
          </Button>
        </div>
      </form>
    </>
  );
}
