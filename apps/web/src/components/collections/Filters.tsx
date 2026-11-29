import type { CollectionFacets } from '@tatva/contracts';
import Link from 'next/link';
import { buttonClass } from '@tatva/ui-web';
import type { filtersFromSearch } from '@/lib/web-collections';
import { FilterSheet } from './FilterSheet';
import styles from './collections.module.css';

type F = ReturnType<typeof filtersFromSearch>;

/**
 * G-07 task 4 (07 section 6): a plain GET form, so the query string holds the state, Back restores
 * it and it works without script. Options are the API's facet counts (an option with no item is
 * absent). Colour options are named, never colour alone. No price or budget filter (D-EC-0601).
 * Below 1024 px the form sits in a sheet that opens on demand.
 */
export function Filters({
  action,
  facets,
  f,
  showHomes,
}: {
  action: string;
  facets: CollectionFacets;
  f: F;
  showHomes: boolean;
}) {
  const group = (
    name: 'style' | 'colour' | 'material',
    label: string,
    options: CollectionFacets['style'],
  ) =>
    options.length ? (
      <fieldset className={styles.field}>
        <legend>{label}</legend>
        {options.map((o) => (
          <label key={o.slug} className={styles.check}>
            <input
              type="checkbox"
              name={name}
              value={o.slug}
              defaultChecked={(f[name] ?? []).includes(o.slug)}
            />{' '}
            {o.title} ({o.count})
          </label>
        ))}
      </fieldset>
    ) : null;
  return (
    <FilterSheet>
      <form action={action} method="get" className={styles.filters} data-testid="filters">
        {facets.nodes.length ? (
          <label className={styles.field}>
            Type
            <select name="node" defaultValue={f.node ?? ''}>
              <option value="">All</option>
              {facets.nodes.map((o) => (
                <option key={o.slug} value={o.slug}>
                  {o.title} ({o.count})
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {group('style', 'Style', facets.style)}
        {group('colour', 'Colour', facets.colour)}
        {group('material', 'Material', facets.material)}
        <label className={styles.field}>
          Room size
          <select name="room_size" defaultValue={f.room_size ?? ''}>
            <option value="">Any</option>
            <option value="small">Small</option>
            <option value="medium">Medium</option>
            <option value="large">Large</option>
          </select>
        </label>
        {showHomes ? (
          <label className={styles.field}>
            BHK
            <select name="bhk" defaultValue={f.bhk ?? ''}>
              <option value="">Any</option>
              {['1rk', '1bhk', '2bhk', '3bhk', '4bhk-and-above'].map((b) => (
                <option key={b} value={b}>
                  {b.toUpperCase().replace('-AND-ABOVE', ' and above')}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className={styles.check}>
          <input
            type="checkbox"
            name="real_projects_only"
            value="true"
            defaultChecked={f.real_projects_only === true}
          />{' '}
          Real projects only
        </label>
        <label className={styles.check}>
          <input type="checkbox" name="hide_ai" value="true" defaultChecked={f.hide_ai === true} />{' '}
          Hide Tatva AI images
        </label>
        <label className={styles.field}>
          Sort
          <select name="sort" defaultValue={f.sort ?? 'recommended'}>
            <option value="recommended">Recommended</option>
            <option value="newest">Newest</option>
            <option value="most_saved">Most saved</option>
          </select>
        </label>
        <button type="submit" className={buttonClass('primary', 'md')}>
          Apply
        </button>
        <Link href={action} className={buttonClass('tertiary', 'md')} prefetch={false}>
          Clear filters
        </Link>
      </form>
    </FilterSheet>
  );
}
