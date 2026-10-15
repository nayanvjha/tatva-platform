'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { OtpField, type OtpState } from '@/components/ui/OtpField';
import { PasswordField } from '@/components/ui/PasswordField';
import { tabPanelId, Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import styles from './kit.module.css';

const OTP_STATES: { state: OtpState; value: string; message?: string }[] = [
  { state: 'verifying', value: '482913' },
  { state: 'invalid', value: '482913', message: 'That code is not right. You have 3 tries left.' },
  { state: 'expired', value: '482913' },
  { state: 'locked', value: '', message: 'Too many tries. You can try again in 14:59.' },
  { state: 'success', value: '482913' },
];

/** Interactive parts of the console kit gallery (client side). */
export function KitDemos() {
  const toast = useToast();
  const [code, setCode] = useState('');
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [tab, setTab] = useState<'profile' | 'documents' | 'history'>('profile');
  const [signingIn, setSigningIn] = useState(false);
  return (
    <div className={styles.stack}>
      <section className={styles.list} aria-label="Code field">
        <OtpField
          value={code}
          onChange={setCode}
          onComplete={(c) => setSubmitted(c)}
          message={submitted ? `Submitted ${submitted}` : 'From your authenticator app.'}
        />
        {OTP_STATES.map((o) => (
          <OtpField
            key={o.state}
            value={o.value}
            onChange={() => undefined}
            state={o.state}
            message={o.message}
          />
        ))}
      </section>
      <section className={styles.list} aria-label="Password">
        <PasswordField label="Password" defaultValue="granite-Lamp-41-quiet" />
        <div className={styles.row}>
          <Button
            loading={signingIn}
            loadingLabel="Signing in"
            onClick={() => {
              setSigningIn(true);
              setTimeout(() => setSigningIn(false), 1500);
            }}
          >
            Sign in
          </Button>
          <Button variant="secondary" onClick={() => toast('Category published')}>
            Show toast
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              toast('Locality turned off', { label: 'Undo', onClick: () => undefined })
            }
          >
            Show toast with action
          </Button>
        </div>
      </section>
      <section className={styles.list} aria-label="Tabs">
        <Tabs
          label="Record sections"
          idPrefix="kit"
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'profile', label: 'Profile' },
            { key: 'documents', label: 'Documents' },
            { key: 'history', label: 'History' },
          ]}
        />
        <div role="tabpanel" id={tabPanelId('kit', tab)} aria-labelledby={`kit-tab-${tab}`}>
          <p className="t-small t-secondary">Panel: {tab}</p>
        </div>
      </section>
    </div>
  );
}
