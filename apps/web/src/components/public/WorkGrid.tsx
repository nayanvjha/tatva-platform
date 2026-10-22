import type { PublicProjectSummary } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import Link from 'next/link';
import { imagePath } from '@/lib/public-paths';
import { PROFILE } from './copy';
import styles from './public.module.css';

/** "Kitchen · 8 photos": the summary carries no locality or year (D-P8-78). */
export function projectSummaryMeta(p: Pick<PublicProjectSummary, 'room_type' | 'image_count'>) {
  return [p.room_type ? ROOM_LABEL[p.room_type] : null, PROFILE.photos(p.image_count)]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The Work section on WEB-PROFILE: each public project as a link to its page, its cover in a
 * fixed 4:3 box on the sunken ground so nothing shifts while it loads. The section stays when
 * every project is hidden and says so.
 */
export function WorkGrid({
  projects,
  hrefFor,
}: {
  projects: readonly PublicProjectSummary[];
  hrefFor: (projectId: string) => string;
}) {
  return (
    <section className={styles.section} aria-labelledby="work-title">
      <h2 id="work-title" className="t-title-2">
        {PROFILE.work}
      </h2>
      {projects.length === 0 ? (
        <p className="t-secondary">{PROFILE.noWork}</p>
      ) : (
        <ul className={styles.workGrid}>
          {projects.map((p, i) => (
            <li key={p.id}>
              <Link href={hrefFor(p.id)} className={styles.workLink}>
                <span className={styles.frame43}>
                  {p.cover ? (
                    // eslint-disable-next-line @next/next/no-img-element -- signed redirect route, sizes from variants_meta
                    <img
                      src={imagePath(p.cover.file_id)}
                      alt={p.cover.alt}
                      width={p.cover.width ?? undefined}
                      height={p.cover.height ?? undefined}
                      loading={i === 0 ? 'eager' : 'lazy'}
                      decoding="async"
                    />
                  ) : null}
                </span>
                <h3 className={`t-title-3 ${styles.workTitle}`}>{p.title}</h3>
                <span className={`t-small ${styles.tertiary}`}>{projectSummaryMeta(p)}</span>
                {p.ai_edited ? <AiTag /> : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The AI-edited Tag (QA-21), with the full declaration for assistive technology (D-P8-42). */
export function AiTag() {
  return (
    <span className={styles.tag} title={PROFILE.aiEditedLong}>
      <span aria-hidden="true">{PROFILE.aiEdited}</span>
      <span className="visually-hidden">{PROFILE.aiEditedLong}</span>
    </span>
  );
}
