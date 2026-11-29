'use client';

import {
  ConsentResult,
  HomeownerProfile,
  LegalNoticeList,
  LocalityList,
  Me,
  PersonName,
  WebRoleAddResult,
  type LegalNotice,
  type Locality,
} from '@tatva/contracts';
import { buttonClass } from '@tatva/ui-web';
import { useCallback, useEffect, useState } from 'react';
import styles from '@/components/site/site.module.css';
import { WELCOME_COPY as C } from '@/content/site/welcome';
import { memberFetch } from '@/lib/member-api';

export type WelcomeStep =
  'loading' | 'signed_out' | 'consent' | 'name' | 'role' | 'area' | 'pro' | 'done' | 'failed';

/** Which step a member is on, from `GET /me` alone (the same order as the phone). */
export function stepFor(me: Me): WelcomeStep {
  if (me.consent.required) return 'consent';
  if (!me.onboarding.name_done) return 'name';
  if (!me.onboarding.role_done) return 'role';
  if (me.roles.includes('homeowner') && me.onboarding.homeowner_done === false) return 'area';
  if (me.roles.includes('professional') && me.onboarding.professional_done === false) return 'pro';
  return 'done';
}

const TOTAL = 4;
const NUMBER: Partial<Record<WelcomeStep, number>> = {
  consent: 1,
  name: 2,
  role: 3,
  area: 4,
  pro: 4,
};

/**
 * G-04 task 7 (05_WEBSITE 4.14): the web twin of the phone's onboarding, on the existing routes
 * with the session cookie: consent (`POST /me/consents`), name (`PATCH /me`), role
 * (`PATCH /me/roles`, the new session arrives as cookies), homeowner area
 * (`PATCH /me/homeowner-profile`). A professional's profile, work and documents are set up in the
 * app (P-01 to P-07), so the web says so. Ends on `doneHref` (the member Home when it is on).
 */
export function WelcomeFlow({ doneHref }: { doneHref: string }) {
  const [step, setStep] = useState<WelcomeStep>('loading');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notices, setNotices] = useState<LegalNotice[]>([]);
  const [ticked, setTicked] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState<'homeowner' | 'professional' | null>(null);
  const [places, setPlaces] = useState<Locality[]>([]);
  const [place, setPlace] = useState('');

  const advance = useCallback((me: Me) => setStep(stepFor(me)), []);

  useEffect(() => {
    void memberFetch('/me', Me).then((r) => {
      if (r.ok) advance(r.data);
      else setStep(r.status === 401 ? 'signed_out' : 'failed');
    });
  }, [advance]);

  useEffect(() => {
    if (step === 'consent')
      void memberFetch('/legal/notices/current', LegalNoticeList).then(
        (r) => r.ok && setNotices(r.data.data),
      );
    if (step === 'area')
      void memberFetch('/locations', LocalityList).then((r) => r.ok && setPlaces(r.data.data));
    if (step === 'done') window.location.assign(doneHref);
  }, [step, doneHref]);

  async function run(fn: () => Promise<boolean>, failed: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const ok = await fn().catch(() => false);
    if (!ok) setError(failed);
    setBusy(false);
  }

  const agree = () =>
    run(async () => {
      if (!ticked || notices.length === 0) return false;
      const r = await memberFetch('/me/consents', ConsentResult, {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: {
          action: 'given',
          consents: notices.map((n) => ({ notice_id: n.id, purposes: n.purposes })),
        },
      });
      if (r.ok) advance(r.data.me);
      return r.ok;
    }, C.consent.failed);

  const saveName = () => {
    const clean = name.trim().replace(/\s+/g, ' ');
    if (!PersonName.safeParse(clean).success) return setError(C.name.invalid);
    return run(async () => {
      const r = await memberFetch('/me', Me, { method: 'PATCH', body: { name: clean } });
      if (r.ok) advance(r.data);
      return r.ok;
    }, C.name.failed);
  };

  const saveRole = () => {
    if (!role) return setError(C.role.choose);
    return run(async () => {
      const r = await memberFetch('/me/roles', WebRoleAddResult, {
        method: 'PATCH',
        body: { add: role },
      });
      if (r.ok) advance(r.data.user);
      else if (r.code === 'ROLE_ALREADY_HELD') {
        const me = await memberFetch('/me', Me);
        if (me.ok) advance(me.data);
        return me.ok;
      }
      return r.ok;
    }, C.role.failed);
  };

  const saveArea = (skip: boolean) =>
    run(async () => {
      const body = skip
        ? { mark_onboarded: true as const }
        : { locality_id: place, mark_onboarded: true as const };
      if (!skip && !place) return false;
      const r = await memberFetch('/me/homeowner-profile', HomeownerProfile, {
        method: 'PATCH',
        body,
      });
      if (!r.ok) return false;
      const me = await memberFetch('/me', Me);
      if (me.ok) advance(me.data);
      return me.ok;
    }, C.area.failed);

  const n = NUMBER[step];
  const err = error ? (
    <p role="alert" className={styles.notice}>
      {error}
    </p>
  ) : null;
  const primary = buttonClass('primary', 'lg');

  return (
    <div className={styles.hero} data-testid="welcome" data-step={step}>
      {n ? <p className="t-eyebrow">{C.step(n, TOTAL)}</p> : null}
      {step === 'loading' || step === 'done' ? <p role="status">{C.saving}</p> : null}
      {step === 'failed' ? <p role="alert">{C.consent.failed}</p> : null}
      {step === 'signed_out' ? (
        <a className={primary} href="/sign-in?next=/welcome">
          {C.signIn}
        </a>
      ) : null}
      {step === 'consent' ? (
        <>
          <h1 className={styles.headline}>{C.consent.title}</h1>
          <p className={styles.lede}>{C.consent.body}</p>
          <ul className={styles.results}>
            {notices.map((x) => (
              <li key={x.id}>
                <a href={x.body_url} className={styles.textLink} target="_blank" rel="noopener">
                  {x.kind === 'privacy' ? 'Privacy notice' : 'Terms of use'} (version {x.version})
                </a>
              </li>
            ))}
          </ul>
          <label>
            <input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} />{' '}
            I have read the privacy notice and agree to the terms of use.
          </label>
          {err}
          <button
            type="button"
            className={primary}
            onClick={() => void agree()}
            disabled={busy || !ticked}
          >
            {busy ? C.consent.saving : C.consent.agree}
          </button>
        </>
      ) : null}
      {step === 'name' ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveName();
          }}
          className={styles.hero}
        >
          <h1 className={styles.headline}>{C.name.title}</h1>
          <p className={styles.lede}>{C.name.lede}</p>
          <label htmlFor="welcome-name">{C.name.label}</label>
          <input
            id="welcome-name"
            className={styles.searchInput}
            value={name}
            maxLength={60}
            autoComplete="name"
            onChange={(e) => setName(e.target.value)}
          />
          {err}
          <button type="submit" className={primary} disabled={busy}>
            {busy ? C.saving : C.continue}
          </button>
        </form>
      ) : null}
      {step === 'role' ? (
        <fieldset className={styles.hero}>
          <legend className={styles.headline}>{C.role.title}</legend>
          {(['homeowner', 'professional'] as const).map((r) => (
            <label key={r} className={styles.choice}>
              <span>
                <input
                  type="radio"
                  name="role"
                  value={r}
                  checked={role === r}
                  onChange={() => setRole(r)}
                />{' '}
                <span className="t-title-3">
                  {r === 'homeowner' ? C.role.homeowner : C.role.professional}
                </span>
              </span>
              <span className={styles.choiceBody}>
                {r === 'homeowner' ? C.role.homeownerBody : C.role.professionalBody}
              </span>
            </label>
          ))}
          {err}
          <button type="button" className={primary} onClick={() => void saveRole()} disabled={busy}>
            {busy ? C.saving : C.continue}
          </button>
        </fieldset>
      ) : null}
      {step === 'area' ? (
        <>
          <h1 className={styles.headline}>{C.area.title}</h1>
          <p className={styles.lede}>{C.area.lede}</p>
          <label htmlFor="welcome-area">{C.area.label}</label>
          <select
            id="welcome-area"
            className={styles.searchInput}
            value={place}
            onChange={(e) => setPlace(e.target.value)}
          >
            <option value="">Choose an area</option>
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {err}
          <div className={styles.actions}>
            <button
              type="button"
              className={primary}
              onClick={() => void saveArea(false)}
              disabled={busy || !place}
            >
              {busy ? C.saving : C.continue}
            </button>
            <button
              type="button"
              className={buttonClass('tertiary', 'lg')}
              onClick={() => void saveArea(true)}
              disabled={busy}
            >
              {C.area.skip}
            </button>
          </div>
        </>
      ) : null}
      {step === 'pro' ? (
        <>
          <h1 className={styles.headline}>{C.pro.title}</h1>
          <p className={styles.lede}>{C.pro.body}</p>
          <a className={primary} href={doneHref}>
            {C.continue}
          </a>
        </>
      ) : null}
    </div>
  );
}
