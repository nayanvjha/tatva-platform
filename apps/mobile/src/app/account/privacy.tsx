import { ConsentHistory, ConsentResult, type Consent, type HeldConsent } from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { BackHandler, Linking, StyleSheet, View } from 'react-native';
import { ExternalMark, RowGroup, ValueChevron } from '@/components/AccountParts';
import { AiProcessingReview } from '@/components/ai/AiProcessingReview';
import { ACCOUNT_ROWS } from '@/components/ai/copy';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/Display';
import { Dialog, useToast } from '@/components/Overlays';
import { Bone, Bones } from '@/components/pro/parts';
import { PushedScreen } from '@/components/PushedScreen';
import { Banner, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAppFlags } from '@/lib/boards';
import { formatDay } from '@/lib/dates';
import { messageFor } from '@/lib/errors';
import { openNotice, websiteUrl } from '@/lib/links';
import { space } from '@/theme';

const keys = new IdempotencyKeys();
/** One key per notice, so a failed withdrawal never replays onto another notice (D-NG-45). */
const actionFor = (noticeId: string) => `consent-withdrawn:${noticeId}`;

/** The website's grievance officer page (tatva-website `legal/grievance`). */
const GRIEVANCE_PATH = '/legal/grievance';

/** The account sheet's strings for this section. */
export const PRIVACY = {
  title: 'Privacy and consent',
  agreed: 'What you agreed to',
  choices: 'Choices you can change',
  choicesNote:
    'You can withdraw consent here at any time. It takes one step, the same as giving it.',
  questions: 'Questions or complaints',
  grievance: 'Grievance officer',
  accepted: (version: string, at: string) => `Version ${version}, accepted ${formatDay(at)}`,
  viewCaption: (version: string, at: string) =>
    `Version ${version}. You accepted this on ${formatDay(at)}.`,
  // EC-008 (spec EC-X-01, D-EC-03): said where AI processing is listed.
  aiWhere: 'Photos you use with Design with Tatva AI may be processed outside India.',
  aiOn: (at: string) => `Used for Design with Tatva AI. Agreed ${formatDay(at)}`,
  aiOff: (at: string) => `Withdrawn ${formatDay(at)}`,
  withdraw: 'Withdraw consent',
  offline: 'Connect to make changes.',
  dialogTitle: 'Withdraw your consent?',
  dialogBodyPro:
    "Tatva can't run your account without this consent. Your public profile and portfolio will be removed from Tatva and your account will be deleted after 14 days.",
  dialogBodyHomeowner:
    "Tatva can't run your account without this consent. Your account and details will be deleted after 14 days.",
  dialogConfirm: 'Continue to delete account',
  dialogCancel: 'Keep my consent',
} as const;

/** The two notices a member accepts at A-18; AI processing is its own notice (D-MB8-04). */
const NOTICE_TITLE: Record<string, string> = { privacy: 'Privacy notice', terms: 'Terms' };
const FULL_NOTICE: Record<string, string> = {
  privacy: 'Read the full privacy notice',
  terms: 'Read the Terms of Use',
};
const AI_KIND = 'ai_processing';

/**
 * Privacy and consent (account sheet, A-09 section): ruled groups as the sheet draws them. "What
 * you agreed to" lists each accepted notice with its version and date and opens the A-18 view
 * mode with a pinned "Withdraw consent" (REQ-CNS-006, FND-CONS-5: one step, the same as giving
 * it). "Choices you can change" holds AI processing, On or Off, only while `features.ai` is on.
 * "Grievance officer" opens the website page: no name or contact is published yet (MVP-D-032),
 * and the app never invents one (D-NG-43).
 */
export default function PrivacyScreen() {
  const { state: auth, setMe } = useAuth();
  const toast = useToast();
  const offline = useOffline();
  const flags = useAppFlags();
  const [history, setHistory] = useState<{ held: HeldConsent[]; events: Consent[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<HeldConsent | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiReview, setAiReview] = useState(false);
  const [version, setVersion] = useState(0);

  const me = auth.kind === 'signed_in' ? auth.me : null;
  // The professional consequence names the public profile first (account sheet, prompt 30.1).
  const pro = !!me && (me.roles.includes('professional') || me.professional !== null);

  useEffect(() => {
    let active = true;
    api
      .request('/me/consents', { schema: ConsentHistory })
      .then((h) => {
        if (!active) return;
        setHistory({ held: h.current, events: h.data });
        setLoadError(null);
      })
      .catch((err: unknown) => active && setLoadError(messageFor(err)));
    return () => {
      active = false;
    };
  }, [version]);

  // The view mode is a page of its own: Android back returns to the list.
  useEffect(() => {
    if (!viewing) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (confirming) return false;
      setViewing(null);
      return true;
    });
    return () => sub.remove();
  }, [viewing, confirming]);

  /**
   * Withdraws every purpose held on the viewed notice, as A-18 gave them together (D-NG-44, founder confirmed 28 Oct 2026).
   * Which purposes can be withdrawn separately is counsel's (account sheet open items).
   */
  async function withdraw(h: HeldConsent) {
    setBusy(true);
    setError(null);
    try {
      const result = await api.request('/me/consents', {
        method: 'POST',
        body: {
          action: 'withdrawn',
          consents: [{ notice_id: h.notice.id, purposes: h.purposes }],
        },
        idempotencyKey: keys.keyFor(actionFor(h.notice.id)),
        schema: ConsentResult,
      });
      keys.release(actionFor(h.notice.id));
      setMe(result.me);
      setConfirming(false);
      if (result.next === 'delete_account') {
        router.replace('/account/delete?from=withdraw');
        return;
      }
      toast('Consent withdrawn');
      setViewing(null);
      setVersion((v) => v + 1);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  if (viewing) {
    const essential = viewing.purposes.some((p) => viewing.essential_purposes.includes(p));
    const kind = viewing.notice.kind;
    return (
      <PushedScreen
        title={NOTICE_TITLE[kind] ?? PRIVACY.title}
        onBack={() => setViewing(null)}
        footerEdge
        footer={
          <Button
            label={PRIVACY.withdraw}
            variant="tertiary"
            disabled={offline || busy}
            reason={offline ? PRIVACY.offline : undefined}
            onPress={() => {
              setError(null);
              setConfirming(true);
            }}
          />
        }
      >
        <Text variant="caption" tone="secondary">
          {PRIVACY.viewCaption(viewing.notice.version, viewing.given_at)}
        </Text>
        {kind === 'privacy' || kind === 'terms' ? (
          <View style={styles.start}>
            <Button
              label={FULL_NOTICE[kind] ?? ''}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={() => void openNotice(kind)}
            />
          </View>
        ) : null}
        <Dialog
          visible={confirming}
          title={essential ? PRIVACY.dialogTitle : 'Withdraw consent?'}
          body={
            essential
              ? pro
                ? PRIVACY.dialogBodyPro
                : PRIVACY.dialogBodyHomeowner
              : 'The features that rely on it stop for your account. You can agree again later.'
          }
          confirmLabel={essential ? PRIVACY.dialogConfirm : 'Withdraw'}
          cancelLabel={PRIVACY.dialogCancel}
          destructive
          submitting={busy}
          error={error}
          onConfirm={() => void withdraw(viewing)}
          onCancel={() => setConfirming(false)}
        />
      </PushedScreen>
    );
  }

  const held = history?.held ?? [];
  const notices = held.filter((h) => h.notice.kind !== AI_KIND && h.purposes.length > 0);
  const aiHeld = held.find((h) => h.notice.kind === AI_KIND && h.purposes.length > 0);
  // History is newest first, so the first AI withdrawal is the latest one.
  const aiWithdrawn = history?.events.find(
    (e) => e.notice.kind === AI_KIND && e.action === 'withdrawn',
  );
  const aiValue = aiHeld ? 'On' : 'Off';
  const aiLine = aiHeld
    ? PRIVACY.aiOn(aiHeld.given_at)
    : aiWithdrawn
      ? PRIVACY.aiOff(aiWithdrawn.created_at)
      : undefined;
  const grievance = websiteUrl(GRIEVANCE_PATH);

  return (
    <PushedScreen title={PRIVACY.title}>
      <View style={styles.groups}>
        {history === null && !loadError ? (
          <Bones label="Loading">
            <View style={styles.groups}>
              <RowGroup title={PRIVACY.agreed}>
                <RowBones />
                <RowBones />
              </RowGroup>
              {flags.ai ? (
                <RowGroup title={PRIVACY.choices}>
                  <RowBones />
                </RowGroup>
              ) : null}
            </View>
          </Bones>
        ) : null}
        {loadError ? <Banner tone="danger" title="That didn't work." message={loadError} /> : null}
        {history ? (
          <>
            <RowGroup title={PRIVACY.agreed}>
              {notices.length ? (
                notices.map((h) => (
                  <ListRow
                    key={h.notice.id}
                    title={NOTICE_TITLE[h.notice.kind] ?? h.notice.kind}
                    supporting={PRIVACY.accepted(h.notice.version, h.given_at)}
                    onPress={() => setViewing(h)}
                  />
                ))
              ) : (
                <Text variant="body">You have no consent in place.</Text>
              )}
            </RowGroup>
            {flags.ai ? (
              <RowGroup title={PRIVACY.choices} note={PRIVACY.choicesNote}>
                <ListRow
                  title={ACCOUNT_ROWS.processing}
                  supporting={aiLine}
                  accessibilityLabel={[ACCOUNT_ROWS.processing, aiLine, aiValue]
                    .filter(Boolean)
                    .join(', ')}
                  trailing={<ValueChevron value={aiValue} />}
                  onPress={() => setAiReview(true)}
                />
                <Text variant="caption" tone="tertiary">
                  {PRIVACY.aiWhere}
                </Text>
              </RowGroup>
            ) : null}
          </>
        ) : null}
        <RowGroup title={PRIVACY.questions}>
          <ListRow
            title={PRIVACY.grievance}
            trailing={<ExternalMark />}
            accessibilityLabel={`${PRIVACY.grievance}, opens the Tatva website`}
            disabled={!grievance}
            onPress={() => grievance && void Linking.openURL(grievance)}
          />
        </RowGroup>
      </View>
      {aiReview && me ? (
        <AiProcessingReview
          role={me.active_role === 'professional' ? 'professional' : 'homeowner'}
          onClose={() => {
            setAiReview(false);
            setVersion((v) => v + 1);
          }}
        />
      ) : null}
    </PushedScreen>
  );
}

/** One ruled row's skeleton: a title bar and a shorter supporting bar. */
function RowBones() {
  return (
    <View style={styles.rowBones}>
      <Bone width="45%" height={space[16]} />
      <Bone width="70%" height={space[12]} />
    </View>
  );
}

const styles = StyleSheet.create({
  groups: { gap: space[24] },
  start: { alignSelf: 'flex-start' },
  rowBones: { gap: space[8], paddingVertical: space[12] },
});
