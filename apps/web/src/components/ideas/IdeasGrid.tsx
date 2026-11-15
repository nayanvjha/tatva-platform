import {
  INSPIRATION_LABEL,
  type Idea,
  type InspirationBudgetBand,
  type InspirationHomeType,
  type InspirationRoomSize,
} from '@tatva/contracts';
import Link from 'next/link';
import styles from './ideas.module.css';

/** EC-I-10 words, shared with the app's meaning (no prices, no product names). PROPOSED. */
export const WEB_IDEAS_COPY = {
  title: 'Ideas',
  lede: 'Real rooms by verified professionals. Save them in the Tatva app.',
  sample: 'Sample',
  by: (name: string) => `By ${name}`,
  more: 'More ideas',
  empty: 'No ideas match these filters yet.',
  clear: 'Clear filters',
  failed: "We couldn't load ideas. Try again in a moment.",
  filters: 'Filter by home, budget and size',
  filtersHelp: 'Only projects the professional tagged are shown.',
  related: 'Related ideas',
  back: 'All ideas',
  professional: 'See the professional',
} as const;

export interface WebBands {
  home_type?: InspirationHomeType;
  budget?: InspirationBudgetBand;
  room_size?: InspirationRoomSize;
}

/** The query string for the web feed: tag filters and a cursor only (no free text). */
export function ideasHref(bands: WebBands, cursor?: string | null): string {
  const p = new URLSearchParams();
  if (bands.home_type) p.set('home_type', bands.home_type);
  if (bands.budget) p.set('budget', bands.budget);
  if (bands.room_size) p.set('room_size', bands.room_size);
  if (cursor) p.set('cursor', cursor);
  const q = p.toString();
  return q ? `/ideas?${q}` : '/ideas';
}

export function IdeaCard({ idea }: { idea: Idea }) {
  return (
    <li className={styles.card}>
      <Link href={`/ideas/${idea.id}`} className={styles.cardLink}>
        {/* eslint-disable-next-line @next/next/no-img-element -- immutable public image route */}
        <img
          src={idea.image.w400 ?? idea.image.display}
          alt={idea.image.alt}
          width={idea.image.width ?? undefined}
          height={idea.image.height ?? undefined}
          loading="lazy"
          className={styles.image}
        />
        <span className={styles.meta}>
          <span>{WEB_IDEAS_COPY.by(idea.professional.display_name)}</span>
          {idea.is_sample ? <span className={styles.sample}>{WEB_IDEAS_COPY.sample}</span> : null}
        </span>
      </Link>
    </li>
  );
}

export function IdeasGrid({ ideas }: { ideas: readonly Idea[] }) {
  return (
    <ul className={styles.grid}>
      {ideas.map((i) => (
        <IdeaCard key={i.id} idea={i} />
      ))}
    </ul>
  );
}

/** The three tag filters as plain links (works without script); one choice per group. */
export function BandLinks({ bands }: { bands: WebBands }) {
  const groups = [
    ['home_type', 'Home type', INSPIRATION_LABEL.home_type],
    ['budget', 'Budget', INSPIRATION_LABEL.budget],
    ['room_size', 'Room size', INSPIRATION_LABEL.room_size],
  ] as const;
  return (
    <nav aria-label={WEB_IDEAS_COPY.filters} className={styles.filters}>
      <p className="t-small">{WEB_IDEAS_COPY.filtersHelp}</p>
      {groups.map(([key, label, values]) => (
        <div key={key} className={styles.group} role="group" aria-label={label}>
          <span className={styles.groupLabel}>{label}</span>
          {Object.entries(values).map(([value, text]) => {
            const on = bands[key] === value;
            return (
              <Link
                key={value}
                href={ideasHref({ ...bands, [key]: on ? undefined : value })}
                className={on ? `${styles.chip} ${styles.chipOn}` : styles.chip}
                aria-current={on ? 'true' : undefined}
              >
                {text}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
