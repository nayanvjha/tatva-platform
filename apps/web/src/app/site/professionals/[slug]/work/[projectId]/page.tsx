import { ROOM_LABEL } from '@tatva/core';
import { Info } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { preload } from 'react-dom';
import { firstName, PROFILE } from '@/components/public/copy';
import { ActionBar, ActionCard } from '@/components/public/OpenInApp';
import { SamplePill, VerifiedPill } from '@/components/public/ProfileHeader';
import { ProjectGallery } from '@/components/public/ProjectGallery';
import { Avatar } from '@/components/ui/Avatar';
import { publicOrigin, storeLinks } from '@/lib/public-api';
import { cspNonce, isDesktop, loadProject } from '@/lib/public-pages';
import {
  NOT_AVAILABLE_TITLE,
  profilePath,
  projectDescription,
  projectGraph,
  projectPath,
  projectTitle,
  serializeJsonLd,
  shareImage,
} from '@/lib/seo';
import styles from '../../../profile.module.css';

type Params = { params: Promise<{ slug: string; projectId: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { projectId } = await params;
  const read = await loadProject(projectId);
  if (read.kind !== 'ok')
    return {
      title: { absolute: NOT_AVAILABLE_TITLE },
      robots: { index: false, follow: false },
      openGraph: { siteName: 'Tatva' },
    };
  const p = read.data;
  const origin = publicOrigin();
  const url = `${origin}${projectPath(p.professional.slug, p.id)}`;
  const title = projectTitle(p);
  const description = projectDescription(p);
  const cover = p.images.find((i) => i.id === p.cover_image_id) ?? p.images[0] ?? null;
  const image = shareImage(origin, cover);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    openGraph: {
      siteName: 'Tatva',
      type: 'website',
      locale: 'en_IN',
      title,
      description,
      url,
      images: [image],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [{ url: image.url, alt: image.alt }],
    },
  };
}

/**
 * The public project page (P8.4-02 with SEO-001's path `/professionals/{slug}/work/{id}`,
 * D-P8-04): the H-34 content order with the WEB-PROFILE parts. A slug that is not the
 * professional's current one redirects permanently; a project that is not public is the same
 * 404 as a profile (SEO-009).
 */
export default async function ProjectPage({ params }: Params) {
  const { slug, projectId } = await params;
  const read = await loadProject(projectId);
  if (read.kind === 'gone' || read.kind === 'moved') notFound();
  if (read.kind === 'failed') throw new Error('project_unavailable');
  const p = read.data;
  if (p.professional.slug !== slug) permanentRedirect(projectPath(p.professional.slug, p.id));
  const origin = publicOrigin();
  const nonce = await cspNonce();
  const desktop = await isDesktop();
  const stores = storeLinks();
  const name = p.professional.display_name;
  const first = firstName(name);
  const open = `tatva://professionals/${p.professional.slug}/work/${p.id}`;
  const share = `${origin}${projectPath(p.professional.slug, p.id)}`;
  const cover = p.images.find((i) => i.id === p.cover_image_id) ?? p.images[0] ?? null;
  if (cover) preload(cover.url, { as: 'image', fetchPriority: 'high' });
  // The cover leads the gallery so the largest image is the first one (SEO-010).
  const images = cover ? [cover, ...p.images.filter((i) => i.id !== cover.id)] : p.images;
  const facts = [
    p.room_type ? ROOM_LABEL[p.room_type] : null,
    p.locality?.name ?? null,
    p.year ? String(p.year) : null,
    PROFILE.photos(p.images.length),
  ].filter((f): f is string => !!f);

  return (
    <article className={styles.page}>
      <script
        type="application/ld+json"
        nonce={nonce}
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(projectGraph(origin, p)) }}
      />
      <div className={styles.layout}>
        <div className={styles.side}>
          <header className={styles.projectHead}>
            <h1 className="t-title-1">{p.title}</h1>
            {p.is_sample ? <SamplePill /> : null}
            <ul className={styles.facts} aria-label="Project facts">
              {facts.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            {p.ai_edited ? (
              <p className={styles.ai}>
                <Info size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                {PROFILE.aiEditedLong}
              </p>
            ) : null}
            {p.description ? <p className={`${styles.prose} t-body-lg`}>{p.description}</p> : null}
          </header>
          <div className={styles.sideCard}>
            <ActionCard
              href={open}
              firstName={first}
              shareUrl={share}
              stores={stores}
              desktop={desktop}
            />
          </div>
        </div>
        <div className={styles.main}>
          <ProjectGallery images={images} title={p.title} signedFirst />
          <Link href={profilePath(p.professional.slug)} className={styles.strip}>
            <Avatar name={name} size={40} decorative />
            <span className={styles.stripText}>
              <span className={styles.stripName}>{name}</span>
              <span className={styles.stripMeta}>{p.professional.primary_category.name}</span>
            </span>
            <VerifiedPill />
            <span className="visually-hidden">View profile</span>
          </Link>
        </div>
      </div>
      {desktop ? null : <ActionBar href={open} firstName={first} />}
    </article>
  );
}
