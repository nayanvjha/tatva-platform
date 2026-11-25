import type { ElementType, ReactNode } from 'react';
import type { TextRole, TextTone } from '../types';
import styles from './Text.module.css';

const ROLE_CLASS: Record<TextRole, string | undefined> = {
  'display-xl': styles.displayXl,
  'display-l': styles.displayL,
  display: styles.display,
  'title-1': styles.title1,
  'title-2': styles.title2,
  'title-3': styles.title3,
  'pull-quote': styles.pullQuote,
  'body-lg': styles.bodyLg,
  body: styles.body,
  small: styles.small,
  caption: styles.caption,
  credit: styles.credit,
  label: styles.label,
  eyebrow: styles.eyebrow,
};

const DEFAULT_ELEMENT: Partial<Record<TextRole, ElementType>> = {
  'display-xl': 'h1',
  'display-l': 'h2',
  display: 'h1',
  'title-1': 'h1',
  'title-2': 'h2',
  'title-3': 'h3',
  'pull-quote': 'blockquote',
  'body-lg': 'p',
  body: 'p',
};

/**
 * Text (G-01; the phone `Text` with a `role` prop on the web). Sets the type role from tokens.
 * `as` picks the element when the default (h1 for display, p for body, span otherwise) is wrong
 * for the page outline. `numeric` turns on tabular lining figures for measures and money.
 */
export function Text({
  role = 'body',
  tone,
  as,
  numeric = false,
  id,
  className,
  children,
}: {
  role?: TextRole;
  tone?: TextTone;
  as?: ElementType;
  numeric?: boolean;
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  const Element = as ?? DEFAULT_ELEMENT[role] ?? 'span';
  const toneClass = tone ? styles[`tone${tone[0]!.toUpperCase()}${tone.slice(1)}`] : '';
  return (
    <Element
      id={id}
      data-role={role}
      className={[
        styles.text,
        ROLE_CLASS[role],
        toneClass,
        numeric ? styles.numeric : '',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </Element>
  );
}
