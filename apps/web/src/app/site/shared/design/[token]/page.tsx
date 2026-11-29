import { SharedDesign } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DesignPlanDrawing } from '@/components/sharing/DesignPlanDrawing';
import { ShareOpened } from '@/components/sharing/ShareOpened';
import { SHARE_TOKEN } from '@/components/sharing/share-check';
import styles from '@/components/sharing/design-share.module.css';
import { publicRead } from '@/lib/public-api';

/**
 * G-03 task 2: a room design project shared as a view-only link. The API route existed
 * (`GET /design/shared/:token`, auth optional) but no web page did, so a link holder without the
 * app had nowhere to go. Read on the server; no sign-in; never indexed; the token keeps its case
 * (`TOKEN_PATH_PREFIXES`) and never leaves as a referrer. A missing, revoked or malformed link is
 * a 404 with "This link is private or has expired." (`../../not-found.tsx`).
 */
export const metadata: Metadata = {
  title: { absolute: 'A room design shared with you | Tatva' },
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const dynamic = 'force-dynamic';

const metres = (mm: number) => `${(mm / 1000).toFixed(2)} m`;

export default async function SharedDesignRoute({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  if (!SHARE_TOKEN.test(token)) notFound();
  const res = await publicRead(`/design/shared/${encodeURIComponent(token)}`, SharedDesign);
  if (res.kind === 'gone' || (res.kind === 'failed' && res.status >= 400 && res.status < 500))
    notFound();
  if (res.kind !== 'ok')
    throw new Error(`shared design ${res.kind === 'failed' ? res.status : ''}`);
  const d = res.data;
  const room = d.scene.room;
  const estimated = room.width.state !== 'site_verified' || room.depth.state !== 'site_verified';
  return (
    <article className={styles.page} data-testid="design-share-view">
      <ShareOpened result="shown" />
      <p className={styles.banner} role="note">
        Shared with you to look at. You cannot change it.
      </p>
      <h1 className="t-title-1">{d.title}</h1>
      <p className={styles.meta}>
        {room.name}: {metres(room.width.value_mm)} by {metres(room.depth.value_mm)}
        {estimated ? ' (sizes not measured on site)' : ''}
      </p>
      <DesignPlanDrawing scene={d.scene} />
      {d.scene.objects.length > 0 ? (
        <section aria-labelledby="design-items">
          <h2 id="design-items" className="t-title-3">
            In this design
          </h2>
          <ul className={styles.items}>
            {d.scene.objects.map((o) => (
              <li key={o.id}>
                {o.label}: {metres(o.width_mm)} by {metres(o.depth_mm)}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className={styles.meta}>No furniture placed yet.</p>
      )}
      {d.attribution ? <p className={styles.note}>{d.attribution.line}</p> : null}
      <p className={styles.note}>
        A layout idea, not a measured drawing or a plan to build from. Check sizes on site.
      </p>
      <Link href="/">Make your own on Tatva</Link>
    </article>
  );
}
