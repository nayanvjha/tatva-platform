import type { PlanLinkForDesign, RoomChangesApplied } from '@tatva/contracts';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { designApi } from '@/lib/design';
import { space } from '@/theme';

export const PLAN_LINK = {
  from: (plan: string, room: string) => `From your home plan ${plan}, ${room}`,
  fromMessage:
    'Changes here stay in this room design. The plan changes only if you send them to it.',
  changed: (n: number) =>
    n === 1
      ? 'The plan or this room has changed since the room was copied: 1 difference'
      : `The plan or this room has changed since the room was copied: ${n} differences`,
  show: 'See the differences',
  hide: 'Hide the differences',
  reviewed: 'Mark as reviewed',
  reviewFailed: "Couldn't mark them as reviewed. Try again.",
  send: 'Send my changes to the plan',
  previewTitle: 'These will change in the plan',
  stays: 'These stay as they are',
  neighbours: (names: string[]) => `Rooms next to this one change size too: ${names.join(', ')}.`,
  confirm: 'Send to the plan',
  cancel: 'Cancel',
  nothing: 'Nothing here can be sent to the plan. The list says why.',
  sent: 'Sent to your plan. The plan saved a new version you can undo from its history.',
  sendFailed: "Couldn't send your changes. Your room and the plan are unchanged. Try again.",
} as const;

/**
 * EC-012 stage 1 = DS-037 (spec EC-D-03): on a room design opened from a home plan, says which plan
 * and room it came from and, when either side changed since the last review, lists the differences
 * with "Mark as reviewed". EC-012 stage 2 (D-EC-1206): changes made in this room can be sent to the
 * plan, only after the person sees the list and confirms; nothing is copied otherwise. A room with
 * no plan, an older server without the route, or a failed read shows nothing at all.
 */
export function PlanLinkBanner({ projectId, version }: { projectId: string; version: number }) {
  const [link, setLink] = useState<PlanLinkForDesign | null>(null);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<RoomChangesApplied | null>(null);
  const [sending, setSending] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  const [sent, setSent] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    designApi.planLink(projectId).then(
      (l) => {
        if (active) setLink(l);
      },
      () => {
        if (active) setLink(null);
      },
    );
    return () => {
      active = false;
    };
  }, [projectId, version, reload]);

  if (!link) return null;

  async function review() {
    if (!link) return;
    setBusy(true);
    setFailed(false);
    try {
      await designApi.reviewPlanLink(
        link.plan_id,
        link.link_id,
        link.plan_version,
        link.design_version,
      );
      setLink({ ...link, needs_review: false, differences: [], differences_count: 0 });
      setOpen(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const roomChanged = link.needs_review && link.differences.some((d) => d.changed_in === 'room');

  async function send(asPreview: boolean) {
    if (!link) return;
    setSending(true);
    setSendFailed(false);
    try {
      const r = await designApi.applyRoomChanges(
        link.plan_id,
        link.link_id,
        link.plan_version,
        link.design_version,
        asPreview,
      );
      if (asPreview) {
        setPreview(r);
      } else {
        setPreview(null);
        setSent(true);
        setReload((n) => n + 1);
      }
    } catch {
      setSendFailed(true);
    } finally {
      setSending(false);
    }
  }

  return (
    <View style={s.wrap}>
      <Banner
        tone="info"
        title={PLAN_LINK.from(link.plan_title, link.room_name)}
        message={PLAN_LINK.fromMessage}
      />
      {link.needs_review ? (
        <Banner
          tone="warning"
          title={PLAN_LINK.changed(link.differences_count)}
          action={
            <Button
              label={open ? PLAN_LINK.hide : PLAN_LINK.show}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={() => setOpen(!open)}
            />
          }
        />
      ) : null}
      {link.needs_review && open ? (
        <View style={s.list} accessibilityRole="list">
          {link.differences.map((d) => (
            <Text key={d.key} variant="body">
              {d.message}
            </Text>
          ))}
          {failed ? <Banner tone="danger" title={PLAN_LINK.reviewFailed} /> : null}
          <Button
            label={PLAN_LINK.reviewed}
            variant="secondary"
            loading={busy}
            onPress={() => void review()}
          />
          {roomChanged && !preview ? (
            <Button
              label={PLAN_LINK.send}
              variant="secondary"
              loading={sending}
              onPress={() => void send(true)}
            />
          ) : null}
        </View>
      ) : null}
      {preview ? (
        <View style={s.list} accessibilityRole="list">
          {preview.applied.length > 0 ? (
            <>
              <Text variant="label">{PLAN_LINK.previewTitle}</Text>
              {preview.applied.map((d) => (
                <Text key={`a-${d.key}`} variant="body">
                  {d.message}
                </Text>
              ))}
            </>
          ) : (
            <Banner tone="info" title={PLAN_LINK.nothing} />
          )}
          {preview.neighbours_changed.length > 0 ? (
            <Banner tone="warning" title={PLAN_LINK.neighbours(preview.neighbours_changed)} />
          ) : null}
          {preview.skipped.length > 0 ? (
            <>
              <Text variant="label">{PLAN_LINK.stays}</Text>
              {preview.skipped.map((x) => (
                <Text key={`s-${x.difference.key}`} variant="body">
                  {`${x.difference.message}. ${x.message}`}
                </Text>
              ))}
            </>
          ) : null}
          {preview.applied.length > 0 ? (
            <Button label={PLAN_LINK.confirm} loading={sending} onPress={() => void send(false)} />
          ) : null}
          <Button label={PLAN_LINK.cancel} variant="tertiary" onPress={() => setPreview(null)} />
        </View>
      ) : null}
      {sendFailed ? <Banner tone="danger" title={PLAN_LINK.sendFailed} /> : null}
      {sent ? <Banner tone="success" title={PLAN_LINK.sent} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: space[8] },
  list: { gap: space[8] },
});
