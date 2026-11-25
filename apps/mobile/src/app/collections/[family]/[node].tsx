import type { CollectionSummary } from '@tatva/contracts';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { CollectionList } from '@/components/collections/CollectionList';
import { CollectionsGate } from '@/components/collections/CollectionsGate';
import { COLLECTIONS } from '@/components/collections/copy';
import { ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { track } from '@/lib/analytics';
import { collectionFor, fromQuery, loadTree } from '@/lib/collections';

/**
 * G-08 COL-03: a node listing with its children as chips; deep link
 * `tatva://collections/{family}/{node}` (with `?node={child}` and the filters, as on the web).
 */
export default function NodeRoute() {
  const params = useLocalSearchParams<Record<string, string>>();
  const family = params.family ?? '';
  const node = params.node ?? '';
  const [found, setFound] = useState<{ collection: CollectionSummary; title: string } | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'gone' | 'error'>('loading');
  const query = Object.entries(params)
    .filter(([k]) => k !== 'family' && k !== 'node')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  useEffect(() => {
    let live = true;
    Promise.all([loadTree(), collectionFor(`${family}/${node}`)]).then(
      ([tree, collection]) => {
        if (!live) return;
        const n = tree.data.find((x) => x.kind === family && x.slug === node);
        if (!n || !collection) return setState('gone');
        setFound({ collection, title: n.title });
        setState('ready');
        track('collection_viewed', { kind: 'node' }, 'COL-03');
      },
      () => live && setState('error'),
    );
    return () => {
      live = false;
    };
  }, [family, node]);
  return (
    <CollectionsGate title={found?.title ?? COLLECTIONS.title}>
      {state === 'loading' ? <Skeleton preset="card" /> : null}
      {state === 'gone' ? <Text>{COLLECTIONS.noLonger}</Text> : null}
      {state === 'error' ? (
        <ErrorState title="Something went wrong" message="We couldn't load this." />
      ) : null}
      {state === 'ready' && found ? (
        <CollectionList
          collection={found.collection}
          title={found.title}
          initial={fromQuery(query)}
          returnTo={`/collections/${family}/${node}`}
        />
      ) : null}
    </CollectionsGate>
  );
}
