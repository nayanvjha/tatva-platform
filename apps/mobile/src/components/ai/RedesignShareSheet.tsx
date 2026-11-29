import type {
  ConversationSummary,
  RedesignShareExpiry,
  RedesignSharing,
  RedesignVersion,
} from '@tatva/contracts';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ApiError } from '@/lib/api';
import { inboxApi } from '@/lib/inbox';
import { redesignShareApi } from '@/lib/redesign';
import { publicUrl, shareLink } from '@/lib/share';
import { space } from '@/theme';
import { ApprovalFacts } from '../ApprovalFacts';
import { Button } from '../Button';
import { Radio } from '../Choice';
import { BottomSheet, Dialog } from '../Overlays';
import { Banner, Skeleton } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { SHARE, underReviewLine } from './redesign-copy';

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** The professional's name in a conversation row, or a plain word when it is gone. */
function proName(c: ConversationSummary): string {
  if (c.counterpart.kind !== 'professional' || c.counterpart.is_former_member)
    return 'Professional';
  return c.counterpart.display_name || 'Professional';
}

/** A conversation the homeowner can send into now (as the board share sheet's rule). */
export function canSendTo(c: ConversationSummary): boolean {
  return (
    c.counterpart.kind === 'professional' &&
    c.status !== 'declined' &&
    c.status !== 'closed' &&
    c.can_send
  );
}

/**
 * EC-018 (spec EC-J-04, EC-J-07, EC-M-03; D-EC-1802 to D-EC-1806): share one redesign version.
 * A view-only link that always ends (30 or 7 days), handed to the system share sheet and stoppable
 * at once; "Send to a professional" into an open conversation (they see this version only, on the
 * web); and the owner's approval of this version by name, confirmed first and recorded with the
 * date. Nothing here shows or sends the person's phone number or note.
 */
export function RedesignShareSheet({
  projectId,
  projectTitle,
  version,
  onClose,
}: {
  projectId: string;
  projectTitle: string;
  /** The version to share; null keeps the sheet closed. */
  version: RedesignVersion | null;
  onClose: () => void;
}) {
  const [sharing, setSharing] = useState<RedesignSharing | null>(null);
  const [convs, setConvs] = useState<ConversationSummary[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [expiry, setExpiry] = useState<RedesignShareExpiry>('30_days');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'neutral' | 'danger'; text: string } | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const versionId = version?.id ?? null;

  const read = useCallback(
    () =>
      Promise.all([redesignShareApi.sharing(projectId), inboxApi.list('all', null, 50)]).then(
        ([s, list]) => ({ s, convs: list.data.filter(canSendTo) }),
      ),
    [projectId],
  );

  useEffect(() => {
    if (!versionId) return;
    let live = true;
    read().then(
      (r) => {
        if (!live) return;
        setSharing(r.s);
        setConvs(r.convs);
        setLoadFailed(false);
      },
      () => {
        if (live) setLoadFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [versionId, read]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : null;
      const text =
        code === 'AI_OUTPUT_UNDER_REVIEW' && err instanceof ApiError
          ? underReviewLine(err.details)
          : code === 'REDESIGN_SHARE_LIMIT_REACHED'
            ? SHARE.limit
            : code === 'BLOCKED_TEXT'
              ? SHARE.sendBlocked
              : code === 'REDESIGN_SEND_TARGET_INVALID'
                ? SHARE.sendClosed
                : SHARE.failed;
      setNotice({ tone: 'danger', text });
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => setSharing(await redesignShareApi.sharing(projectId));

  const makeLink = () =>
    run(async () => {
      if (!version) return;
      const link = await redesignShareApi.createLink(version.id, expiry);
      await refresh();
      const url = publicUrl(link.path);
      if (!url) {
        setNotice({ tone: 'neutral', text: SHARE.noOrigin });
        return;
      }
      await shareLink(SHARE.linkTitle(projectTitle), url).catch(() => false);
    });

  const stop = (shareId: string) =>
    run(async () => {
      if (!version) return;
      await redesignShareApi.revoke(version.id, shareId);
      await refresh();
      setNotice({ tone: 'neutral', text: SHARE.stopped });
    });

  const send = () =>
    run(async () => {
      if (!version || !target) return;
      const c = convs?.find((x) => x.id === target);
      await redesignShareApi.send(version.id, target, note.trim() || undefined);
      setNote('');
      setTarget(null);
      await refresh();
      setNotice({ tone: 'neutral', text: SHARE.sent(c ? proName(c) : 'them') });
    });

  const approve = () =>
    run(async () => {
      if (!version) return;
      setSharing(await redesignShareApi.approve(version.id));
      setConfirming(false);
    });

  const withdraw = () =>
    run(async () => {
      setSharing(await redesignShareApi.withdraw(projectId));
      setNotice({ tone: 'neutral', text: SHARE.withdrawn });
    });

  const links = sharing?.links.filter((l) => l.version_id === versionId) ?? [];
  const sent = sharing?.conversations.filter((c) => c.version_id === versionId) ?? [];
  const approval = sharing?.approval ?? null;

  return (
    <BottomSheet
      visible={versionId !== null}
      onClose={onClose}
      title={SHARE.title}
      footer={<Button label={SHARE.done} variant="secondary" onPress={onClose} />}
    >
      <View style={s.body}>
        <Text variant="body" tone="secondary">
          {SHARE.lede}
        </Text>
        {notice ? <Banner tone={notice.tone} title={notice.text} /> : null}
        {loadFailed ? (
          <Banner tone="danger" title={SHARE.loadFailed} />
        ) : !sharing || !convs ? (
          <Skeleton lines={3} />
        ) : (
          <>
            <View style={s.section}>
              <Text variant="label">{SHARE.approveHeading}</Text>
              {approval ? (
                <Text variant="body">
                  {approval.version_id === versionId
                    ? SHARE.approved(approval.version_number, day(approval.approved_at))
                    : SHARE.approvedOther(approval.version_number)}
                </Text>
              ) : null}
              {approval?.version_id === versionId ? (
                <Button
                  label={SHARE.withdraw}
                  variant="tertiary"
                  disabled={busy}
                  onPress={() => void withdraw()}
                />
              ) : (
                <Button
                  label={SHARE.approve}
                  variant="secondary"
                  disabled={busy}
                  onPress={() => setConfirming(true)}
                />
              )}
            </View>

            <View style={s.section}>
              <Text variant="label">{SHARE.linkHeading}</Text>
              <Text variant="caption" tone="secondary">
                {SHARE.linkHelp}
              </Text>
              {links.map((l) => (
                <View key={l.id} style={s.row}>
                  <Text variant="caption">{SHARE.until(day(l.expires_at))}</Text>
                  <Button
                    label={SHARE.stop}
                    variant="tertiary"
                    size="sm"
                    fullWidth={false}
                    disabled={busy}
                    onPress={() => void stop(l.id)}
                  />
                </View>
              ))}
              <Text variant="caption" tone="secondary">
                {SHARE.life}
              </Text>
              <Radio
                label={SHARE.days30}
                selected={expiry === '30_days'}
                onSelect={() => setExpiry('30_days')}
              />
              <Radio
                label={SHARE.days7}
                selected={expiry === '7_days'}
                onSelect={() => setExpiry('7_days')}
              />
              <Button
                label={busy ? SHARE.making : SHARE.makeLink}
                disabled={busy}
                onPress={() => void makeLink()}
              />
            </View>

            <View style={s.section}>
              <Text variant="label">{SHARE.sendHeading}</Text>
              <Text variant="caption" tone="secondary">
                {SHARE.sendHelp}
              </Text>
              {sent.map((c) => (
                <View key={c.id} style={s.row}>
                  <Text variant="caption">
                    {SHARE.sentTo(c.professional_name ?? 'a professional')}
                  </Text>
                  <Button
                    label={SHARE.stop}
                    variant="tertiary"
                    size="sm"
                    fullWidth={false}
                    disabled={busy}
                    onPress={() => void stop(c.id)}
                  />
                </View>
              ))}
              {convs.length === 0 ? (
                <Text variant="body" tone="secondary">
                  {SHARE.sendNone}
                </Text>
              ) : (
                convs.map((c) => (
                  <Radio
                    key={c.id}
                    label={proName(c)}
                    selected={target === c.id}
                    onSelect={() => setTarget(c.id)}
                  />
                ))
              )}
              {target ? (
                <>
                  <TextField
                    label={SHARE.note}
                    value={note}
                    onChangeText={setNote}
                    maxLength={1000}
                    multiline
                  />
                  <Button
                    label={busy ? SHARE.sending : SHARE.send}
                    disabled={busy}
                    onPress={() => void send()}
                  />
                </>
              ) : null}
            </View>
          </>
        )}
        {loadFailed ? (
          <Button
            label={SHARE.retry}
            variant="secondary"
            onPress={() => {
              setLoadFailed(false);
              void read().then(
                (r) => {
                  setSharing(r.s);
                  setConvs(r.convs);
                },
                () => setLoadFailed(true),
              );
            }}
          />
        ) : null}
      </View>
      <Dialog
        visible={confirming}
        title={SHARE.approveTitle}
        body={SHARE.approveBody}
        confirmLabel={SHARE.approveConfirm}
        submitting={busy}
        onConfirm={() => void approve()}
        onCancel={() => setConfirming(false)}
      >
        {/* W0.04: the shared approval facts, as on every approval sheet. */}
        {version ? (
          <ApprovalFacts
            subject={SHARE.approvalSubject(projectTitle)}
            version={version.number}
            scope="design"
          />
        ) : null}
      </Dialog>
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  body: { gap: space[16] },
  section: { gap: space[8] },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[8],
  },
});
