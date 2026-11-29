import { TaxonomyKind, type TaxonomyNode } from '@tatva/contracts';
import { notFound, permanentRedirect } from 'next/navigation';
import { collectionForNode, FAMILY_TITLES, readTree } from './web-collections';

/**
 * G-07: resolve `/collections/{family}/{node}[/{child}]` to its live node and the taxonomy
 * collection that lists it. A retired path 301s to its replacement; anything else unknown is 404.
 */
export async function resolveNode(family: string, node: string, child?: string) {
  const k = TaxonomyKind.safeParse(family);
  if (!k.success) notFound();
  const tree = await readTree();
  if (tree.kind !== 'ok') notFound();
  const path = [family, node, child].filter(Boolean).join('/');
  const retired = tree.data.retired.find((r) => r.path === path);
  if (retired?.replacement_path) permanentRedirect(`/collections/${retired.replacement_path}`);
  const top: TaxonomyNode | undefined = tree.data.data.find(
    (n) => n.kind === k.data && n.slug === node,
  );
  if (!top) notFound();
  const leaf = child ? top.children.find((c) => c.slug === child) : null;
  if (child && !leaf) notFound();
  const collection = await collectionForNode(`${family}/${node}`);
  if (!collection) notFound();
  return {
    family: k.data,
    familyTitle: FAMILY_TITLES[k.data],
    top,
    leaf,
    collection,
    path: `/collections/${path}`,
    title: leaf ? `${top.title}: ${leaf.title}` : top.title,
    description: leaf?.description ?? top.description,
  };
}
