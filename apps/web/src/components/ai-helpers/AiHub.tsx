'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { featureState, helperCards, hubPanel, needsConsent, type HelperCard } from './ai-model';
import { CONSENT, FRAME, HELPER, HUB, WORKSPACE_HUB_CARD } from './copy';
import { AiFrame, type AiContext } from './AiFrame';
import { StatePanel, UsageLine } from './parts';
import { WALL_HUB_CARD } from '@/components/wall-studio/copy';
import { WALL_PATH } from '@/components/wall-studio/paths';
import { WORKSPACE_PATH } from '@/components/ai-workspace/paths';
import { AI_HUB_PATH } from './paths';
import styles from './ai.module.css';

/**
 * Web AI-01 "Design with Tatva AI": every helper with its state, behind the same switches as the phone
 * app. A helper whose flag is off is not listed; one that is on but has no AI provider key says
 * "Not set up yet" and does nothing. Professionals see why the homeowner helpers are not theirs.
 */
export function AiHubPage() {
  return (
    <AiFrame title={HUB.title} here={AI_HUB_PATH} back={false}>
      {(ctx) => <HubBody ctx={ctx} />}
    </AiFrame>
  );
}

export function HubBody({ ctx }: { ctx: AiContext }) {
  const panel = hubPanel({
    features: ctx.features,
    status: ctx.status,
    role: ctx.role,
    suspended: ctx.suspended,
    declined: ctx.declined,
  });
  const cards = ctx.suspended
    ? []
    : helperCards({ features: ctx.features, status: ctx.status, role: ctx.role });
  // Wall Studio (web "Design your wall"): homeowners only, while room redesign is not off.
  const wallState = featureState(ctx.features, 'ai_redesign');
  const showWall = !ctx.suspended && ctx.role === 'homeowner' && wallState !== 'off';
  // ARD 04A: "AI Redesign" while the workspace flag is not off; "not on yet" while image AI is not set up.
  const showWorkspace =
    !ctx.suspended &&
    ctx.role === 'homeowner' &&
    featureState(ctx.features, 'ai_workspace') !== 'off';
  return (
    <>
      <div className={styles.header}>
        <p className="t-title-2">{HUB.headline}</p>
        <p className={styles.lede}>{HUB.lead}</p>
      </div>
      {ctx.role === 'professional' ? (
        <section className={styles.section} aria-labelledby="ai-pro">
          <h2 id="ai-pro" className="t-title-3">
            {FRAME.professionalTitle}
          </h2>
          <p className={styles.lede}>{FRAME.professionalBody}</p>
        </section>
      ) : null}
      {panel ? (
        <StatePanel
          state={panel}
          action={
            panel === 'consent_declined' ? (
              <Button variant="secondary" size="sm" onClick={ctx.openConsent}>
                {CONSENT.turnOn}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {ctx.role === 'homeowner' && !ctx.suspended && needsConsent(ctx.status) && !ctx.declined ? (
        <div>
          <Button variant="secondary" onClick={ctx.openConsent}>
            {HUB.reviewConsent}
          </Button>
        </div>
      ) : null}
      <section className={styles.section} aria-labelledby="ai-helpers">
        <h2 id="ai-helpers" className="t-title-3">
          {HUB.helpers}
        </h2>
        <ul className={styles.list}>
          {showWorkspace ? <WorkspaceRow on={wallState === 'on'} /> : null}
          {showWall ? <WallRow on={wallState === 'on'} /> : null}
          {cards.map((c) => (
            <HelperRow key={c.id} card={c} ctx={ctx} />
          ))}
        </ul>
      </section>
      <p className={styles.meta}>{HUB.honesty}</p>
    </>
  );
}

/** The "Design your wall" card: it opens the Wall Studio intro, which explains its own state. */
function WallRow({ on }: { on: boolean }) {
  return (
    <li className={styles.row} data-helper="wall" data-state={on ? 'ready' : 'not_set_up'}>
      <div className={styles.rowTop}>
        <Link href={WALL_PATH}>{WALL_HUB_CARD.title}</Link>
        <span className={styles.badge}>{on ? WALL_HUB_CARD.ready : WALL_HUB_CARD.notOn}</span>
      </div>
      <span className={styles.meta}>{WALL_HUB_CARD.sub}</span>
    </li>
  );
}

/** The "Tatva AI Redesign" row: it opens the workspace, which explains its own state (guest preview too). */
function WorkspaceRow({ on }: { on: boolean }) {
  return (
    <li className={styles.row} data-helper="workspace" data-state={on ? 'ready' : 'not_set_up'}>
      <div className={styles.rowTop}>
        <Link href={WORKSPACE_PATH}>{WORKSPACE_HUB_CARD.title}</Link>
        <span className={styles.badge}>
          {on ? WORKSPACE_HUB_CARD.ready : WORKSPACE_HUB_CARD.notOn}
        </span>
      </div>
      <span className={styles.meta}>{WORKSPACE_HUB_CARD.sub}</span>
    </li>
  );
}

function HelperRow({ card, ctx }: { card: HelperCard; ctx: AiContext }) {
  const router = useRouter();
  const words = HELPER[card.id];
  const stateLabel = HELPER.state[card.state];
  const startNeedsConsent = card.id === 'room' || card.id === 'brief';
  return (
    <li className={styles.row} data-helper={card.id} data-state={card.state}>
      <div className={styles.rowTop}>
        {card.href ? (
          <Link
            href={card.href}
            onClick={(e) => {
              // Consent comes before the first AI use, as on the phone (68.4).
              if (startNeedsConsent && needsConsent(ctx.status)) {
                e.preventDefault();
                const href = card.href!;
                ctx.withConsent(() => router.push(href));
              }
            }}
          >
            {words.title}
          </Link>
        ) : (
          <span className={styles.rowTitle}>{words.title}</span>
        )}
        <span className={styles.badge}>{stateLabel}</span>
      </div>
      <span className={styles.meta}>
        {card.state === 'not_set_up' ? HELPER.notSetUpLine : words.sub}
      </span>
      <UsageLine status={card.usage} />
    </li>
  );
}
