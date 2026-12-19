'use client';

import {
  PlanDetail,
  type HomeRequirements,
  type Lock,
  type Me,
  type PlanScene,
} from '@tatva/contracts';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { memberFetch } from '@/lib/member-api';
import { readPlanConversation } from '../conversation/draft-store';
import type { SheetsAccount } from '../DrawingSheetsCard';
import { Modal } from '../Modal';
import { memberSheetsClient } from '../pack/sheets';
import type { ProjectMenuEntry } from '../ProjectMenu';
import { savePlan } from '../store';
import styles from '../studio.module.css';
import type { RoomDesignerAccess } from './OpenInRoomDesigner';
import { useAccountFlag } from './account-flag';
import { AccountOffer, OFFER_COPY, showAccountOffer } from './AccountOffer';
import {
  accountSaveText,
  createAccountSync,
  SYNC_COPY,
  type AccountSaveState,
  type AccountSync,
} from './account-sync';
import { ConflictDialog } from './ConflictDialog';
import {
  hideOffer,
  markMoveAsked,
  moveAsked,
  offerHidden,
  readLink,
  VIEW_ONLY_COPY,
  viewOnlyRole,
  writeLink,
} from './link';
import { readMember, type MemberState } from './member-client';
import { deviceDesigns, MOVE_COPY } from './move-to-account';
import { MoveToAccountDialog } from './MoveToAccountDialog';
import { clearOutbox, readOutbox } from './outbox';
import { SignInForm, SIGN_IN_COPY } from './SignInForm';
import { VersionHistory, VERSION_COPY } from './VersionHistory';
import { isUploadedPlan, ProjectLink, UploadToProject } from './UploadToProject';

export const RECOVERY_COPY = {
  found: (time: string) => `We found changes from ${time} that were not saved.`,
  restore: 'Restore them',
  discard: 'Discard',
} as const;

const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

/**
 * BF-081 with DS-008 and DS-010: account saving inside the editor. It adds, only when web
 * sign-in is available here: the "Save to my account" offer (Simple, after the first design),
 * sign-in in a dialog (the design stays on screen), the move of this browser's designs on first
 * sign-in, the account copy of a linked design with its save words, the conflict dialog, crash
 * recovery from the outbox, and "Earlier versions of this design" (DS-011, Simple list).
 * With the flag off it returns nothing and changes nothing.
 */
export function useAccountSaving(input: {
  planId: string;
  simple: boolean;
  doc: PlanScene;
  locks: readonly Lock[];
  requirements: HomeRequirements | null;
  /** True once this browser has saved the design (BF-080). */
  savedOnDevice: boolean;
  /** "Use the other version" and "Restore this version": the editor loads the scene. */
  onReplaceScene: (scene: PlanScene) => void;
  /** W1.07: locks the server keeps that this device had not seen. */
  onServerLocks?: (locks: Lock[]) => void;
  /**
   * PS-06 (`mvx_plan_upload_in_project`): an uploaded plan offers "Save to my project" (with the
   * scale line) instead of the account offer, and a saved plan links back to its project.
   */
  upload?: { on: boolean; onSetScale: () => void };
}): {
  active: boolean;
  saveText: string | null;
  menuEntries: ProjectMenuEntry[];
  notices: ReactNode;
  dialogs: ReactNode;
  /** BF-140: the plan's id in the account while signed in and linked, else null (browser only). */
  accountPlanId: string | null;
  /** MVP-T18: the home project of the linked account plan, for the requirement list chip. */
  projectId: string | null;
  /** BF-140: "Save to my account" (sign in first when needed). */
  startSave: () => void;
  /** BF-141: the account has not got the latest change yet (a review asks "Save this version first"). */
  unsaved: boolean;
  /** BF-141: send the latest change to the account now. */
  saveNow: () => void;
  /**
   * BF-160 (D-BF-1602): DS-063 drawing sheets for this design, when signed in and the design is
   * saved to the account (the server answers "off" when `features.plan_sheets` is off).
   */
  sheets: SheetsAccount | null;
  /** EC-012 stage 1 (DS-037): the room inspector's room designer door; null when sign-in is off. */
  roomDesigner: RoomDesignerAccess | null;
  /**
   * BF-196 item 3 (D-BF-1964): true on a plan shared with this member as a viewer or commenter.
   * Nothing is sent to the account, saving and sharing are not offered, and a line says why.
   */
  viewOnly: boolean;
  /**
   * AHS-P05.9: the account version this browser last saved (read fresh), the `base_version` a
   * Tatva AI part proposal and its acceptance are made on. Null when not linked.
   */
  savedVersion: () => number | null;
  /**
   * AHS-P05.9: the server wrote `version` itself (an accepted Tatva AI suggestion). The link moves
   * to it and the editor's next state is not sent back, as for "Restore this version"; with a
   * `scene`, the editor loads it (one undo step).
   */
  adoptVersion: (version: number, scene?: PlanScene) => void;
  /** AHS-P05.8: opens the saved versions (restore, compare); null when not an account plan. */
  openVersions: (() => void) | null;
} {
  const flag = useAccountFlag();
  const { planId, simple, doc, locks, requirements, savedOnDevice, onReplaceScene } = input;
  const serverLocks = useRef(input.onServerLocks);
  useEffect(() => {
    serverLocks.current = input.onServerLocks;
  });
  const [member, setMember] = useState<MemberState>({
    kind: flag.enabled ? 'loading' : 'unavailable',
  });
  const [hidden, setHidden] = useState(() => offerHidden(planId));
  const [signInOpen, setSignInOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [state, setState] = useState<AccountSaveState>({ kind: 'idle' });
  const [linkTick, setLinkTick] = useState(0);
  /** PS-06: the project an uploaded plan was just saved to ("Project: <name>"). */
  const [projectName, setProjectName] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<{ at: string } | null>(null);
  const syncRef = useRef<AccountSync | null>(null);
  const pendingMove = useRef(false);
  /** A scene that came from the account is not sent back to it as a new version. */
  const skipNext = useRef(false);
  const fromAccount = useCallback(
    (scene: PlanScene) => {
      skipNext.current = true;
      onReplaceScene(scene);
    },
    [onReplaceScene],
  );

  useEffect(() => {
    if (!flag.enabled) return;
    let live = true;
    void readMember().then((m) => {
      if (live) setMember(m);
    });
    return () => {
      live = false;
    };
  }, [flag.enabled]);

  const me: Me | null = member.kind === 'signed_in' ? member.me : null;
  // linkTick re-reads the link after a move.
  const link = useMemo(
    () => (me ? readLink(planId, me.id) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [me, planId, linkTick],
  );

  const viewOnly = viewOnlyRole(link);

  // The account copy: one sync per linked design while signed in (never for a view-only role:
  // the server answers a viewer's or commenter's save as "not found").
  useEffect(() => {
    if (!link || viewOnlyRole(link)) return;
    const sync = createAccountSync({
      planId,
      link,
      onState: setState,
      onServerLocks: (l) => serverLocks.current?.(l),
    });
    syncRef.current = sync;
    // DS-010 item 9: changes from an earlier visit that were never sent are offered, never applied.
    const pending = readOutbox(planId);
    if (pending) {
      void memberFetch(`/plans/${link.moved_to}`, PlanDetail).then((r) => {
        if (!r.ok || new Date(pending.at) > new Date(r.data.updated_at))
          setRecovery({ at: pending.at });
        else clearOutbox(planId);
      });
    }
    return () => {
      sync.dispose();
      syncRef.current = null;
    };
  }, [link, planId]);

  // Every new present state goes to the account (the browser copy is saved by BF-080 first).
  const firstPush = useRef(true);
  useEffect(() => {
    const sync = syncRef.current;
    if (!sync) return;
    if (firstPush.current || skipNext.current) {
      // Opening, or a scene that came from the account, is not an edit: nothing to send.
      firstPush.current = false;
      skipNext.current = false;
      return;
    }
    sync.push(doc, {
      locks,
      turns: readPlanConversation(planId)?.turns ?? [],
      requirements,
    });
  }, [doc, locks, requirements, planId, link]);

  // PS-06: while an uploaded plan waits for "Save to my project", the move dialog does not open by
  // itself (it would put the plan in a new project of its own, with no choice of project).
  const holdMove = useRef(false);
  const holding = Boolean(input.upload?.on && !link && isUploadedPlan(doc));
  useEffect(() => {
    holdMove.current = holding;
  });
  // First sign-in on this browser: offer to move every browser design (all ticked).
  // D-W7-T1: only when a design here has no account copy yet. With nothing to move the dialog
  // stays shut and the member is not marked as asked, so a later design still gets the offer.
  useEffect(() => {
    if (!me) return;
    if (holdMove.current) return;
    if (!pendingMove.current && moveAsked(me.id)) return;
    let live = true;
    void deviceDesigns()
      .then((all) => all.some((d) => !d.moved))
      .catch(() => false)
      .then((waiting) => {
        if (!live) return;
        pendingMove.current = false;
        if (!waiting) return;
        markMoveAsked(me.id);
        setMoveOpen(true);
      });
    return () => {
      live = false;
    };
  }, [me]);

  const signedIn = (next: Me) => {
    setSignInOpen(false);
    pendingMove.current = true;
    setMember({ kind: 'signed_in', me: next });
  };

  // BF-160: the sheets client for a linked design (one per design and saved version).
  // The link is read again after every save state, so the version is the last one saved.
  const sheetsAccount = useMemo<SheetsAccount | null>(() => {
    const now = link && me ? (readLink(planId, me.id) ?? link) : null;
    return now
      ? {
          planId: now.moved_to,
          savedVersion: now.version,
          unsaved: state.kind !== 'saved' && state.kind !== 'idle',
          client: memberSheetsClient(),
        }
      : null;
  }, [link, me, planId, state]);

  const savedVersion = useCallback(
    () => (me ? (readLink(planId, me.id)?.version ?? null) : null),
    [me, planId],
  );
  const adoptVersion = useCallback(
    (version: number, scene?: PlanScene) => {
      const now = me ? readLink(planId, me.id) : null;
      if (!now) return;
      writeLink(planId, { ...now, version });
      // The editor's next state came from the account: it is not sent back as a new version.
      if (scene) fromAccount(scene);
      else skipNext.current = true;
      setLinkTick((t) => t + 1);
    },
    [me, planId, fromAccount],
  );

  const startSave = useCallback(() => {
    if (member.kind === 'signed_in') setMoveOpen(true);
    else setSignInOpen(true);
  }, [member.kind]);

  if (!flag.enabled || member.kind === 'unavailable' || member.kind === 'loading')
    return {
      active: false,
      saveText: null,
      menuEntries: [],
      notices: null,
      dialogs: null,
      accountPlanId: null,
      projectId: null,
      unsaved: false,
      saveNow: () => {},
      startSave,
      sheets: null,
      roomDesigner: null,
      viewOnly: false,
      savedVersion,
      adoptVersion,
      openVersions: null,
    };

  // PS-06: an uploaded plan not yet in the account is saved into a project from one panel.
  const uploadPanel = Boolean(input.upload?.on && !link && !viewOnly && isUploadedPlan(doc));
  const offer =
    !uploadPanel &&
    showAccountOffer({
      simple,
      member: member.kind,
      firstDesignChosen: doc.walls.length > 0,
      savedOnDevice,
      hidden,
      linked: Boolean(link),
    });

  const menuEntries: ProjectMenuEntry[] = [];
  if (!link && !viewOnly && !uploadPanel)
    menuEntries.push({ id: 'account-save', label: OFFER_COPY.menu, onSelect: startSave });
  if (me)
    menuEntries.push({
      id: 'account-move',
      label: MOVE_COPY.menu,
      onSelect: () => setMoveOpen(true),
    });
  if (link && !viewOnly)
    menuEntries.push({
      id: 'account-versions',
      label: VERSION_COPY.title,
      onSelect: () => setVersionsOpen(true),
    });

  const notices = (
    <>
      {uploadPanel && input.upload ? (
        <UploadToProject
          scene={doc}
          userId={me?.id ?? null}
          onSignIn={() => setSignInOpen(true)}
          onSetScale={input.upload.onSetScale}
          onSaved={(next, name) => {
            writeLink(planId, next);
            setProjectName(name);
            setLinkTick((t) => t + 1);
          }}
        />
      ) : null}
      {input.upload?.on && link?.project_id && !viewOnly ? (
        <p className={styles.accountOfferText} role="note">
          <ProjectLink projectId={link.project_id} name={projectName} />
        </p>
      ) : null}
      {viewOnly ? (
        <p className={styles.notice} role="note" data-testid="view-only-line">
          {VIEW_ONLY_COPY[viewOnly]}
        </p>
      ) : null}
      {offer ? (
        <AccountOffer
          onSave={startSave}
          onNotNow={() => {
            hideOffer(planId);
            setHidden(true);
          }}
        />
      ) : null}
      {recovery ? (
        <div
          className={styles.accountOffer}
          role="region"
          aria-label={RECOVERY_COPY.restore}
          data-testid="account-recovery"
        >
          <span className={styles.accountOfferText}>{RECOVERY_COPY.found(hhmm(recovery.at))}</span>
          <span className={styles.accountOfferActions}>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              onClick={() => {
                const entry = readOutbox(planId);
                setRecovery(null);
                if (entry) {
                  onReplaceScene(entry.scene);
                  syncRef.current?.saveNow();
                }
              }}
            >
              {RECOVERY_COPY.restore}
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              onClick={() => {
                clearOutbox(planId);
                setRecovery(null);
              }}
            >
              {RECOVERY_COPY.discard}
            </button>
          </span>
        </div>
      ) : null}
      {state.kind === 'signed_out' ? (
        <p className={styles.notice} role="alert">
          {SYNC_COPY.signed_out}{' '}
          <button type="button" className={styles.linkBtn} onClick={() => setSignInOpen(true)}>
            Sign in
          </button>
        </p>
      ) : null}
      {state.kind === 'limit' ? (
        <p className={styles.notice} role="alert">
          {SYNC_COPY.limit}
        </p>
      ) : null}
    </>
  );

  const dialogs = (
    <>
      <Modal open={signInOpen} onClose={() => setSignInOpen(false)} title={SIGN_IN_COPY.title}>
        {signInOpen ? <SignInForm onSignedIn={signedIn} /> : null}
      </Modal>
      {me ? (
        <MoveToAccountDialog
          open={moveOpen}
          userId={me.id}
          currentPlanId={planId}
          onClose={() => setMoveOpen(false)}
          onMoved={() => setLinkTick((t) => t + 1)}
        />
      ) : null}
      {state.kind === 'conflict' ? (
        <ConflictDialog
          onKeepMine={() => syncRef.current?.keepMine() ?? Promise.resolve()}
          onTakeTheirs={async () => {
            const sync = syncRef.current;
            if (!sync) return;
            // "Use the other version": keep mine as a browser copy first, so it can be recovered.
            const copyId = `copy-${Date.now().toString(36)}`;
            await savePlan(copyId, {
              ...doc,
              name: `${doc.name} (unsaved copy, ${hhmm(new Date().toISOString())})`.slice(0, 80),
            });
            const theirs = await sync.takeTheirs();
            if (theirs) fromAccount(theirs);
          }}
        />
      ) : null}
      {link ? (
        <VersionHistory
          open={versionsOpen}
          onClose={() => setVersionsOpen(false)}
          accountPlanId={link.moved_to}
          simple={simple}
          onRestored={(scene, version) => {
            setVersionsOpen(false);
            if (me) writeLink(planId, { ...link, version });
            fromAccount(scene);
            setLinkTick((t) => t + 1);
          }}
        />
      ) : null}
    </>
  );

  return {
    active: true,
    saveText: link && me ? (viewOnly ? VIEW_ONLY_COPY.status : accountSaveText(state)) : null,
    menuEntries,
    notices,
    dialogs,
    accountPlanId: link && me ? link.moved_to : null,
    // MVP-T18: the home project this account plan belongs to (for the requirement list chip).
    projectId: link && me ? (link.project_id ?? null) : null,
    startSave,
    unsaved: Boolean(link && me) && state.kind !== 'saved' && state.kind !== 'idle',
    saveNow: () => syncRef.current?.saveNow(),
    sheets: viewOnly ? null : sheetsAccount,
    roomDesigner: viewOnly
      ? null
      : { planId: link && me ? link.moved_to : null, onSaveToAccount: startSave },
    viewOnly: Boolean(viewOnly),
    savedVersion,
    adoptVersion,
    // AHS-P05.8: the 3D editor's History tab opens the same saved versions (restore, compare).
    openVersions: link && me ? () => setVersionsOpen(true) : null,
  };
}
