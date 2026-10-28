import { ConsentResult, LegalNoticeList, type LegalNotice } from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { router } from 'expo-router';
import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { BackHandler, Linking, Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Checkbox } from '@/components/Choice';
import { Divider } from '@/components/Display';
import { FieldMessage } from '@/components/FieldMessage';
import { Dialog } from '@/components/Overlays';
import { ProgressSteps } from '@/components/ProgressSteps';
import { ScreenOfflineBanner } from '@/components/SignInParts';
import { Banner, ErrorState } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { api, ApiError } from '@/lib/api';
import { NoContent, useAuth } from '@/lib/auth';
import { messageFor } from '@/lib/errors';
import { siteUrl } from '@/lib/links';
import { routeFor } from '@/lib/routing';
import { useScreenOffline } from '@/lib/screen-offline';
import { shortDate } from '@/lib/sign-in-flow';
import { color, FONT, radius, size, space } from '@/theme';

const keys = new IdempotencyKeys();

/** The notice as a ruled contents page of seven plain questions (sheet NROWS). */
const ROWS = [
  'What we collect',
  'Why we collect it',
  'Who can see it',
  'Where it is processed',
  'How long we keep it',
  'How to withdraw or delete',
  'Grievance officer',
];
/**
 * Plain summaries shown while counsel's text is not final (first-open release, D5). Written from
 * the settled parts of the website privacy notice (tatva-website `legal.privacy`) and the deploy
 * record (D-RW-01, Singapore); nothing here goes beyond them. Counsel's summary replaces each one
 * as soon as the notice stops being a placeholder (`rowText`).
 */
const SUMMARY: Record<string, string> = {
  'What changed': 'We updated the notice. Please read each part again before you agree.',
  'What we collect':
    'Your name, mobile number, the area you choose, your boards and your messages. For professionals, also verification documents and portfolio photos.',
  'Why we collect it':
    'To run the app: show verified professionals, keep your boards and carry your messages. We do not sell personal data.',
  'Who can see it':
    'Your phone number is never shown to other members. Verification documents are opened only by the verification team, every view is recorded, and they never appear on a profile.',
  'Where it is processed': "On Tatva's servers in Singapore.",
  'How long we keep it':
    'While your account is open. When you delete your account, some records are kept only for as long as the law requires.',
  'How to withdraw or delete':
    'You can withdraw a consent, turn off notifications and delete your account in Account, then Privacy.',
  'Grievance officer':
    "If a complaint isn't resolved in the app, you can write to our grievance officer. Their contact details will be published before launch.",
};
const SUMMARY_NOTE = 'Summary. The full notice is being finalised.'; // PROPOSED

/** Seven row bars of the loading skeleton, widths as drawn. */
const BONES = [40, 44, 34, 48, 40, 52, 36] as const;
const CHANGED = 'What changed';
const AGREE = 'I have read and agree to the Terms of Use.';
const LEDE =
  'Please read what we collect and why. You can change your choices later in Account, then Privacy.';

/** A summary entry from the notice for one row, keyed by its snake-case name, when counsel gave one. */
function rowText(notices: LegalNotice[], row: string): string | null {
  const key = row.toLowerCase().replace(/[^a-z]+/g, '_');
  for (const n of notices) {
    const v = n.summary[key];
    if (!n.is_placeholder && typeof v === 'string') return v;
  }
  return null;
}

/** One disclosure row (A-18 list): 56 high, hairlines, chevron turns on open. */
function NoticeRow({
  title,
  open,
  onToggle,
  text,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  text: string | null;
}) {
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      >
        <Text variant="body" style={styles.rowTitle}>
          {title}
        </Text>
        <Chevron
          size={size.iconMd}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.textTertiary}
        />
      </Pressable>
      {open ? (
        text ? (
          <Text variant="body" tone="secondary" style={styles.rowBody}>
            {text}
          </Text>
        ) : (
          <View style={styles.counsel}>
            <Text variant="body" tone="secondary">
              {SUMMARY[title] ?? ''}
            </Text>
            <Text variant="caption" tone="tertiary">
              {SUMMARY_NOTE}
            </Text>
          </View>
        )
      ) : null}
      <Divider />
    </View>
  );
}

/**
 * A-18 Consent and privacy notice (prompt 06.4; REQ-CNS-001 to 004). Step 1 of 3, no back
 * arrow. The notice is a ruled list of seven questions; the checkbox is never pre-ticked and gates
 * "Agree and continue" (validated on tap). Privacy notice and Terms are accepted together with the
 * purposes each notice lists. "Not now" asks once, then removes the phone-only account and
 * returns to Welcome (MVP-D-050). Re-consent for an existing member drops the step indicator and
 * opens "What changed" first.
 */
export default function ConsentScreen() {
  const { state, setMe, forget } = useAuth();
  const offline = useScreenOffline();
  const reconsent = state.kind === 'signed_in' && state.me.consent.reason === 'material_change';
  const [notices, setNotices] = useState<LegalNotice[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [updated, setUpdated] = useState(false);
  const [open, setOpen] = useState<string[]>(reconsent ? [CHANGED] : []);
  const [ticked, setTicked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [leaveAsk, setLeaveAsk] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api.request('/legal/notices/current', { schema: LegalNoticeList }).then(
        (list) => {
          setNotices(list.data);
          setLoadFailed(false);
        },
        () => setLoadFailed(true),
      ),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  // Android back asks the same question as "Not now".
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setLeaveAsk(true);
      return true;
    });
    return () => sub.remove();
  }, []);

  async function agree() {
    if (!notices || saving || offline) return;
    if (!ticked) {
      setError('Tick the box to agree to the Terms of Use.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await api.request('/me/consents', {
        method: 'POST',
        idempotencyKey: keys.keyFor('consent-given'),
        body: {
          action: 'given',
          consents: notices.map((n) => ({ notice_id: n.id, purposes: n.purposes })),
        },
        schema: ConsentResult,
      });
      keys.release('consent-given');
      setMe(result.me);
      router.replace(
        routeFor(
          result.next === 'name' ? 'name' : result.me.onboarding.role_done ? 'home' : 'role',
        ),
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === 'NOTICE_NOT_CURRENT') {
        // 409: the notice changed while the person was reading. Reload and clear the tick.
        keys.release('consent-given');
        setUpdated(true);
        setTicked(false);
        setNotices(null);
        await load();
      } else {
        setError("We couldn't save your agreement. Nothing has been stored yet. Try again.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function leave() {
    setLeaving(true);
    setLeaveError(null);
    try {
      await api.request('/me/consents', {
        method: 'POST',
        idempotencyKey: keys.keyFor('consent-declined'),
        body: { action: 'declined' },
        schema: NoContent,
      });
      keys.release('consent-declined');
      setLeaveAsk(false);
      await forget();
      router.replace('/welcome');
    } catch (err) {
      setLeaveError(messageFor(err));
    } finally {
      setLeaving(false);
    }
  }

  const notNow = (
    <Button
      label="Not now"
      variant="tertiary"
      size="md"
      disabled={saving}
      onPress={() => setLeaveAsk(true)}
    />
  );
  const dialog = (
    <Dialog
      visible={leaveAsk}
      title="Leave without an account?"
      body="Tatva can't create your account without this agreement. You can come back any time."
      confirmLabel="Go back"
      cancelLabel="Leave"
      onConfirm={() => setLeaveAsk(false)}
      onCancel={() => void leave()}
      onRequestClose={() => setLeaveAsk(false)}
      submitting={leaving}
      submittingLabel="Leaving"
      error={leaveError}
    />
  );
  const steps = reconsent ? null : <ProgressSteps step={1} total={3} />;
  const title = reconsent
    ? "We've updated our privacy notice"
    : 'Before we begin: how Tatva uses your information';
  const offlineBanner = offline ? (
    <ScreenOfflineBanner message="The notice you loaded stays readable." />
  ) : null;

  if (loadFailed && !notices) {
    return (
      <TaskScreen title={title} lede={LEDE} appBar={false} lead={steps} banner={offlineBanner}>
        <ErrorState
          variant="page"
          title="We couldn't load the privacy notice"
          message="You can't continue without reading it. Try again."
          retrying={retrying}
          onRetry={() => {
            setRetrying(true);
            void load().finally(() => setRetrying(false));
          }}
        />
        {notNow}
        {dialog}
      </TaskScreen>
    );
  }

  if (!notices) {
    return (
      <TaskScreen
        title={title}
        lede={LEDE}
        appBar={false}
        lead={steps}
        banner={offlineBanner}
        footerEdge
        footer={
          <>
            <Checkbox label={AGREE} checked={false} onChange={() => undefined} disabled />
            <Button
              label="Agree and continue"
              onPress={() => undefined}
              disabled
              reason="Loading the notice"
            />
            {notNow}
          </>
        }
      >
        <View
          accessibilityLabel="Loading the privacy notice"
          accessibilityState={{ busy: true }}
          style={styles.skeleton}
        >
          {BONES.map((w, i) => (
            <View key={i} style={styles.row}>
              <View style={[styles.bone, { width: `${w}%` }]} />
            </View>
          ))}
        </View>
        {dialog}
      </TaskScreen>
    );
  }

  const privacy = notices.find((n) => n.kind === 'privacy');
  const terms = notices.find((n) => n.kind === 'terms');
  const rows = reconsent ? [CHANGED, ...ROWS] : ROWS;
  const toggle = (r: string) =>
    setOpen((o) => (o.includes(r) ? o.filter((x) => x !== r) : [...o, r]));

  return (
    <TaskScreen
      title={title}
      lede={LEDE}
      appBar={false}
      lead={
        steps || updated ? (
          <>
            {steps}
            {updated ? (
              <Banner
                tone="info"
                title="The privacy notice was updated a moment ago"
                message="Please read the new version to continue."
              />
            ) : null}
          </>
        ) : undefined
      }
      banner={offlineBanner}
      footerEdge
      footer={
        <>
          <Checkbox
            label={AGREE}
            checked={ticked}
            onChange={(v) => {
              setTicked(v);
              if (v) setError(null);
            }}
            disabled={saving}
          />
          {error ? <FieldMessage message={error} /> : null}
          <Button
            label="Agree and continue"
            loadingLabel="Saving"
            loading={saving}
            disabled={offline}
            reason={offline ? "You're offline. Connect to read and accept the notice." : undefined}
            onPress={() => void agree()}
          />
          {notNow}
        </>
      }
    >
      <View>
        <Divider />
        {rows.map((r) => (
          <NoticeRow
            key={r}
            title={r}
            open={open.includes(r)}
            onToggle={() => toggle(r)}
            text={rowText(notices, r)}
          />
        ))}
      </View>
      <View style={styles.links}>
        {privacy ? (
          <Text
            variant="label"
            tone="link"
            accessibilityRole="link"
            onPress={() => void Linking.openURL(siteUrl(privacy.body_url))}
            style={styles.link}
          >
            Read the full privacy notice
          </Text>
        ) : null}
        {terms ? (
          <Text
            variant="label"
            tone="link"
            accessibilityRole="link"
            onPress={() => void Linking.openURL(siteUrl(terms.body_url))}
            style={styles.link}
          >
            Read the Terms of Use
          </Text>
        ) : null}
        {privacy ? (
          <Text variant="caption" tone="tertiary">
            Notice version {privacy.version}
            {privacy.is_placeholder ? ' (draft)' : ''}, {shortDate(privacy.effective_at)}
          </Text>
        ) : null}
      </View>
      {dialog}
    </TaskScreen>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: size.row,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
  },
  rowPressed: { backgroundColor: color.bgSubtle },
  rowTitle: { flex: 1, fontFamily: FONT.textMedium },
  rowBody: { paddingBottom: space[16] },
  counsel: {
    borderWidth: size.hairline,
    borderStyle: 'dashed',
    borderColor: color.borderControl,
    borderRadius: radius.tile,
    padding: space[12],
    marginBottom: space[16],
    gap: space[8],
    alignItems: 'flex-start',
  },
  links: { gap: space[4] },
  link: { minHeight: size.target, textAlignVertical: 'center', paddingVertical: space[12] },
  skeleton: { gap: 0 },
  bone: { height: space[16], borderRadius: radius.xs, backgroundColor: color.bgSunken },
});
