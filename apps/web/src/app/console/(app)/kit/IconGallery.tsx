import {
  BrandMark,
  DRAWN_ICON_NAMES,
  ICON_CATEGORY,
  ICON_NAMES,
  Icon,
  iconPhase,
  isFillable,
  type IconCategory,
  type IconName,
} from '@tatva/icons/web';
import styles from './kit.module.css';

const CATEGORY_TITLE: Record<IconCategory, string> = {
  navigation: 'Navigation',
  actions: 'Actions',
  status: 'Status',
  canvas: 'Canvas tools',
  plan: 'Plan tools',
  editing: 'Editing tools',
  media: 'Media',
  tiles: 'Room, category and trade tiles',
  materials: 'Materials',
  commerce: 'Commerce',
  vastu: 'Compass and Vastu',
};

function Cell({ name }: { name: IconName }) {
  const tatva = iconPhase(name) === 'tatva';
  return (
    <li className={styles.iconCell} data-icon-cell={name} data-phase={iconPhase(name)}>
      <span className={styles.iconSamples}>
        <Icon name={name} size={24} />
        <Icon name={name} size={20} />
        <Icon name={name} size={16} />
        {isFillable(name) ? <Icon name={name} size={24} filled /> : null}
      </span>
      <span className="t-small">{name}</span>
      <span className={`t-caption ${tatva ? styles.iconTatva : styles.iconLegacy}`}>
        {tatva ? 'Tatva' : 'Legacy'}
      </span>
    </li>
  );
}

/**
 * G-02 icon gallery: every registry name with its phase. "Tatva" means the drawing passed the
 * grid checklist; "Legacy" means the Lucide stand-in still shows (ICON_SPECIFICATION.md section 9).
 */
export function IconGallery() {
  const groups = new Map<IconCategory, IconName[]>();
  for (const n of ICON_NAMES)
    groups.set(ICON_CATEGORY[n], [...(groups.get(ICON_CATEGORY[n]) ?? []), n]);
  return (
    <section className={styles.list} aria-labelledby="kit-icons" data-testid="kit-icons">
      <h2 id="kit-icons" className="t-title-3">
        Icons
      </h2>
      <p className="t-secondary">
        {ICON_NAMES.length} names: {DRAWN_ICON_NAMES.length} Tatva drawings,{' '}
        {ICON_NAMES.length - DRAWN_ICON_NAMES.length} legacy glyphs. Shown at 24, 20 and 16, and
        filled where a name has a selected state.
      </p>
      <div className={styles.row} aria-label="Brand marks">
        <BrandMark kind="wordmark" height={32} />
        <BrandMark kind="symbol" height={32} />
        <span className={styles.brandOnForest}>
          <BrandMark kind="wordmark" tone="ivory" height={32} />
        </span>
      </div>
      {[...groups].map(([cat, names]) => (
        <div key={cat} className={styles.list}>
          <h3 className="t-eyebrow">
            {CATEGORY_TITLE[cat]} ({names.length})
          </h3>
          <ul className={styles.iconGrid}>
            {names.map((n) => (
              <Cell key={n} name={n} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
