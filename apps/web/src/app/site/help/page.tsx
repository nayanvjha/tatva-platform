import { ECOSYSTEM_HELP } from '@tatva/contracts';
import type { Metadata } from 'next';
import styles from './help.module.css';

export const metadata: Metadata = {
  title: 'Help: how Tatva AI works and what the labels mean | Tatva',
  description: 'How Tatva AI works, and what each label on designs, products and estimates means.',
};

/**
 * EC-X-05 Help on the web (EC-003): "How Tatva AI works" and "What the labels mean", the same words
 * as the app (`ECOSYSTEM_HELP` in `@tatva/contracts`). Static; no sign-in needed.
 */
export default function HelpPage() {
  const { ai, labels } = ECOSYSTEM_HELP;
  return (
    <article className={styles.page}>
      <h1 className="t-display">{ECOSYSTEM_HELP.title}</h1>
      <section aria-labelledby="help-ai" className={styles.section}>
        <h2 id="help-ai" className="t-title-1">
          {ai.title}
        </h2>
        <ul className={styles.lines}>
          {ai.lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="help-labels" className={styles.section}>
        <h2 id="help-labels" className="t-title-1">
          {labels.title}
        </h2>
        {labels.sections.map((s) => (
          <section key={s.title} className={styles.group} aria-label={s.title}>
            <h3 className="t-title-3">{s.title}</h3>
            {s.intro ? <p>{s.intro}</p> : null}
            <dl className={styles.terms}>
              {s.terms.map((t) => (
                <div key={t.term} className={styles.term}>
                  <dt>{t.term}</dt>
                  <dd>{t.meaning}</dd>
                </div>
              ))}
            </dl>
            {s.footer ? <p className={styles.footer}>{s.footer}</p> : null}
          </section>
        ))}
      </section>
    </article>
  );
}
