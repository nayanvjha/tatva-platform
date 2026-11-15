import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { IdeasGrid, WEB_IDEAS_COPY as C } from '@/components/ideas/IdeasGrid';
import styles from '@/components/ideas/ideas.module.css';
import { NotAvailable } from '@/components/states/NotAvailable';
import { NOT_AVAILABLE_COPY } from '@/lib/web-features';
import { ideasOn, readIdea, readRelated } from '@/lib/web-ideas';

export const metadata: Metadata = {
  title: 'Idea | Tatva',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

/** EC-I-10 web idea detail (EC-007): the photo, who made it, and related ideas. No prices. */
export default async function IdeaPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await ideasOn())) {
    return (
      <NotAvailable
        title={NOT_AVAILABLE_COPY.title}
        code={NOT_AVAILABLE_COPY.code}
        action={<Link href="/">{NOT_AVAILABLE_COPY.action}</Link>}
      >
        {NOT_AVAILABLE_COPY.body}
      </NotAvailable>
    );
  }
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [res, related] = await Promise.all([readIdea(id), readRelated(id)]);
  if (res.kind !== 'ok') notFound();
  const idea = res.data;
  return (
    <article className={styles.page}>
      <Link href="/ideas">{C.back}</Link>
      <section className={styles.detail}>
        {/* eslint-disable-next-line @next/next/no-img-element -- immutable public image route */}
        <img
          src={idea.image.w800 ?? idea.image.display}
          alt={idea.image.alt}
          width={idea.image.width ?? undefined}
          height={idea.image.height ?? undefined}
          className={styles.detailImage}
        />
        <h1 className="t-title-1">{idea.project_title}</h1>
        {idea.caption ? <p>{idea.caption}</p> : null}
        <p>
          {C.by(idea.professional.display_name)}.{' '}
          <Link href={`/professionals/${idea.professional.slug}`}>{C.professional}</Link>
        </p>
        {idea.is_sample ? <p className="t-small">{C.sample}</p> : null}
      </section>
      {related.kind === 'ok' && related.data.data.length > 0 ? (
        <section aria-labelledby="related">
          <h2 id="related" className="t-title-2">
            {C.related}
          </h2>
          <IdeasGrid ideas={related.data.data} />
        </section>
      ) : null}
    </article>
  );
}
