'use client';

import type {
  SupplierHome,
  SupplierProductList,
  SupplierProfile,
  SupplierProfileFields,
  SupplierTeam,
} from '@tatva/contracts';
import { CATALOGUE_CATEGORY_LABEL, type CatalogueCategory } from '@tatva/contracts';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Field, TextAreaField } from '@/components/ui/Field';
import type { MemberResult } from '@/lib/member-api';
import { SUPPLIER_COPY as C } from './copy';
import {
  SUPPLIER_ENQUIRIES_PATH,
  SUPPLIER_IMPORTS_PATH,
  SUPPLIER_NEW_IMPORT_PATH,
  SUPPLIER_PRODUCTS_PATH,
  SUPPLIER_PROFILE_PATH,
} from './paths';
import {
  proposeProfile,
  supplierError,
  supplierHome,
  supplierProducts,
  supplierProfile,
  supplierTeam,
} from './supplier-client';
import styles from './supplier.module.css';
import { ProductModels } from './VariantModels';

export type Loaded<T> =
  { kind: 'loading' } | { kind: 'failed'; message: string } | { kind: 'ok'; data: T };

/** Loads one supplier read; `reload` runs it again (after a write, or a "Try again"). */
const loadedFrom = <T,>(r: MemberResult<T>): Loaded<T> =>
  r.ok ? { kind: 'ok', data: r.data } : { kind: 'failed', message: supplierError(r) };

/** Loads one supplier read; `reload` runs it again (after a write, or a "Try again"). */
export function useSupplierRead<T>(read: () => Promise<MemberResult<T>>) {
  const [state, setState] = useState<Loaded<T>>({ kind: 'loading' });
  const reload = useCallback(() => {
    void read().then((r) => setState(loadedFrom(r)));
  }, [read]);
  useEffect(() => {
    let live = true;
    void read().then((r) => {
      if (live) setState(loadedFrom(r));
    });
    return () => {
      live = false;
    };
  }, [read]);
  return [state, reload, setState] as const;
}

export function LoadState<T>({
  state,
  retry,
  children,
}: {
  state: Loaded<T>;
  retry: () => void;
  children: (data: T) => ReactNode;
}) {
  if (state.kind === 'loading') return <p role="status">{C.loading}</p>;
  if (state.kind === 'failed')
    return (
      <div role="alert" className={styles.section}>
        <p>{state.message}</p>
        <div>
          <Button variant="secondary" onClick={retry}>
            {C.retry}
          </Button>
        </div>
      </div>
    );
  return <>{children(state.data)}</>;
}

const cityName = (slug: string) =>
  slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

// EC-SU-01 home and EC-SU-07 insights ------------------------------------------------------------

export function SupplierHomeView() {
  const [state, reload] = useSupplierRead(supplierHome);
  return (
    <LoadState state={state} retry={reload}>
      {(h: SupplierHome) => {
        const lines: { text: string; href: string }[] = [];
        if (h.products.rejected)
          lines.push({ text: C.home.rejected(h.products.rejected), href: SUPPLIER_PRODUCTS_PATH });
        if (h.imports_with_problems)
          lines.push({
            text: C.home.problems(h.imports_with_problems),
            href: SUPPLIER_IMPORTS_PATH,
          });
        if (h.enquiries_waiting)
          lines.push({ text: C.home.waiting(h.enquiries_waiting), href: SUPPLIER_ENQUIRIES_PATH });
        if (h.imports_running)
          lines.push({ text: C.home.running(h.imports_running), href: SUPPLIER_IMPORTS_PATH });
        if (h.products.in_review)
          lines.push({ text: C.home.inReview(h.products.in_review), href: SUPPLIER_PRODUCTS_PATH });
        if (h.profile_waiting)
          lines.push({ text: C.home.profileWaiting, href: SUPPLIER_PROFILE_PATH });
        return (
          <>
            <header className={styles.header}>
              <h1 className="t-title-1">{C.home.title(h.organisation.name)}</h1>
              <p className={styles.lede}>{C.home.status[h.organisation.status]}</p>
            </header>
            <section className={styles.section} aria-labelledby="attention">
              <h2 id="attention" className="t-title-2">
                {C.home.attention}
              </h2>
              {lines.length === 0 ? (
                <p className={styles.meta}>{C.home.nothing}</p>
              ) : (
                <ul className={styles.list}>
                  {lines.map((l) => (
                    <li key={l.text} className={styles.row}>
                      <Link href={l.href}>{l.text}</Link>
                    </li>
                  ))}
                </ul>
              )}
              {h.can_upload ? (
                <p>
                  <Link href={SUPPLIER_NEW_IMPORT_PATH}>{C.nav.upload}</Link>
                </p>
              ) : (
                <p className={styles.help}>{C.home.noUpload}</p>
              )}
            </section>
            <section className={styles.section} aria-labelledby="insights">
              <h2 id="insights" className="t-title-2">
                {C.home.insights}
              </h2>
              <p>
                {C.home.approved(h.products.approved)}. {C.home.insightsLine(h.enquiries_total)}
              </p>
              <p className={styles.help}>{C.home.notCounted}</p>
            </section>
          </>
        );
      }}
    </LoadState>
  );
}

// EC-SU-05 products ------------------------------------------------------------------------------

export function SupplierProductsView() {
  const [state, reload] = useSupplierRead(supplierProducts);
  return (
    <>
      <header className={styles.header}>
        <h1 className="t-title-1">{C.products.title}</h1>
        <p className={styles.lede}>{C.products.lede}</p>
        <p className={styles.help}>{C.products.noPrices}</p>
      </header>
      <LoadState state={state} retry={reload}>
        {(list: SupplierProductList) =>
          list.data.length === 0 ? (
            <div className={styles.section}>
              <p>{C.products.empty}</p>
              <p className={styles.meta}>
                {C.products.emptyLine} <Link href={SUPPLIER_NEW_IMPORT_PATH}>{C.nav.upload}</Link>
              </p>
            </div>
          ) : (
            <ul className={styles.list}>
              {list.data.map((p) => (
                <li key={p.id} className={styles.row}>
                  <div className={styles.rowTop}>
                    <strong>{p.name}</strong>
                    <span className={styles.badge}>{C.products.state[p.review_state]}</span>
                  </div>
                  <span className={styles.meta}>
                    {p.brand} ·{' '}
                    {CATALOGUE_CATEGORY_LABEL[p.category as CatalogueCategory] ?? p.category} ·{' '}
                    {C.products.sizes(p.sizes)} · {C.products.photos(p.images)}
                  </span>
                  {p.review_state === 'rejected' && p.review_note ? (
                    <span>{p.review_note}</span>
                  ) : null}
                  <ProductModels productId={p.id} />
                </li>
              ))}
            </ul>
          )
        }
      </LoadState>
    </>
  );
}

// EC-SU-02 company profile -----------------------------------------------------------------------

function ProfileFacts({ f }: { f: SupplierProfileFields }) {
  return (
    <dl className={styles.facts}>
      <div>
        <dt>{C.profile.about}</dt>
        <dd>{f.about ?? C.profile.none}</dd>
      </div>
      <div>
        <dt>{C.profile.areas}</dt>
        <dd>
          {f.service_areas.length ? f.service_areas.map(cityName).join(', ') : C.profile.none}
        </dd>
      </div>
      <div>
        <dt>{C.profile.delivery}</dt>
        <dd>{f.delivery_notes ?? C.profile.none}</dd>
      </div>
    </dl>
  );
}

/** Reads "gurugram, delhi" into slugs; null when one of them is not a short city name. */
export function areasFrom(text: string): string[] | null {
  const parts = text
    .split(',')
    .map((p) => p.trim().toLowerCase().replace(/\s+/g, '-'))
    .filter(Boolean);
  if (parts.some((p) => !/^[a-z0-9][a-z0-9-]{1,59}$/.test(p))) return null;
  return [...new Set(parts)].slice(0, 20);
}

function ProfileForm({ p, onSaved }: { p: SupplierProfile; onSaved: () => void }) {
  const start = p.waiting ?? p.published;
  const [about, setAbout] = useState(start.about ?? '');
  const [areas, setAreas] = useState(start.service_areas.join(', '));
  const [delivery, setDelivery] = useState(start.delivery_notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [areaError, setAreaError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const list = areasFrom(areas);
    if (!list) return setAreaError(C.profile.badArea);
    setAreaError(null);
    setBusy(true);
    setError(null);
    const r = await proposeProfile({
      about: about.trim() || null,
      service_areas: list,
      delivery_notes: delivery.trim() || null,
    });
    setBusy(false);
    if (!r.ok) return setError(supplierError(r));
    setDone(true);
    onSaved();
  };

  return (
    <form className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
      <TextAreaField
        label={C.profile.about}
        helper={C.profile.aboutHelp}
        value={about}
        maxLength={1000}
        rows={5}
        onChange={(e) => setAbout(e.target.value)}
      />
      <Field
        label={C.profile.areas}
        helper={C.profile.areasHelp}
        error={areaError}
        value={areas}
        onChange={(e) => setAreas(e.target.value)}
      />
      <TextAreaField
        label={C.profile.delivery}
        helper={C.profile.deliveryHelp}
        value={delivery}
        maxLength={500}
        rows={3}
        onChange={(e) => setDelivery(e.target.value)}
      />
      {error ? <p role="alert">{error}</p> : null}
      {done ? <p role="status">{C.profile.saved}</p> : null}
      <div className={styles.actions}>
        <Button type="submit" loading={busy} loadingLabel={C.profile.saving}>
          {C.profile.save}
        </Button>
      </div>
    </form>
  );
}

export function SupplierProfileView() {
  const [state, reload] = useSupplierRead(supplierProfile);
  return (
    <>
      <header className={styles.header}>
        <h1 className="t-title-1">{C.profile.title}</h1>
        <p className={styles.lede}>{C.profile.lede}</p>
      </header>
      <LoadState state={state} retry={reload}>
        {(p: SupplierProfile) => (
          <>
            <section className={styles.section} aria-labelledby="published">
              <h2 id="published" className="t-title-2">
                {C.profile.published}
              </h2>
              <ProfileFacts f={p.published} />
              <p className={styles.meta}>
                {C.profile.website}: {p.public_url ?? C.profile.none}. {C.profile.websiteHelp}
              </p>
            </section>
            {p.waiting ? (
              <section className={styles.section} aria-labelledby="waiting">
                <h2 id="waiting" className="t-title-2">
                  {C.profile.waiting}
                </h2>
                <ProfileFacts f={p.waiting} />
              </section>
            ) : null}
            {p.staff_note ? (
              <section className={styles.section} aria-labelledby="sent-back">
                <h2 id="sent-back" className="t-title-2">
                  {C.profile.sentBack}
                </h2>
                <p>{p.staff_note}</p>
              </section>
            ) : null}
            <ProfileForm p={p} onSaved={reload} />
          </>
        )}
      </LoadState>
    </>
  );
}

// EC-SU-08 team ----------------------------------------------------------------------------------

export function SupplierTeamView() {
  const [state, reload] = useSupplierRead(supplierTeam);
  return (
    <>
      <header className={styles.header}>
        <h1 className="t-title-1">{C.team.title}</h1>
        <p className={styles.lede}>{C.team.lede}</p>
      </header>
      <LoadState state={state} retry={reload}>
        {(t: SupplierTeam) => (
          <ul className={styles.list}>
            {t.data.map((m) => (
              <li key={m.id} className={styles.row}>
                <div className={styles.rowTop}>
                  <strong>
                    {m.name ?? C.team.phone(m.phone_last4)}
                    {m.you ? ` (${C.team.you})` : ''}
                  </strong>
                  <span className={styles.badge}>
                    {m.role === 'owner' ? C.team.owner : C.team.member}
                  </span>
                </div>
                <span className={styles.meta}>
                  {C.team.phone(m.phone_last4)}
                  {m.status === 'invited' ? `. ${C.team.invited}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </LoadState>
    </>
  );
}
