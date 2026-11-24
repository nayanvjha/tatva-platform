import { SiteImage } from '@/components/images/SiteImage';
import { SIZES } from '@/components/images/site-image';
import { captureFor, type CaptureModule } from '@/content/site/captures';
import styles from './site.module.css';

/**
 * G-04 task 8 and section 5: a real capture of the app with its source line, or nothing. There
 * are no mock screens: a module with no stored capture renders no picture at all.
 */
export function CaptureBlock({
  module,
  sizes = SIZES.half,
}: {
  module: CaptureModule;
  sizes?: string;
}) {
  const c = captureFor(module);
  if (!c) return null;
  return (
    <figure className={styles.capture} data-testid={`capture-${module}`}>
      <SiteImage fileId={c.file_id} alt={c.alt} ratio="landscape" sizes={sizes} />
      <figcaption className={`${styles.credit} t-caption`}>{c.source}</figcaption>
    </figure>
  );
}
