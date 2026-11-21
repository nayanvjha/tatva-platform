'use client';

import type { SupplierMe } from '@tatva/contracts';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { buttonClass } from '@/components/ui/button-class';
import { SUPPLIER_COPY as C } from './copy';
import {
  SUPPLIER_ENQUIRIES_PATH,
  SUPPLIER_IMPORTS_PATH,
  SUPPLIER_NEW_IMPORT_PATH,
  SUPPLIER_PATH,
  SUPPLIER_PRODUCTS_PATH,
  SUPPLIER_PROFILE_PATH,
  SUPPLIER_SIGN_IN_PATH,
  SUPPLIER_TEAM_PATH,
} from './paths';
import { readSupplier, type SupplierState } from './supplier-client';
import styles from './supplier.module.css';

export type SupplierSection =
  'home' | 'products' | 'upload' | 'imports' | 'enquiries' | 'profile' | 'team';

const NAV: { key: SupplierSection; href: string; label: string }[] = [
  { key: 'home', href: SUPPLIER_PATH, label: C.nav.home },
  { key: 'products', href: SUPPLIER_PRODUCTS_PATH, label: C.nav.products },
  { key: 'upload', href: SUPPLIER_NEW_IMPORT_PATH, label: C.nav.upload },
  { key: 'imports', href: SUPPLIER_IMPORTS_PATH, label: C.nav.imports },
  { key: 'enquiries', href: SUPPLIER_ENQUIRIES_PATH, label: C.nav.enquiries },
  { key: 'profile', href: SUPPLIER_PROFILE_PATH, label: C.nav.profile },
  { key: 'team', href: SUPPLIER_TEAM_PATH, label: C.nav.team },
];

/**
 * EC-017 (D-EC-14, D-EC-1703): the frame of every supplier page. It reads `GET /supplier/me` and
 * shows the page only for a live member; otherwise it says plainly why (switched off, signed out,
 * or not a supplier member), with the way forward. Membership is checked again by the API on every
 * call, so this is a courtesy, not the guard.
 */
export function SupplierShell({
  section,
  next,
  children,
}: {
  section: SupplierSection;
  /** Where sign-in returns to. */
  next: string;
  children: (me: SupplierMe) => ReactNode;
}) {
  const [state, setState] = useState<SupplierState>({ kind: 'loading' });
  useEffect(() => {
    let live = true;
    void readSupplier().then((s) => {
      if (live) setState(s);
    });
    return () => {
      live = false;
    };
  }, []);

  if (state.kind === 'loading')
    return (
      <main className={styles.page}>
        <p role="status">{C.loading}</p>
      </main>
    );
  if (state.kind === 'off')
    return (
      <main className={styles.page}>
        <h1 className="t-title-1">{C.off}</h1>
        <p className={styles.lede}>{C.offBody}</p>
        <p>
          <Link href="/">Go home</Link>
        </p>
      </main>
    );
  if (state.kind === 'signed_out')
    return (
      <main className={styles.page}>
        <h1 className="t-title-1">{C.area}</h1>
        <p className={styles.lede}>{C.signedOut}</p>
        <p>
          <Link
            className={buttonClass('primary')}
            href={`${SUPPLIER_SIGN_IN_PATH}?next=${encodeURIComponent(next)}`}
          >
            {C.signIn}
          </Link>
        </p>
      </main>
    );
  if (state.kind === 'failed')
    return (
      <main className={styles.page}>
        <p role="alert">{state.message}</p>
        <p>
          <a href={next}>{C.retry}</a>
        </p>
      </main>
    );
  if (state.kind === 'not_member')
    return (
      <main className={styles.page}>
        <h1 className="t-title-1">{C.notMember}</h1>
        <p className={styles.lede}>{C.notMemberBody}</p>
      </main>
    );
  return (
    <main className={styles.page}>
      <p className={styles.meta}>
        {C.area} · {state.me.organisation.name}
      </p>
      <nav aria-label={C.area} className={styles.nav}>
        {NAV.map((n) => (
          <Link key={n.key} href={n.href} aria-current={n.key === section ? 'page' : undefined}>
            {n.label}
          </Link>
        ))}
      </nav>
      {children(state.me)}
    </main>
  );
}
