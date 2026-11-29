'use client';

import { AdminProviderHealth } from '@tatva/contracts';
import { useState } from 'react';
import { AdminApiError, adminSend } from '@/lib/admin-client';

/**
 * G-25 gap: "Check" per AI provider that is set up on this service. The API looks one model up with
 * the stored key (no prompt, no member data), keeps the answer for a minute, and audits the check
 * with the reason given here. It says whether the key answers; it is not a quality check.
 */
export function ProviderHealth({ providers }: { providers: string[] }) {
  const [reason, setReason] = useState('');
  const [results, setResults] = useState<Record<string, AdminProviderHealth | 'failed'>>({});
  const [busy, setBusy] = useState<string | null>(null);
  if (!providers.length) return <p>No provider is set up on this service yet.</p>;
  const check = async (name: string) => {
    setBusy(name);
    try {
      const r = await adminSend(
        'POST',
        `/ai/providers/${encodeURIComponent(name)}/health`,
        {},
        AdminProviderHealth,
        reason.trim(),
      );
      setResults((m) => ({ ...m, [name]: r }));
    } catch (e) {
      setResults((m) => ({ ...m, [name]: 'failed' }));
      if (!(e instanceof AdminApiError)) throw e;
    } finally {
      setBusy(null);
    }
  };
  const line = (name: string) => {
    const r = results[name];
    if (!r) return null;
    if (r === 'failed') return 'The check could not be run. Try again in a minute.';
    const when = new Date(r.checked_at).toLocaleTimeString('en-IN');
    return `${r.ok ? 'Answered' : 'Did not answer'} in ${r.latency_ms} ms at ${when}${r.cached ? ' (from the last minute)' : ''}.`;
  };
  return (
    <section aria-labelledby="provider-health" data-testid="provider-health">
      <h2 id="provider-health" className="t-title-2">
        Provider check
      </h2>
      <p>
        Looks one model up with the stored key. No prompt is sent and nothing is charged by the call
        itself.
      </p>
      <label>
        <span>Why are you checking?</span>
        <input
          minLength={3}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <ul>
        {providers.map((name) => (
          <li key={name}>
            <strong>{name}</strong>{' '}
            <button
              type="button"
              disabled={reason.trim().length < 3 || busy !== null}
              onClick={() => void check(name)}
            >
              Check
            </button>
            <span role="status"> {line(name)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
