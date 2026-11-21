'use client';

import {
  SUPPLIER_ENQUIRY_CONSENT_TEXT,
  SUPPLIER_ENQUIRY_CONSENT_VERSION,
  WebSignInStatus,
} from '@tatva/contracts';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { CheckboxField, TextAreaField } from '@/components/ui/Field';
import { memberFetch } from '@/lib/member-api';
import { ASK_COPY as A } from './copy';
import { SUPPLIER_SIGN_IN_PATH, myEnquiryPath } from './paths';
import { askSupplier, supplierError } from './supplier-client';
import styles from './supplier.module.css';

type Who = 'loading' | 'off' | 'signed_out' | 'signed_in';

/**
 * EC-P-06 "Ask the supplier" (EC-017, D-EC-1707, D-EC-12: enquiries only, no checkout). Shown only
 * when the supplier can take questions (an active supplier with someone to answer). The member ticks
 * the consent line each time: their first name and the question are shared, never their phone
 * number. Signed out, it links to sign-in and back to this product.
 */
export function AskSupplier({
  productId,
  supplierName,
}: {
  productId: string;
  supplierName: string;
}) {
  const [who, setWho] = useState<Who>('loading');
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentId, setSentId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const status = await memberFetch('/auth/web/status', WebSignInStatus);
      if (!live) return;
      if (!status.ok || !status.data.enabled) return setWho('off');
      const me = await memberFetch('/me', null);
      if (live) setWho(me.ok ? 'signed_in' : 'signed_out');
    })();
    return () => {
      live = false;
    };
  }, []);

  if (who === 'loading' || who === 'off') return null;
  if (who === 'signed_out')
    return (
      <p>
        <Link
          href={`${SUPPLIER_SIGN_IN_PATH}?next=${encodeURIComponent(`/products/item/${productId}`)}`}
        >
          {A.signIn}
        </Link>
      </p>
    );
  if (sentId)
    return (
      <div className={styles.ask} role="status">
        <p>{A.sent}</p>
        <Link href={myEnquiryPath(sentId)}>{A.open}</Link>
      </div>
    );
  if (!open)
    return (
      <div>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {A.button}
        </Button>
      </div>
    );

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return setError(A.needText);
    if (!consent) return setError(A.needConsent);
    setBusy(true);
    setError(null);
    const r = await askSupplier(productId, {
      body: text.trim(),
      client_msg_id: crypto.randomUUID(),
      consent: true,
      consent_version: SUPPLIER_ENQUIRY_CONSENT_VERSION,
    });
    setBusy(false);
    if (!r.ok) return setError(supplierError(r));
    setSentId(r.data.enquiry.id);
  };

  return (
    <form
      className={styles.ask}
      onSubmit={(e) => void send(e)}
      noValidate
      aria-label={A.title(supplierName)}
    >
      <h2 className="t-title-3">{A.title(supplierName)}</h2>
      <TextAreaField
        label={A.question}
        helper={A.questionHelp}
        value={text}
        maxLength={2000}
        rows={4}
        onChange={(e) => setText(e.target.value)}
      />
      <CheckboxField
        label={SUPPLIER_ENQUIRY_CONSENT_TEXT(supplierName)}
        checked={consent}
        onChange={(e) => setConsent(e.target.checked)}
      />
      {error ? <p role="alert">{error}</p> : null}
      <div className={styles.actions}>
        <Button type="submit" loading={busy} loadingLabel={A.sending}>
          {A.send}
        </Button>
      </div>
    </form>
  );
}
