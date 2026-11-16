import type { PlanLinkForDesign } from '@tatva/contracts';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { designApi } from '@/lib/design';
import { space } from '@/theme';

export const PLAN_LINK = {
  from: (plan: string, room: string) => `From your home plan ${plan}, ${room}`,
  fromMessage: 'Changes here stay in this room design. The plan is not changed.',
  changed: (n: number) =>
    n === 1
      ? 'The plan or this room has changed since the room was copied: 1 difference'
      : `The plan or this room has changed since the room was copied: ${n} differences`,
  show: 'See the differences',
  hide: 'Hide the differences',
  reviewed: 'Mark as reviewed',
  reviewFailed: "Couldn't mark them as reviewed. Try again.",
} as const;

/**
 * EC-012 stage 1 = DS-037 (spec EC-D-03): on a room design opened from a home plan, says which plan
 * and room it came from and, when either side changed since the last review, lists the differences
 * with "Mark as reviewed". Nothing is ever copied across (D-EC-1202). A room with no plan, an older
 * server without the route, or a failed read shows nothing at all.
 */
export function PlanLinkBanner({ projectId, version }: { projectId: string; version: number }) {
  const [link, setLink] = useState<PlanLinkForDesign | null>(null);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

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
  }, [projectId, version]);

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
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: space[8] },
  list: { gap: space[8] },
});
