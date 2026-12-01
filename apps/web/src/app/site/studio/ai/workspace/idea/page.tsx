import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { IdeaStartPage } from '@/components/ai-workspace/IdeaStudio';
import { categoryOf } from '@/components/ai-workspace/idea-model';
import { memberSignInOn } from '@/lib/web-features';

/** AI3-07 "Start from an idea" (`?category=furniture|ceiling|wall|exterior`). Never indexed. */
export const metadata: Metadata = {
  title: { absolute: 'Start from an idea | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!memberSignInOn(process.env)) notFound();
  const raw = (await searchParams).category;
  return <IdeaStartPage category={categoryOf(Array.isArray(raw) ? raw[0] : raw)} />;
}
