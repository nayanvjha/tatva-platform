'use client';

import type { ReactNode } from 'react';
import { AiFrame, type AiContext } from '@/components/ai-helpers/AiFrame';
import { StatePanel } from '@/components/ai-helpers/parts';
import { WALL } from './copy';
import styles from './wall.module.css';

/**
 * The frame of every Wall Studio page: the web AI helpers' frame (sign-in, flags, AI status and the
 * consent dialog) in one narrow column. The redesign routes are for homeowners, so a professional
 * or a suspended account is told why before anything else shows. The API checks every call again.
 */
export function WallFrame({
  title,
  here,
  children,
}: {
  title: string;
  here: string;
  children: (ctx: AiContext) => ReactNode;
}) {
  return (
    <div className={styles.column}>
      <AiFrame title={title} here={here}>
        {(ctx) => <WallGate ctx={ctx}>{children}</WallGate>}
      </AiFrame>
    </div>
  );
}

export function WallGate({
  ctx,
  children,
}: {
  ctx: AiContext;
  children: (ctx: AiContext) => ReactNode;
}) {
  if (ctx.suspended) return <StatePanel state="account_restricted" />;
  if (ctx.role === 'professional')
    return (
      <section className={styles.card} aria-labelledby="wall-pro">
        <h2 id="wall-pro" className="t-title-3">
          {WALL.forHomeowners}
        </h2>
        <p className={styles.lede}>{WALL.forHomeownersBody}</p>
      </section>
    );
  return <>{children(ctx)}</>;
}
