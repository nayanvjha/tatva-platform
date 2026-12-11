'use client';

import {
  AdminAiSettings,
  AdminAiSettingsView,
  type AdminAiRouteChange,
  type AiCapability,
  type AiPauseTarget,
} from '@tatva/contracts';
import { useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/Status';
import { useToast } from '@/components/ui/Toast';
import { AdminApiError, adminRead, adminSend, isSignedOut } from '@/lib/admin-client';
import {
  AI_ADMIN_COPY,
  CAPABILITIES,
  routeText,
  settingsDiff,
  type DiffRow,
} from '@/lib/ai-admin-model';
import { CAPABILITY_LABEL, costText } from '@/lib/ai-model';
import styles from '../operations.module.css';
import { ReasonDialog } from '../ReasonDialog';

/** The diff preview inside the reason dialog: one row per changed key, before and after. */
export function DiffPreview({ rows }: { rows: DiffRow[] }) {
  if (rows.length === 0) return <p className="t-small">{AI_ADMIN_COPY.noChange}</p>;
  return (
    <table aria-label="Change preview">
      <thead>
        <tr>
          <th scope="col">Setting</th>
          <th scope="col">Before</th>
          <th scope="col">After</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td>{r.key}</td>
            <td>{r.before}</td>
            <td>{r.after}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The save problem line for a refused write. */
export function saveProblem(err: unknown): string {
  if (err instanceof AdminApiError && err.status === 403) return AI_ADMIN_COPY.saveForbidden;
  if (err instanceof AdminApiError && err.code === 'VALIDATION_FAILED') {
    const issue = (err.details as { field?: string; reason?: string }) ?? {};
    return `This change was refused: ${issue.reason ?? issue.field ?? 'a value is not valid'}. Nothing was changed.`;
  }
  return AI_ADMIN_COPY.saveFailed;
}

/** The adapters this API can build, as badges; never a key. */
export function AdapterBadges({ view }: { view: AdminAiSettingsView }) {
  return (
    <ul aria-label="Adapters" className={styles.region}>
      {view.adapters.map((a) => (
        <li key={a.name}>
          <span>{a.name} </span>
          <StatusPill
            tone={a.set_up ? 'success' : 'neutral'}
            icon={a.set_up ? 'status-success' : 'status-not-started'}
            label={a.set_up ? AI_ADMIN_COPY.setUp : AI_ADMIN_COPY.notSetUp}
          />
        </li>
      ))}
    </ul>
  );
}

const Empty = z.unknown();

/**
 * ARD 13 staff AI settings (prompt 13 E "Staff console"): kill switch, paused features, monthly
 * cap, feature switches, provider switches and routes. Every save shows the before and after and
 * asks for a reason; the API audits it. Ops read only; Super admin may save.
 */
export function AiSettingsEditor({
  initial,
  canWrite,
}: {
  initial: AdminAiSettingsView;
  canWrite: boolean;
}) {
  const toast = useToast();
  const [view, setView] = useState(initial);
  const [patch, setPatch] = useState<AdminAiSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kill, setKill] = useState(initial.kill_switch);
  // AHS-P02.9: the list may also hold `geom_eval` (geometry previews); it is kept on save.
  const [paused, setPaused] = useState<AiPauseTarget[]>(initial.paused_capabilities);
  const [envelope, setEnvelope] = useState(
    initial.envelope_paise_month === null ? '' : String(initial.envelope_paise_month / 100),
  );
  const [caps, setCaps] = useState(initial.capabilities);
  const [providers, setProviders] = useState(initial.providers);
  const [routeCap, setRouteCap] = useState<AiCapability>('room_redesign');
  const r0 = initial.routes[routeCap];
  const [route, setRoute] = useState<AdminAiRouteChange>({
    primary: r0?.primary ?? '',
    model_id: r0?.model_id ?? '',
    region: r0?.region ?? '',
    fallback: r0?.fallback ?? null,
  });

  const ask = (p: AdminAiSettings) => {
    setError(null);
    setPatch(p);
  };
  const pickRoute = (c: AiCapability) => {
    setRouteCap(c);
    const r = view.routes[c];
    setRoute({
      primary: r?.primary ?? '',
      model_id: r?.model_id ?? '',
      region: r?.region ?? '',
      fallback: r?.fallback ?? null,
    });
  };

  async function confirm(reason: string) {
    if (!patch) return;
    setSaving(true);
    setError(null);
    try {
      await adminSend('POST', '/ai/settings', patch, Empty, reason);
      const next = await adminRead('/ai/settings', AdminAiSettingsView).catch(() => null);
      if (next) setView(next);
      setPatch(null);
      toast(AI_ADMIN_COPY.saved);
    } catch (err) {
      if (!isSignedOut(err)) setError(saveProblem(err));
    } finally {
      setSaving(false);
    }
  }

  const envelopePaise = envelope.trim() === '' ? null : Math.round(Number(envelope) * 100);
  const envelopeOk =
    envelopePaise === null || (Number.isFinite(envelopePaise) && envelopePaise >= 0);
  const notSetUp = new Set(view.adapters.filter((a) => !a.set_up).map((a) => a.name));
  const routeParsed = AdminAiSettings.safeParse({
    routes: { [routeCap]: route },
    ...(notSetUp.has(route.primary) ? { allow_not_set_up: [route.primary] } : {}),
  });

  return (
    <div data-testid="ai-settings">
      {!canWrite ? <p className="t-small">{AI_ADMIN_COPY.readOnly}</p> : null}
      <AdapterBadges view={view} />
      <p className="t-small">
        Spent this month: {costText(view.month_spend_paise)}. Changes reach the API within{' '}
        {Math.round(view.pickup.api_cache_ms / 1000)} seconds and the worker on its next job.
      </p>

      <section className={styles.region} aria-label="Kill switch and cap">
        <h2 className="t-title-3">Kill switch and monthly cap</h2>
        <label className={styles.setRow}>
          <input
            type="checkbox"
            checked={kill}
            disabled={!canWrite}
            onChange={(e) => setKill(e.target.checked)}
          />
          <span>Kill switch (stops every Tatva AI feature)</span>
        </label>
        <label className={styles.setRow}>
          <span>Monthly cap in rupees (blank for none)</span>
          <input
            type="number"
            min={0}
            value={envelope}
            disabled={!canWrite}
            onChange={(e) => setEnvelope(e.target.value)}
          />
        </label>
        {canWrite ? (
          <Button
            size="sm"
            disabled={!envelopeOk}
            onClick={() => ask({ kill_switch: kill, envelope_paise_month: envelopePaise })}
          >
            Save kill switch and cap
          </Button>
        ) : null}
      </section>

      <section className={styles.region} aria-label="Features">
        <h2 className="t-title-3">Features</h2>
        {CAPABILITIES.map((c) => (
          <div key={c} className={styles.setRow}>
            <span>{CAPABILITY_LABEL[c]}</span>
            <label>
              <input
                type="checkbox"
                checked={caps[c] ?? false}
                disabled={!canWrite}
                onChange={(e) => setCaps({ ...caps, [c]: e.target.checked })}
              />{' '}
              On
            </label>
            <label>
              <input
                type="checkbox"
                checked={paused.includes(c)}
                disabled={!canWrite}
                onChange={(e) =>
                  setPaused(e.target.checked ? [...paused, c] : paused.filter((p) => p !== c))
                }
              />{' '}
              Paused
            </label>
          </div>
        ))}
        {canWrite ? (
          <Button
            size="sm"
            onClick={() => {
              const changed = Object.fromEntries(
                CAPABILITIES.filter(
                  (c) => (caps[c] ?? false) !== (view.capabilities[c] ?? false),
                ).map((c) => [c, caps[c] ?? false]),
              );
              ask({
                ...(Object.keys(changed).length ? { capabilities: changed } : {}),
                paused_capabilities: paused,
              });
            }}
          >
            Save features
          </Button>
        ) : null}
      </section>

      <section className={styles.region} aria-label="Providers">
        <h2 className="t-title-3">Providers</h2>
        {Object.keys(providers).map((name) => (
          <label key={name} className={styles.setRow}>
            <input
              type="checkbox"
              checked={providers[name]?.enabled ?? false}
              disabled={!canWrite}
              onChange={(e) =>
                setProviders({ ...providers, [name]: { enabled: e.target.checked } })
              }
            />
            <span>{name}</span>
          </label>
        ))}
        {canWrite ? (
          <Button size="sm" onClick={() => ask({ providers })}>
            Save providers
          </Button>
        ) : null}
      </section>

      <section className={styles.region} aria-label="Routes">
        <h2 className="t-title-3">Routes</h2>
        <table aria-label="Current routes">
          <thead>
            <tr>
              <th scope="col">Feature</th>
              <th scope="col">Route</th>
            </tr>
          </thead>
          <tbody>
            {CAPABILITIES.filter((c) => view.routes[c]).map((c) => (
              <tr key={c}>
                <td>{CAPABILITY_LABEL[c]}</td>
                <td>{routeText(view.routes[c])}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {canWrite ? (
          <>
            <label className={styles.setRow}>
              <span>Feature</span>
              <select value={routeCap} onChange={(e) => pickRoute(e.target.value as AiCapability)}>
                {CAPABILITIES.map((c) => (
                  <option key={c} value={c}>
                    {CAPABILITY_LABEL[c]}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.setRow}>
              <span>Primary provider</span>
              <input
                value={route.primary}
                onChange={(e) => setRoute({ ...route, primary: e.target.value })}
              />
            </label>
            <label className={styles.setRow}>
              <span>Model id</span>
              <input
                value={route.model_id}
                onChange={(e) => setRoute({ ...route, model_id: e.target.value })}
              />
            </label>
            <label className={styles.setRow}>
              <span>Region</span>
              <input
                value={route.region}
                onChange={(e) => setRoute({ ...route, region: e.target.value })}
              />
            </label>
            <label className={styles.setRow}>
              <span>Fallback provider (blank for none)</span>
              <input
                value={route.fallback ?? ''}
                onChange={(e) =>
                  setRoute({ ...route, fallback: e.target.value === '' ? null : e.target.value })
                }
              />
            </label>
            {notSetUp.has(route.primary) ? (
              <p className="t-small">
                {route.primary} is not set up on this service yet. The feature will answer not set
                up until its key is added.
              </p>
            ) : null}
            {!routeParsed.success ? (
              <p className="t-small" role="alert">
                Check the route: provider names are lower case, and the model id has letters,
                digits, dots, dashes or colons only.
              </p>
            ) : null}
            <Button
              size="sm"
              disabled={!routeParsed.success}
              onClick={() => routeParsed.success && ask(routeParsed.data)}
            >
              Save route
            </Button>
          </>
        ) : null}
      </section>

      <ReasonDialog
        open={patch !== null}
        title="Save this Tatva AI settings change?"
        body={<DiffPreview rows={patch ? settingsDiff(view, patch) : []} />}
        confirmLabel="Save"
        confirmLoadingLabel="Saving"
        level="C1"
        submitting={saving}
        error={error}
        confirmDisabled={patch ? settingsDiff(view, patch).length === 0 : true}
        onConfirm={(reason) => void confirm(reason)}
        onClose={() => setPatch(null)}
      />
    </div>
  );
}
