import type { EnquiryProjectShare, EnquiryProjectShareItem } from '@tatva/contracts';
import { Icon, type IconName } from '@tatva/icons/native';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { enquiryShareApi } from '@/lib/enquiry-share';
import { color, radius, size, space } from '@/theme';
import { EmptyState } from '../EmptyState';
import { briefSummary } from '../plans/HomeProjectScreen';
import { PushedScreen } from '../PushedScreen';
import { ErrorState, Skeleton } from '../States';
import { Text } from '../Text';
import { PROJECT_SHARE } from './copy';

type Load =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'gone' }
  | { status: 'ready'; share: EnquiryProjectShare };

/**
 * P2.5 (087) Shared project: what a homeowner shared from one of their projects with this
 * enquiry, read from `GET /conversations/{id}/project-shares/{shareId}`. The brief shows read-only
 * in the project page's own words; a board opens B-06 through its conversation share; a plan is
 * listed (the phone has no read of a received plan yet; it opens on the web). Something revoked or
 * deleted since says so and does not open. "Join the project" from the reference is not built: no
 * route turns an enquiry into project membership (reported with P2.5), so no button pretends to.
 */
export function SharedProjectScreen({
  shareId,
  conversationId,
}: {
  shareId: string;
  conversationId: string;
}) {
  const { state } = useAuth();
  const mine = state.kind === 'signed_in' && state.me.active_role === 'homeowner';
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [briefOpen, setBriefOpen] = useState(false);

  useEffect(() => {
    let live = true;
    enquiryShareApi.read(conversationId, shareId).then(
      (share) => live && setLoad({ status: 'ready', share }),
      (e: unknown) =>
        live && setLoad({ status: e instanceof ApiError && e.status === 404 ? 'gone' : 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [conversationId, shareId, attempt]);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/messages'));

  if (load.status === 'gone') {
    return (
      <PushedScreen title={PROJECT_SHARE.sharedTitle} onBack={back}>
        <EmptyState icon="status-unavailable" title={PROJECT_SHARE.notFound} body="" />
      </PushedScreen>
    );
  }
  if (load.status === 'failed') {
    return (
      <PushedScreen title={PROJECT_SHARE.sharedTitle} onBack={back}>
        <ErrorState
          title={PROJECT_SHARE.readFailed}
          message={PROJECT_SHARE.loadFailedBody}
          onRetry={() => {
            setLoad({ status: 'loading' });
            setAttempt((a) => a + 1);
          }}
        />
      </PushedScreen>
    );
  }
  if (load.status === 'loading') {
    return (
      <PushedScreen title={PROJECT_SHARE.sharedTitle} onBack={back}>
        <View testID="shared-project-loading">
          <Skeleton preset="row" />
          <Skeleton preset="row" />
          <Skeleton preset="row" />
        </View>
      </PushedScreen>
    );
  }

  const s = load.share;
  const first = s.homeowner_first_name ?? 'A homeowner';
  return (
    <PushedScreen title={PROJECT_SHARE.sharedTitle} onBack={back}>
      <View style={styles.head}>
        <Text variant="title2" accessibilityRole="header">
          {mine ? PROJECT_SHARE.sharedHeadingMine : PROJECT_SHARE.sharedHeading(first)}
        </Text>
        <View style={styles.row}>
          <Icon name="location" size={size.iconSm} color={color.textSecondary} />
          <Text variant="body" tone="secondary">
            {s.project_name}
          </Text>
        </View>
      </View>
      <Text variant="label">
        {`${mine ? PROJECT_SHARE.sharedByYou : PROJECT_SHARE.sharedWithYou} ${s.items.length}`}
      </Text>
      <View style={styles.list}>
        {s.items.map((item, i) => (
          <ItemRow
            key={`${item.kind}-${i}`}
            item={item}
            projectName={s.project_name}
            briefOpen={briefOpen}
            onToggleBrief={() => setBriefOpen((o) => !o)}
            onOpenBoard={(boardId) =>
              mine
                ? router.push(`/boards/${boardId}`)
                : router.push({
                    pathname: '/boards/shared/[id]',
                    params: { id: boardId, conversationId },
                  })
            }
            onOpenPlan={mine ? (planId) => router.push(`/plans/${planId}`) : undefined}
          />
        ))}
      </View>
    </PushedScreen>
  );
}

function ItemRow({
  item,
  projectName,
  briefOpen,
  onToggleBrief,
  onOpenBoard,
  onOpenPlan,
}: {
  item: EnquiryProjectShareItem;
  projectName: string;
  briefOpen: boolean;
  onToggleBrief: () => void;
  onOpenBoard: (boardId: string) => void;
  onOpenPlan?: (planId: string) => void;
}) {
  let icon: IconName;
  let label: string;
  let caption: string | null = null;
  let onPress: (() => void) | undefined;
  if (item.kind === 'brief') {
    icon = 'document';
    label = PROJECT_SHARE.briefRow(projectName);
    caption = briefOpen ? briefSummary(item.brief) : null;
    onPress = onToggleBrief;
  } else if (item.kind === 'board') {
    icon = 'dashboard';
    label = PROJECT_SHARE.boardRow(item.title);
    if (!item.available) caption = PROJECT_SHARE.noLongerShared;
    else onPress = () => onOpenBoard(item.board_id);
  } else {
    icon = 'plan-view';
    label = PROJECT_SHARE.planRow(item.version, item.title);
    if (!item.available) caption = PROJECT_SHARE.noLongerShared;
    else if (onOpenPlan) onPress = () => onOpenPlan(item.plan_id);
    else caption = PROJECT_SHARE.planOnWeb;
  }
  const content = (
    <>
      <View style={styles.thumb}>
        <Icon name={icon} size={size.iconMd} color={color.textSecondary} />
      </View>
      <View style={styles.text}>
        <Text variant="label" numberOfLines={2}>
          {label}
        </Text>
        {caption ? (
          <Text variant="small" tone="secondary">
            {caption}
          </Text>
        ) : null}
      </View>
      {onPress && item.kind !== 'brief' ? (
        <Icon name="chevron-right" size={size.iconSm} color={color.textTertiary} />
      ) : null}
      {item.kind === 'brief' ? (
        <Icon
          name={briefOpen ? 'chevron-up' : 'chevron-down'}
          size={size.iconSm}
          color={color.textTertiary}
        />
      ) : null}
    </>
  );
  if (!onPress) {
    return (
      <View style={styles.item} accessibilityLabel={[label, caption].filter(Boolean).join('. ')}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={item.kind === 'brief' ? { expanded: briefOpen } : undefined}
      onPress={onPress}
      style={({ pressed }) => [styles.item, pressed && styles.pressed]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: { gap: space[8], paddingVertical: space[8] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  list: { gap: space[8] },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    minHeight: size.row,
    padding: space[8],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    backgroundColor: color.surfaceRaised,
  },
  pressed: { backgroundColor: color.bgSubtle },
  thumb: {
    width: space[56],
    height: space[56],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.tile,
    backgroundColor: color.bgSunken,
  },
  text: { flex: 1, gap: space[2] },
});
