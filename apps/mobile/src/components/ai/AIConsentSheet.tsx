import { Clock, Server, ToggleLeft, Upload, type LucideIcon } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { BottomSheet, Dialog } from '../Overlays';
import { TextLink } from '../SignInParts';
import { Banner } from '../States';
import { Text } from '../Text';
import { CONSENT, type AiRole } from './copy';

export type ConsentBlockId = 'sent' | 'who' | 'kept' | 'choices';

/** The four blocks in their order (68.4), each with its icon. */
export function consentBlocks(
  role: AiRole,
  unkeptDays: number | null = null,
): { id: ConsentBlockId; icon: LucideIcon; title: string; lines: string[] }[] {
  const pro = role === 'professional';
  return [
    {
      id: 'sent',
      icon: Upload,
      title: CONSENT.sentTitle,
      lines: [
        pro ? CONSENT.sentProfessional : CONSENT.sentHomeowner,
        CONSENT.sentNever,
        ...(pro ? [CONSENT.proClients] : []),
      ],
    },
    {
      id: 'who',
      icon: Server,
      title: CONSENT.whoTitle,
      lines: [CONSENT.whoProvider, CONSENT.whoWhere],
    },
    {
      id: 'kept',
      icon: Clock,
      title: CONSENT.keptTitle,
      lines: [CONSENT.keptRetention, CONSENT.keptUnkept(unkeptDays)].filter(
        (l): l is string => l !== null,
      ),
    },
    { id: 'choices', icon: ToggleLeft, title: CONSENT.choicesTitle, lines: [CONSENT.choicesBody] },
  ];
}

/**
 * AIConsentSheet (prompt 68.4, CANON section 12.5.5): the one-time AI processing consent, separate
 * from A-18. Four labelled blocks with icons, counsel text as marked `[COUNSEL]` placeholders,
 * nothing pre-ticked, and "Agree and continue" and "Not now" as two equal full-width buttons in
 * the footer. Closing the sheet counts as "Not now". Review mode (Account, AI-10) shows the same
 * content with "AI processing is on since {date}" and "Turn off AI processing", which asks once in
 * a Dialog: withdrawal takes no more steps than consent. The host shows it before any camera or
 * photo permission prompt (MB-9 relies on this order).
 */
export function AIConsentSheet({
  visible,
  role = 'homeowner',
  givenOn,
  review = false,
  unkeptDays = null,
  onAgree,
  onNotNow,
  onWithdraw,
  onClose,
  onReadNotice,
  busy = false,
  error = null,
  offline = false,
}: {
  visible: boolean;
  role?: AiRole;
  /** "Mon 29 Sep 2026" when consent is held; review mode shows the on state only then. */
  givenOn?: string | null;
  review?: boolean;
  /** Days before unkept results go (`ai.retention`); the line is left out while unknown. */
  unkeptDays?: number | null;
  onAgree: () => void;
  onNotNow: () => void;
  onWithdraw?: () => Promise<boolean> | boolean;
  /** Review mode closes without a decision; first use treats closing as "Not now". */
  onClose?: () => void;
  onReadNotice?: () => void;
  busy?: boolean;
  error?: string | null;
  offline?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const on = review && !!givenOn;
  const close = () => (review && onClose ? onClose() : onNotNow());

  async function withdraw() {
    if (!onWithdraw) return;
    setWithdrawing(true);
    try {
      const ok = await onWithdraw();
      if (ok) setConfirming(false);
    } finally {
      setWithdrawing(false);
    }
  }

  const footer = on ? (
    <Button
      label={CONSENT.turnOff}
      variant="destructive"
      size="md"
      disabled={offline}
      reason={offline ? CONSENT.offline : undefined}
      onPress={() => setConfirming(true)}
    />
  ) : (
    <>
      <Button
        label={CONSENT.agree}
        loading={busy}
        loadingLabel={CONSENT.agreeing}
        disabled={offline}
        onPress={onAgree}
      />
      <Button label={CONSENT.notNow} variant="secondary" disabled={busy} onPress={onNotNow} />
    </>
  );

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title={CONSENT.title}
      dismissible={!busy && !withdrawing}
      footer={footer}
      tabletPanel
    >
      {on && givenOn ? (
        <Text variant="label" testID="ai-consent-on">
          {CONSENT.onSince(givenOn)}
        </Text>
      ) : null}
      {error ? <Banner tone="danger" title={error} urgent /> : null}
      {offline ? <Banner tone="neutral" title={CONSENT.offline} /> : null}
      {consentBlocks(role, unkeptDays).map((b) => (
        <View key={b.id} style={styles.block} testID={`ai-consent-block-${b.id}`}>
          <View style={styles.icon}>
            <b.icon
              size={size.iconMd}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={color.textSecondary}
            />
          </View>
          <View style={styles.blockText}>
            <Text variant="label" accessibilityRole="header">
              {b.title}
            </Text>
            {b.lines.map((line) => (
              <Text key={line} variant="small" tone="secondary">
                {line}
              </Text>
            ))}
          </View>
        </View>
      ))}
      {onReadNotice ? <TextLink label={CONSENT.readNotice} onPress={onReadNotice} /> : null}
      <Dialog
        visible={confirming}
        title={CONSENT.withdrawTitle}
        body={CONSENT.withdrawBody}
        confirmLabel={CONSENT.withdrawConfirm}
        cancelLabel={CONSENT.withdrawCancel}
        submittingLabel={CONSENT.withdrawing}
        submitting={withdrawing}
        destructive
        error={error}
        onConfirm={() => void withdraw()}
        onCancel={() => setConfirming(false)}
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  block: { flexDirection: 'row', gap: space[12], alignItems: 'flex-start' },
  icon: { paddingTop: space[2] },
  blockText: { flex: 1, gap: space[4] },
});
