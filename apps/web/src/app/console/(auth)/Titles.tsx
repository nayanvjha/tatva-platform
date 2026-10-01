import type { ReactNode } from 'react';
import styles from './auth.module.css';

export function Titles({ title, lede }: { title: string; lede: ReactNode }) {
  return (
    <div className={styles.titles}>
      <span className={styles.rule} aria-hidden="true" />
      <h1 className="t-title-1">{title}</h1>
      <p className={styles.lede}>{lede}</p>
    </div>
  );
}
