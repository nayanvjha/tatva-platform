import { DEFAULT_CALL_LINK_HOSTS, callLinkHostLabel, validateCallLink } from '@tatva/core';
import * as Clipboard from 'expo-clipboard';
import { ExternalLink, Phone } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { Dialog, BottomSheet } from '../Overlays';
import { Banner } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { CALL_LINK, CARD, DELIVERY, JOIN } from './copy';
import { DeliveryLine, type Delivery } from './ThreadParts';

/** The host as text, never the full URL (CallLinkCard "Sent" note). */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/**
 * CallLinkCard (kit `calllink`, P12, prompts 28.1 and 28.2): phone icon and "Call link", the host
 * as text, "Join call" with the external-link cue, "Copy link", "Edit link" for the sender on
 * their latest card, and the standing caption. Sending keeps Join disabled until the server
 * confirms. A replaced card collapses to one tertiary line with no buttons, so nobody joins the
 * old link. In a closed thread the card stays readable without its buttons (QA-25).
 */
export function CallLinkCard({
  url,
  mine,
  time,
  delivery = 'sent',
  replaced = false,
  closed = false,
  offline = false,
  counterpartFirst,
  canEdit = false,
  onJoin,
  onCopy,
  onEdit,
  onRetry,
}: {
  url: string;
  mine: boolean;
  time: string;
  delivery?: Delivery;
  replaced?: boolean;
  closed?: boolean;
  offline?: boolean;
  counterpartFirst: string;
  canEdit?: boolean;
  onJoin: () => void;
  onCopy: () => void;
  onEdit?: () => void;
  onRetry?: () => void;
}) {
  if (replaced) {
    return (
      <View style={[styles.replaced, mine ? styles.end : styles.start]}>
        <Text variant="caption" tone="tertiary">
          {mine ? CARD.replaced(time) : CARD.newerBelow}
        </Text>
      </View>
    );
  }
  const host = hostOf(url);
  return (
    <View style={[styles.wrap, mine ? styles.end : styles.start]}>
      <View style={styles.card} accessibilityLabel={`${CARD.title}, ${host}`}>
        <View style={styles.titleRow}>
          <Phone size={size.iconSm} color={color.textSecondary} />
          <Text variant="label">{CARD.title}</Text>
        </View>
        <Text variant="body" tone="secondary">
          {host}
        </Text>
        {closed ? null : (
          <View style={styles.actions}>
            <Button
              label={CARD.join}
              trailingIcon={ExternalLink}
              size="md"
              onPress={onJoin}
              disabled={delivery !== 'sent' || offline}
              reason={offline ? CARD.offline : undefined}
            />
            <Button label={CARD.copy} variant="tertiary" size="sm" onPress={onCopy} />
            {mine && canEdit && delivery === 'sent' && onEdit ? (
              <Button label={CARD.edit} variant="tertiary" size="sm" onPress={onEdit} />
            ) : null}
          </View>
        )}
        <Text variant="caption" tone="secondary">
          {CARD.caption}
        </Text>
        {!mine && !closed ? (
          <Text variant="caption" tone="secondary">
            {CARD.askNew(counterpartFirst)}
          </Text>
        ) : null}
      </View>
      {mine ? (
        <DeliveryLine
          state={delivery}
          time={time}
          onRetry={onRetry}
          failedLabel={DELIVERY.failedCard}
        />
      ) : (
        <DeliveryLine state="theirs" time={time} />
      )}
    </View>
  );
}

/** The app named for a host, for the leaving dialog ("Google Meet", "Zoom"). */
export const appOf = (url: string) => callLinkHostLabel(hostOf(url));

/**
 * "You're leaving Tatva" (M-02 "Leaving Tatva", PROPOSED): names the app and shows the link
 * before it opens outside the app (10 §5.4). No in-app browser (D-P12-07).
 */
export function JoinCallDialog({
  url,
  visible,
  onOpen,
  onCopy,
  onCancel,
}: {
  url: string;
  visible: boolean;
  onOpen: () => void;
  onCopy: () => void;
  onCancel: () => void;
}) {
  const app = appOf(url);
  let shown = url;
  try {
    const u = new URL(url);
    shown = `${u.hostname}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    // keep the raw text
  }
  return (
    <Dialog
      visible={visible}
      title={JOIN.title}
      body={JOIN.body(app)}
      confirmLabel={JOIN.open(app)}
      cancelLabel={JOIN.cancel}
      onConfirm={onOpen}
      onCancel={onCancel}
      secondary={{ label: JOIN.copy, onPress: onCopy }}
    >
      <Text variant="small" tone="secondary" selectable>
        {shown}
      </Text>
    </Dialog>
  );
}

export type CallLinkOutcome = 'ok' | 'network' | 'quickly' | 'closed' | 'blocked';

/**
 * Call link sheet (prompt 28.1, professional only): one field, "Paste" while empty, a clear
 * button once there is text, validation on leaving the field or on "Send link" (never on each
 * keystroke), one sentence for every allowlist failure, and the "outside Tatva" caption. The
 * server checks again and is the authority (D-P12-04).
 */
export function CallLinkSheet({
  visible,
  onClose,
  onSubmit,
  offline = false,
  initialUrl,
}: {
  visible: boolean;
  onClose: () => void;
  onSubmit: (url: string) => Promise<CallLinkOutcome>;
  offline?: boolean;
  /** "Edit link" prefills the field; the button reads "Send new link". */
  initialUrl?: string;
}) {
  const [url, setUrl] = useState(initialUrl ?? '');
  const [checked, setChecked] = useState<null | { ok: boolean; label?: string }>(null);
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);

  // A fresh sheet each time it opens (React's "adjust state while rendering" pattern).
  const [openFor, setOpenFor] = useState<string | null>(null);
  const openKey = visible ? (initialUrl ?? '') : null;
  if (openKey !== openFor) {
    setOpenFor(openKey);
    if (openKey !== null) {
      setUrl(initialUrl ?? '');
      setChecked(null);
      setBanner(null);
      setEnded(false);
    }
  }

  const check = (value = url) => {
    if (!value.trim()) {
      setChecked(null);
      return null;
    }
    const r = validateCallLink(value, DEFAULT_CALL_LINK_HOSTS);
    setChecked(r.ok ? { ok: true, label: r.hostLabel } : { ok: false });
    return r;
  };

  const submit = async () => {
    const r = check();
    if (!r || !r.ok) return;
    setSubmitting(true);
    setBanner(null);
    const outcome = await onSubmit(r.url);
    setSubmitting(false);
    if (outcome === 'ok') return onClose();
    if (outcome === 'closed' || outcome === 'blocked') setEnded(true);
    setBanner(
      outcome === 'network'
        ? CALL_LINK.network
        : outcome === 'quickly'
          ? CALL_LINK.quickly
          : outcome === 'closed'
            ? CALL_LINK.closed
            : CALL_LINK.blocked,
    );
  };

  const paste = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      if (text) {
        setUrl(text.trim());
        check(text.trim());
      }
    } catch {
      // A refused paste prompt leaves the field empty with no error (28.1).
    }
  };

  const helper = checked?.ok
    ? CALL_LINK.valid(checked.label!)
    : checked && !checked.ok
      ? CALL_LINK.invalid
      : CALL_LINK.helper;

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={CALL_LINK.title}
      dismissible={!submitting}
      notice={banner ? <Banner tone={ended ? 'neutral' : 'danger'} title={banner} /> : undefined}
      footer={
        <>
          <Button
            label={initialUrl ? CALL_LINK.sendNew : CALL_LINK.send}
            loading={submitting}
            loadingLabel={CALL_LINK.sending}
            onPress={() => void submit()}
            disabled={offline || ended || !url.trim()}
            reason={offline ? CALL_LINK.offline : undefined}
          />
          <Button
            label={ended ? CALL_LINK.close : CALL_LINK.cancel}
            variant="tertiary"
            onPress={onClose}
            disabled={submitting}
          />
        </>
      }
    >
      <TextField
        label={CALL_LINK.field}
        value={url}
        onChangeText={(v) => {
          setUrl(v);
          setChecked(null);
        }}
        onBlur={() => check()}
        placeholder={CALL_LINK.placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        readOnly={submitting}
        helper={checked && !checked.ok ? undefined : helper}
        error={checked && !checked.ok ? CALL_LINK.invalid : undefined}
        action={
          url
            ? {
                label: CALL_LINK.clear,
                onPress: () => {
                  setUrl('');
                  setChecked(null);
                },
              }
            : { label: CALL_LINK.paste, onPress: () => void paste() }
        }
      />
      <Text variant="small" tone="secondary">
        {CALL_LINK.caption}
      </Text>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  wrap: { maxWidth: '85%', gap: space[4], marginVertical: space[4] },
  start: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  end: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  card: {
    gap: space[8],
    padding: space[16],
    borderRadius: radius.card,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    backgroundColor: color.surfaceRaised,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  actions: { gap: space[8] },
  replaced: { paddingVertical: space[4], maxWidth: '85%' },
});
