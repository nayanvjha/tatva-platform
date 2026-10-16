import { PageHeader } from '@/components/admin/PageHeader';
import styles from '@/components/admin/console.module.css';
import local from './editor.module.css';
import { crumb } from './EditorHeader';

/**
 * ADM-14 editor, loading (admin shell 31.7): the breadcrumb is real; skeleton title and version
 * line, skeleton fields and three skeleton service rows.
 */
export default function CategoryLoading() {
  return (
    <div aria-busy="true">
      <span className="visually-hidden">Loading the category</span>
      <div aria-hidden="true">
        <PageHeader
          eyebrow={crumb}
          title={<span className={local.skeletonTitle} />}
          description={<span className={local.skeletonLine} />}
        />
      </div>
      <div className={styles.cols} aria-hidden="true">
        <div className={styles.region}>
          {[0, 1, 2].map((i) => (
            <div key={i} className={local.skeletonField}>
              <span className={local.skeletonLabel} />
              <span className={local.skeletonBox} />
            </div>
          ))}
        </div>
        <div className={styles.region}>
          <p className="t-title-3">Services</p>
          {[0, 1, 2].map((i) => (
            <div key={i} className={local.skeletonRow}>
              <span className={local.skeletonName} />
              <span className={local.skeletonPill} />
              <span className={local.skeletonSwitch} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
