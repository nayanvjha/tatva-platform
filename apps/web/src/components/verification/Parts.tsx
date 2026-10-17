import { Clock } from 'lucide-react';
import Link from 'next/link';
import { useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { StatusPill } from '../ui/Status';
import { ageText, ageTooltip } from './age';
import styles from './verification.module.css';

/** Tag (kit k-tag): a neutral label inside a cell or a title ("Possible duplicate"). */
export function Tag({ children, dark = false }: { children: ReactNode; dark?: boolean }) {
  return <span className={`${styles.tag} ${dark ? styles.tagDark : ''}`}>{children}</span>;
}

/**
 * The two-line professional cell (ADM-03 x-who): the name as the row link with any Tags, then
 * the business name and an optional extra line in captions. Long names wrap; the table never
 * widens for them.
 */
export function ProfessionalCell({
  name,
  href,
  business,
  extra,
  narrow,
  tags = [],
}: {
  name: string;
  href?: string;
  business?: string | null;
  extra?: string | null;
  /** A line shown only below 1280, where a folded column moves into the cell (ADM-03 1024). */
  narrow?: string | null;
  tags?: string[];
}) {
  return (
    <span className={styles.who}>
      <span className={styles.whoName}>
        {href ? <Link href={href}>{name}</Link> : <span>{name}</span>}
        {tags.map((t) => (
          <Tag key={t}>{t}</Tag>
        ))}
      </span>
      {business ? <span className={styles.cap}>{business}</span> : null}
      {extra ? <span className={styles.cap}>{extra}</span> : null}
      {narrow ? <span className={`${styles.cap} ${styles.narrowOnly}`}>{narrow}</span> : null}
    </span>
  );
}

/** "Past 24 h": icon plus label, never colour alone; absence is the calm state. */
export function LatePill() {
  return <StatusPill tone="warning" icon={Clock} label="Past 24 h" />;
}

/**
 * The age cell (ADM-03 x-tip): tabular, and focusable so the tooltip with the exact time shows
 * on hover and on keyboard focus; the tooltip also describes the age for screen readers.
 */
export function AgeCell({
  seconds,
  submittedAt,
  replacedAt = null,
  tooltip,
}: {
  seconds: number;
  submittedAt: string;
  replacedAt?: string | null;
  /** Another moment for the tooltip ("Sent back Thu 1 Oct 2026, 5:00 pm" on Needs more). */
  tooltip?: string;
}) {
  const id = useId();
  return (
    <span className={styles.tipCell} tabIndex={0} aria-describedby={id}>
      {ageText(seconds)}
      <span id={id} role="tooltip" className={styles.tip}>
        {tooltip ?? ageTooltip(submittedAt, replacedAt)}
      </span>
    </span>
  );
}

/**
 * The case workspace (x-ws): Profile, Viewer and Checks side by side at 1280, two columns at
 * 1024, one column below; each part is a labelled region (x-region).
 */
export function Workspace({ columns = 3, children }: { columns?: 1 | 2 | 3; children: ReactNode }) {
  return (
    <div className={styles.ws} data-cols={columns}>
      {children}
    </div>
  );
}

export function Region({
  label,
  title,
  busy,
  children,
}: {
  label: string;
  title?: string;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={styles.region} aria-label={label} aria-busy={busy || undefined}>
      {title ? <h3 className="t-title-3">{title}</h3> : null}
      {children}
    </section>
  );
}

/** A labelled fact (x-fact): the caption label, then the value. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.fact}>
      <span className={styles.cap}>{label}</span>
      <span>{children}</span>
    </div>
  );
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return <p className={styles.eyebrow}>{children}</p>;
}

/**
 * The changed detail under re-review (x-compare): what is public now and what is proposed.
 * The public value stays until ops verify (D-P7-17).
 */
export function Comparison({
  field,
  from,
  to,
}: {
  field: string;
  from: string | null;
  to: string | null;
}) {
  return (
    <div className={styles.compare}>
      <p className={styles.cap}>Changed detail under re-review</p>
      <Fact label={`${field}, public now`}>{from ?? 'Not set'}</Fact>
      <Fact label={`${field}, proposed`}>{to ?? 'Removed'}</Fact>
    </div>
  );
}

/** "The professional will read" quote block (x-quote), or any labelled quote. */
export function Quote({
  label = 'The professional will read',
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  return (
    <p className={styles.quote}>
      <span className={styles.cap}>{label}</span>
      <span>{children}</span>
    </p>
  );
}

/** A radio row with an optional one-line meaning (kit K.radio with `sub`). */
export function RadioRow({
  label,
  sub,
  disabled,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string; sub?: string }) {
  return (
    <label className={styles.radio} data-disabled={disabled || undefined}>
      <input type="radio" disabled={disabled} {...input} />
      <span className={styles.radioText}>
        <span>{label}</span>
        {sub ? <span className={styles.cap}>{sub}</span> : null}
      </span>
    </label>
  );
}

/**
 * A row in Checks (x-row): the title and sub line, one pill at the end, the bronze edge on the
 * selected row, and the open control under it. `onSelect` makes the head a button.
 */
export function CheckRow({
  title,
  sub,
  pill,
  selected = false,
  onSelect,
  children,
}: {
  title: string;
  sub?: ReactNode;
  pill?: ReactNode;
  selected?: boolean;
  onSelect?: () => void;
  children?: ReactNode;
}) {
  const text = (
    <>
      <span className={styles.rowTitle}>{title}</span>
      {sub ? <span className={styles.cap}>{sub}</span> : null}
    </>
  );
  return (
    <div className={styles.row} data-on={selected || undefined}>
      <div className={styles.rowHead}>
        {onSelect ? (
          <button
            type="button"
            className={styles.rowHeadButton}
            aria-pressed={selected}
            onClick={onSelect}
          >
            {text}
          </button>
        ) : (
          <span className={styles.rowHeadButton}>{text}</span>
        )}
        {pill}
      </div>
      {children}
    </div>
  );
}
