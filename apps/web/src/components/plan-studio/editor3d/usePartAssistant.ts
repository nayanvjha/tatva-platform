'use client';

import {
  ApplyPartCommandsResult,
  PartProposalResult,
  PlanDetail,
  type PlanScene,
} from '@tatva/contracts';
import type { PartCommand } from '@tatva/design';
import { useCallback, useEffect, useRef, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import type { Units } from '../format';
import { acceptedSummary, assistError, type AssistState, stateFromResult } from './part-assistant';

/** What the panel needs from the editor's account saving (`useAccountSaving`). */
export interface AssistAccount {
  accountPlanId: string | null;
  unsaved: boolean;
  saveNow: () => void;
  savedVersion: () => number | null;
  adoptVersion: (version: number, scene?: PlanScene) => void;
}

const key = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/**
 * AHS-P05.9: the Tatva AI panel's state, kept by the editor (so it survives the 1024 dock tab and
 * the 768 sheet closing). Every request names the account version this browser last saved; a send
 * while a change is still being saved saves it first. Accept posts the stored proposal's approve
 * (recorded on the run), then runs the same command through the editor's history as one undo
 * step (`onApply`) and moves the account link to the server's new version without sending it back
 * (`adoptVersion`). If the editor's engine refused the command after the server took it, the
 * server's scene is loaded instead, so the screen always shows what was saved.
 */
export function usePartAssistant(input: {
  doc: PlanScene;
  pieceId: string | null;
  pieceLabel: string;
  /** The editor's units, for the change lines. */
  units?: Units;
  account: AssistAccount;
  /** Runs the command as one undo step with the undo toast; false when the engine refused it. */
  onApply: (command: PartCommand, summary: string) => boolean;
  fetcher?: typeof fetch;
}) {
  const { doc, pieceId, pieceLabel, units = 'metric', account, onApply, fetcher } = input;
  const [state, setState] = useState<AssistState>({ kind: 'idle' });
  const [needSave, setNeedSave] = useState(false);
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );
  // The editor's latest plan, apply and account, read after a request comes back (never stale).
  const docRef = useRef(doc);
  const applyRef = useRef(onApply);
  const accountRef = useRef(account);
  useEffect(() => {
    docRef.current = doc;
    applyRef.current = onApply;
    accountRef.current = account;
  });

  const send = useCallback(
    async (message: string) => {
      const planId = account.accountPlanId;
      const text = message.trim().slice(0, 600);
      if (!planId || !pieceId || !text) return;
      if (offline()) {
        setState({ kind: 'error', error: 'offline', message: text });
        return;
      }
      const base = account.savedVersion();
      if (account.unsaved || base === null) {
        account.saveNow();
        setNeedSave(true);
        return;
      }
      setNeedSave(false);
      setState({ kind: 'sending', message: text });
      const r = await memberFetch(
        `/plans/${planId}/parts/proposals`,
        PartProposalResult,
        {
          method: 'POST',
          body: { base_version: base, object_id: pieceId, message: text },
          headers: { 'Idempotency-Key': key() },
        },
        fetcher,
      );
      if (!live.current) return;
      if (!r.ok) {
        setState({ kind: 'error', error: assistError(r.status, r.code), message: text });
        return;
      }
      setState(stateFromResult(docRef.current, text, r.data, units));
    },
    [account, pieceId, units, fetcher],
  );

  /** An answer to Tatva AI's question goes with the first request, as one message. */
  const answer = useCallback(
    (reply: string) => {
      if (state.kind !== 'question') return;
      void send(`${state.message}. ${reply.trim()}`);
    },
    [state, send],
  );

  const accept = useCallback(async () => {
    if (state.kind !== 'proposal' || state.busy) return;
    const planId = account.accountPlanId;
    if (!planId) return;
    if (offline()) {
      setState({ kind: 'error', error: 'offline', message: state.message });
      return;
    }
    const { shown, message } = state;
    setState({ ...state, busy: true });
    const p = shown.result.proposal;
    const r = await memberFetch(
      `/plans/${planId}/parts/proposals/${p.proposal_id}/approve`,
      ApplyPartCommandsResult,
      {
        method: 'POST',
        body: { base_version: p.base_version },
        // One key per proposal: a retry after a lost answer replays, never applies twice.
        headers: { 'Idempotency-Key': `accept-${p.proposal_id}` },
      },
      fetcher,
    );
    if (!live.current) return;
    if (!r.ok) {
      setState({ kind: 'error', error: assistError(r.status, r.code), message });
      return;
    }
    const summary = acceptedSummary(shown, pieceLabel);
    if (applyRef.current(shown.command, summary)) accountRef.current.adoptVersion(r.data.version);
    else {
      // The server took it but this editor's engine did not: load what the server saved.
      const d = await memberFetch(`/plans/${planId}`, PlanDetail, {}, fetcher);
      if (d.ok) accountRef.current.adoptVersion(d.data.current_version, d.data.scene);
    }
    if (live.current) setState({ kind: 'accepted', summary, version: r.data.version });
  }, [state, account, pieceLabel, fetcher]);

  const reject = useCallback(async () => {
    if (state.kind !== 'proposal' || state.busy) return;
    const planId = account.accountPlanId;
    const p = state.shown.result.proposal;
    setState({ kind: 'rejected' });
    // Kept for the review of Tatva AI's answers (AHS-P10.3); the plan is unchanged either way.
    if (planId)
      await memberFetch(
        `/plans/${planId}/parts/proposals/${p.proposal_id}/reject`,
        null,
        { method: 'POST', body: { reason: null } },
        fetcher,
      );
  }, [state, account, fetcher]);

  const reset = useCallback(() => {
    setNeedSave(false);
    setState({ kind: 'idle' });
  }, []);

  /** "Try again" and "Review again": the same words, asked on the version saved now. */
  const retry = useCallback(() => {
    if (state.kind === 'error') void send(state.message);
  }, [state, send]);

  const preview = state.kind === 'proposal' ? state.shown.preview : null;
  return { state, needSave, send, answer, accept, reject, reset, retry, preview };
}

export type PartAssistant = ReturnType<typeof usePartAssistant>;
