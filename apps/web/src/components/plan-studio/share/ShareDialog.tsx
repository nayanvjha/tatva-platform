'use client';

import {
  ConversationList,
  Message,
  PlanMember,
  PlanShareCreated,
  PlanShareList,
  type PlanMemberRole,
  type PlanShareExpiry,
} from '@tatva/contracts';
import { useCallback, useEffect, useId, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import { Modal } from '../Modal';
import styles from '../studio.module.css';
import { DEFAULT_EXPIRY, EXPIRY_WORDS, ROLE_WORDS, SHARE_COPY as C, shareUrl } from './share-copy';

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

type LinkState =
  { kind: 'idle' } | { kind: 'making' } | { kind: 'error' } | { kind: 'made'; token: string };

/**
 * BF-140 with DS-059 and DS-061: "Share your home plan". Simple first (section 7 item 3): "Share
 * with my architect" (a view-only link), "Invite people" (by phone number, roles in plain words,
 * D-BF-1401), then "Send to a Tatva professional" (owner only). A plan saved only in this browser
 * gets the short card instead: "Save this plan to your account to share it." Laptop: a dialog; phone:
 * a full-height sheet (the Modal's phone style). Focus returns to "Share" when it closes (Modal).
 * Results are announced in a live region. The token is shown once and never kept after closing.
 */
export function ShareDialog({
  open,
  onClose,
  accountPlanId,
  onSaveToAccount,
  canSend = true,
}: {
  open: boolean;
  onClose: () => void;
  /** The plan's id in the account, or null for a plan saved only in this browser. */
  accountPlanId: string | null;
  onSaveToAccount: () => void;
  /** "Send to a Tatva professional" (owner only; DS-061). */
  canSend?: boolean;
}) {
  return (
    <Modal open={open} onClose={onClose} title={C.title} wide>
      {open ? (
        accountPlanId ? (
          <ShareBody planId={accountPlanId} canSend={canSend} />
        ) : (
          <div className={styles.shareCard} data-testid="share-signed-out">
            <p>{C.signed_out}</p>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              onClick={() => {
                onClose();
                onSaveToAccount();
              }}
            >
              {C.save}
            </button>
          </div>
        )
      ) : null}
    </Modal>
  );
}

function ShareBody({ planId, canSend }: { planId: string; canSend: boolean }) {
  const [list, setList] = useState<PlanShareList | null>(null);
  const [said, setSaid] = useState('');
  const refresh = useCallback(async () => {
    const r = await memberFetch(`/plans/${planId}/shares`, PlanShareList);
    if (r.ok) setList(r.data);
  }, [planId]);
  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);
  return (
    <div className={styles.shareBody} data-testid="share-dialog">
      <LinkSection planId={planId} list={list} refresh={refresh} say={setSaid} />
      <InviteSection planId={planId} list={list} refresh={refresh} say={setSaid} />
      {canSend ? (
        <SendSection planId={planId} say={setSaid} shares={list} refresh={refresh} />
      ) : null}
      <p className={styles.srOnly} role="status" aria-live="polite" data-testid="share-live">
        {said}
      </p>
    </div>
  );
}

function LinkSection({
  planId,
  list,
  refresh,
  say,
}: {
  planId: string;
  list: PlanShareList | null;
  refresh: () => Promise<void>;
  say: (s: string) => void;
}) {
  const headingId = useId();
  const [expiry, setExpiry] = useState<PlanShareExpiry>(DEFAULT_EXPIRY);
  const [state, setState] = useState<LinkState>({ kind: 'idle' });
  const make = async () => {
    setState({ kind: 'making' });
    say(C.making);
    const r = await memberFetch(`/plans/${planId}/shares`, PlanShareCreated, {
      method: 'POST',
      body: { expiry },
    });
    if (!r.ok) {
      setState({ kind: 'error' });
      say(C.link_error);
      return;
    }
    setState({ kind: 'made', token: r.data.token });
    await refresh();
  };
  const url = state.kind === 'made' ? shareUrl(window.location.origin, state.token) : '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      /* The link stays selectable on screen; the words still say what to do. */
    }
    say(C.copied);
  };
  const stop = async (id: string) => {
    const r = await memberFetch(`/plans/${planId}/shares/${id}`, null, { method: 'DELETE' });
    if (r.ok) {
      setState({ kind: 'idle' });
      say(C.stopped);
      await refresh();
    }
  };
  const links = list?.links ?? [];
  return (
    <section className={styles.shareSection} aria-labelledby={headingId}>
      <h3 id={headingId} className={styles.h3}>
        {C.link_heading}
      </h3>
      <p className={styles.muted}>{C.link_help}</p>
      <fieldset className={styles.shareChoices}>
        <legend>{C.link_life}</legend>
        {(Object.keys(EXPIRY_WORDS) as PlanShareExpiry[]).map((k) => (
          <label key={k} className={styles.shareChoice}>
            <input
              type="radio"
              name={`${headingId}-expiry`}
              value={k}
              checked={expiry === k}
              onChange={() => setExpiry(k)}
            />{' '}
            {EXPIRY_WORDS[k]}
          </label>
        ))}
      </fieldset>
      <div className={styles.shareRow}>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary}`}
          onClick={() => void make()}
          disabled={state.kind === 'making'}
        >
          {state.kind === 'making' ? C.making : C.make_link}
        </button>
      </div>
      {state.kind === 'error' ? (
        <p className={styles.notice} role="alert">
          {C.link_error}{' '}
          <button type="button" className={styles.linkBtn} onClick={() => void make()}>
            {C.try_again}
          </button>
        </p>
      ) : null}
      {state.kind === 'made' ? (
        <div className={styles.shareRow} data-testid="share-link">
          <input
            className={styles.input}
            readOnly
            value={url}
            aria-label={C.link_heading}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button type="button" className={styles.btn} onClick={() => void copy()}>
            {C.copy_link}
          </button>
        </div>
      ) : null}
      {list && links.length === 0 && state.kind !== 'made' ? (
        <p className={styles.muted}>{C.empty}</p>
      ) : null}
      {links.length ? (
        <ul className={styles.shareList} aria-label={C.link_heading}>
          {links.map((l) => (
            <li key={l.id} className={styles.shareRow}>
              <span>
                {C.link_made_on(day(l.created_at))}.{' '}
                {l.expires_at ? C.link_until(day(l.expires_at)) : C.link_forever}
              </span>
              <button type="button" className={styles.btn} onClick={() => void stop(l.id)}>
                {C.stop}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function InviteSection({
  planId,
  list,
  refresh,
  say,
}: {
  planId: string;
  list: PlanShareList | null;
  refresh: () => Promise<void>;
  say: (s: string) => void;
}) {
  const headingId = useId();
  const phoneId = useId();
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<PlanMemberRole>('viewer');
  const [more, setMore] = useState(false);
  const [confirmEditor, setConfirmEditor] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const full = list ? list.members.length >= list.limits.members_per_plan : false;
  const choose = (r: PlanMemberRole) => {
    if (r === 'editor') {
      setConfirmEditor(true);
      return;
    }
    setConfirmEditor(false);
    setRole(r);
  };
  const invite = async () => {
    setBusy(true);
    const r = await memberFetch(`/plans/${planId}/members`, PlanMember, {
      method: 'POST',
      body: { phone, role },
    });
    setBusy(false);
    if (!r.ok) {
      const text =
        r.code === 'VALIDATION_FAILED'
          ? C.invite_bad_number
          : r.code === 'PLAN_INVITE_OWN_NUMBER'
            ? C.invite_own
            : r.code === 'PLAN_MEMBER_EXISTS'
              ? C.invite_exists
              : r.code === 'PLAN_SHARE_LIMIT_REACHED'
                ? C.invite_limit
                : C.invite_error;
      setMessage({ text, error: true });
      say(text);
      return;
    }
    const text = r.data.pending_account
      ? C.pending
      : C.invited(r.data.first_name ?? C.number_ending(phone.slice(-4)));
    setMessage({ text, error: false });
    say(text);
    setPhone('');
    await refresh();
  };
  const remove = async (id: string) => {
    const r = await memberFetch(`/plans/${planId}/members/${id}`, null, { method: 'DELETE' });
    if (r.ok) {
      say(C.removed);
      await refresh();
    }
  };
  const roles: PlanMemberRole[] = more
    ? ['viewer', 'commenter', 'editor']
    : ['viewer', 'commenter'];
  return (
    <section className={styles.shareSection} aria-labelledby={headingId}>
      <h3 id={headingId} className={styles.h3}>
        {C.invite_heading}
      </h3>
      <label className={styles.field} htmlFor={phoneId}>
        <span>{C.phone_label}</span>
        <input
          id={phoneId}
          className={styles.input}
          type="tel"
          inputMode="tel"
          autoComplete="off"
          value={phone}
          maxLength={20}
          onChange={(e) => setPhone(e.target.value)}
        />
      </label>
      <fieldset className={styles.shareChoices}>
        <legend>{C.role_label}</legend>
        {roles.map((r) => (
          <label key={r} className={styles.shareChoice}>
            <input
              type="radio"
              name={`${headingId}-role`}
              value={r}
              checked={role === r}
              onChange={() => choose(r)}
            />{' '}
            {ROLE_WORDS[r]}
          </label>
        ))}
      </fieldset>
      {!more ? (
        <button type="button" className={styles.linkBtn} onClick={() => setMore(true)}>
          {C.more}
        </button>
      ) : null}
      {confirmEditor ? (
        <div className={styles.shareCard} role="group" aria-label={ROLE_WORDS.editor}>
          <p>{C.editor_confirm}</p>
          <button
            type="button"
            className={styles.btn}
            onClick={() => {
              setRole('editor');
              setConfirmEditor(false);
            }}
          >
            {C.editor_yes}
          </button>
        </div>
      ) : null}
      <div className={styles.shareRow}>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary}`}
          onClick={() => void invite()}
          disabled={busy || full || phone.trim().length < 10}
          title={full ? C.invite_limit : undefined}
        >
          {busy ? C.inviting : C.invite}
        </button>
      </div>
      {full ? <p className={styles.muted}>{C.invite_limit}</p> : null}
      {message ? (
        <p
          className={message.error ? styles.notice : styles.muted}
          role={message.error ? 'alert' : undefined}
        >
          {message.text}
        </p>
      ) : null}
      {list?.members.length ? (
        <ul className={styles.shareList} aria-label={C.invite_heading}>
          {list.members.map((m) => (
            <li key={m.id} className={styles.shareRow}>
              <span>
                {m.first_name ?? (m.phone_last4 ? C.number_ending(m.phone_last4) : '')}:{' '}
                {ROLE_WORDS[m.role]}
                {m.status === 'invited' ? ` (${C.pending})` : ''}
              </span>
              <button type="button" className={styles.btn} onClick={() => void remove(m.id)}>
                {C.remove}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function SendSection({
  planId,
  say,
  shares,
  refresh,
}: {
  planId: string;
  say: (s: string) => void;
  shares: PlanShareList | null;
  refresh: () => Promise<void>;
}) {
  const headingId = useId();
  const noteId = useId();
  const [list, setList] = useState<ConversationList | null>(null);
  const [failed, setFailed] = useState(false);
  const [pick, setPick] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const load = useCallback(async () => {
    setFailed(false);
    const r = await memberFetch('/conversations', ConversationList);
    if (r.ok) setList(r.data);
    else setFailed(true);
  }, []);
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);
  const pros = (list?.data ?? []).filter((c) => c.counterpart.kind === 'professional');
  const nameOf = (id: string) => {
    const c = pros.find((x) => x.id === id)?.counterpart;
    return c && c.kind === 'professional' ? c.display_name : '';
  };
  const send = async () => {
    setBusy(true);
    const r = await memberFetch(`/plans/${planId}/send`, Message, {
      method: 'POST',
      body: { conversation_id: pick, ...(note.trim() ? { note: note.trim() } : {}) },
      headers: { 'idempotency-key': crypto.randomUUID(), 'x-tatva-message-kinds': 'plan' },
    });
    setBusy(false);
    const text = r.ok
      ? C.sent(nameOf(pick))
      : r.code === 'PLAN_SEND_TARGET_INVALID'
        ? C.send_closed
        : r.code === 'BLOCKED_TEXT'
          ? C.send_blocked_text
          : C.send_error;
    setMessage({ text, error: !r.ok });
    say(text);
    if (r.ok) {
      setNote('');
      await refresh();
    }
  };
  const stop = async (id: string) => {
    const r = await memberFetch(`/plans/${planId}/shares/${id}`, null, { method: 'DELETE' });
    if (r.ok) {
      say(C.send_stopped);
      await refresh();
    }
  };
  const sentTo = shares?.conversations ?? [];
  return (
    <section className={styles.shareSection} aria-labelledby={headingId}>
      <h3 id={headingId} className={styles.h3}>
        {C.send_heading}
      </h3>
      <p className={styles.muted}>{C.send_help}</p>
      {failed ? (
        <p className={styles.notice} role="alert">
          {C.send_error}{' '}
          <button type="button" className={styles.linkBtn} onClick={() => void load()}>
            {C.try_again}
          </button>
        </p>
      ) : null}
      {list && pros.length === 0 ? <p className={styles.muted}>{C.send_none}</p> : null}
      {pros.length ? (
        <fieldset className={styles.shareChoices}>
          <legend>{C.send_pick}</legend>
          {pros.map((c) => (
            <label key={c.id} className={styles.shareChoice}>
              <input
                type="radio"
                name={`${headingId}-conversation`}
                value={c.id}
                checked={pick === c.id}
                onChange={() => setPick(c.id)}
              />{' '}
              {c.counterpart.kind === 'professional' ? c.counterpart.display_name : ''}
            </label>
          ))}
        </fieldset>
      ) : null}
      <a className={styles.linkBtn} href="/professionals" target="_blank" rel="noopener">
        {C.send_find}
      </a>
      {pros.length ? (
        <>
          <label className={styles.field} htmlFor={noteId}>
            <span>{C.send_note}</span>
            <textarea
              id={noteId}
              className={styles.input}
              maxLength={300}
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <div className={styles.shareRow}>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={!pick || busy}
              onClick={() => void send()}
            >
              {busy ? C.sending : C.send}
            </button>
          </div>
        </>
      ) : null}
      {sentTo.length ? (
        <ul className={styles.shareList} aria-label={C.send_heading}>
          {sentTo.map((c) => (
            <li key={c.id} className={styles.shareRow}>
              <span>{C.sent_to(nameOf(c.conversation_id) || C.send_someone)}</span>
              <button type="button" className={styles.btn} onClick={() => void stop(c.id)}>
                {C.stop}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {message ? (
        <p
          className={message.error ? styles.notice : styles.muted}
          role={message.error ? 'alert' : undefined}
        >
          {message.text}
        </p>
      ) : null}
    </section>
  );
}
