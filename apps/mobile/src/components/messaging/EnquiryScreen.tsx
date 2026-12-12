import { ProfessionalProfile } from '@tatva/contracts';
import { containsPhoneNumber } from '@tatva/core';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@tatva/icons/native';
import { Pressable, StyleSheet, View } from 'react-native';
import { useAuth } from '@/lib/auth';
import { formatDay, formatTime } from '@/lib/dates';
import { discoveryApi, peekOf, useLocalities, usePublicRead } from '@/lib/discovery';
import {
  choiceSummary,
  enquiryShareOn,
  shareBody,
  willSeeLines,
  type ShareChoice,
  type ShareOptions,
} from '@/lib/enquiry-share';
import { useFeatures } from '@/lib/features';
import { ideasApi } from '@/lib/ideas';
import { studioApi } from '@/lib/studio';
import {
  drafts,
  enquiryKeys,
  enquiryProblem,
  messagingApi,
  phoneNotice,
  type EnquiryProblem,
} from '@/lib/messaging';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { Avatar, VerifiedBadge } from '../Display';
import { EmptyState } from '../EmptyState';
import { Dialog } from '../Overlays';
import { PushedScreen } from '../PushedScreen';
import { RoleSwitchSheet } from '../RoleSwitchSheet';
import { Select } from '../Select';
import { Banner, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { firstName as firstOf } from '../discovery/copy';
import { COMPOSER, ENQUIRY, PROJECT_SHARE } from './copy';
import { ProjectShareSheet, WillSeeBox } from './ProjectShareSheet';
import { PhoneNumberNotice } from './PhoneNumberNotice';
import { MESSAGE_MAX, COUNTER_FROM } from './Composer';

/** The first-message minimum as seeded (`limits.messaging.min_first_message_chars`); the API checks the live value. */
export const FIRST_MESSAGE_MIN = 20;

/**
 * M-03 Start an enquiry (tatva-messaging-homeowner `m-03`, prompt 14.1; ENQUIRY-002). The message
 * field is the screen; the trade and the area are optional. One draft per professional stays on
 * the device until it is sent (D-P9-26). Sending reuses one idempotency key per draft, so a retry
 * never creates a second enquiry. Success opens the conversation (M-02): no celebration.
 */
export function EnquiryScreen({
  slug,
  fromIdea = null,
  fromDesign = null,
}: {
  slug: string;
  /** The C-02 idea this enquiry started from; sent as `origin: 'idea'` (D-A2-05). */
  fromIdea?: string | null;
  /** The ST-02 design it started from; sent as `origin: 'studio_design'` (TC-2, D-TC-16). */
  fromDesign?: string | null;
}) {
  const { state } = useAuth();
  const me = state.kind === 'signed_in' ? state.me : null;
  const offline = useOffline();
  const read = usePublicRead(
    `profile:${slug}`,
    () => discoveryApi.profile(slug, 'M-03'),
    ProfessionalProfile,
  );
  const p = read.data;
  const peek = peekOf(slug);
  const name = p?.display_name ?? peek?.display_name ?? '';
  const first = firstOf(name);
  const business = p?.business_name ?? peek?.business_name ?? null;
  const localities = useLocalities();

  const [text, setText] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [localityId, setLocalityId] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const [tapped, setTapped] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<EnquiryProblem | null>(null);
  const [dialog, setDialog] = useState<null | 'discard' | 'phone' | 'role' | 'roles'>(null);
  /** The first line offered for an enquiry from C-02, while it is still untouched. */
  const [ideaLine, setIdeaLine] = useState<string | null>(null);
  // P2.5 (083 to 086): a project shared with the enquiry, behind `enquiry_project_share`.
  const shareOn = enquiryShareOn(useFeatures());
  const [shared, setShared] = useState<{ options: ShareOptions; choice: ShareChoice } | null>(null);
  const [shareSheet, setShareSheet] = useState<null | 'project' | 'items'>(null);
  const projectShare = shareOn && shared ? shareBody(shared.options, shared.choice) : null;

  // The saved draft for this professional (M-03 "Draft restored"). With none, an enquiry from a
  // C-02 idea starts from an editable first line naming the project (D-A2-13): the title is read
  // from the idea by its id, so no text ever travels in the URL.
  useEffect(() => {
    let live = true;
    void drafts.read(`enquiry-${slug}`).then((d) => {
      if (!live) return;
      if (d) {
        setText((t) => t || d);
        setRestored(true);
        return;
      }
      // The design's photo is an idea; its project names the first line the same way.
      const source = fromDesign
        ? studioApi.detail(fromDesign).then((d) => d.idea)
        : fromIdea
          ? ideasApi.detail(fromIdea)
          : null;
      if (!source) return;
      source.then(
        (idea) => {
          if (!live) return;
          const line = ENQUIRY.ideaDraft(
            firstOf(idea.professional.display_name),
            idea.project_title,
          );
          setText((t) => t || line);
          setIdeaLine(line);
        },
        () => undefined,
      );
    });
    return () => {
      live = false;
    };
  }, [slug, fromIdea, fromDesign]);

  // Prefill the trade from the profile once it is known (the field stays optional).
  const primaryId = p?.primary_category.id ?? null;
  const [prefilled, setPrefilled] = useState(false);
  if (primaryId && !prefilled) {
    setPrefilled(true);
    setCategoryId(primaryId);
  }

  const categoryOptions = useMemo(
    () => (p?.categories ?? []).map((c) => ({ value: c.id, label: c.name })),
    [p],
  );
  const localityOptions = useMemo(
    () => (localities.value ?? []).map((l) => ({ value: l.id, label: l.name })),
    [localities.value],
  );

  const change = (value: string) => {
    const next = value.slice(0, MESSAGE_MAX);
    setText(next);
    setRestored(false);
    drafts.write(`enquiry-${slug}`, next);
  };

  const trimmed = text.trim();
  const short = trimmed.length < FIRST_MESSAGE_MIN;
  const needed = FIRST_MESSAGE_MIN - trimmed.length;

  const send = async (skipNotice = false) => {
    setTapped(true);
    if (!p || short || offline) return;
    if (!skipNotice && containsPhoneNumber(text) && !(await phoneNotice.seen(slug))) {
      setDialog('phone');
      return;
    }
    // What is shared is part of the action, so a changed choice is a new request, not a replay.
    const shareKey = projectShare
      ? `|${projectShare.project_id}:${projectShare.brief ? 'b' : ''}:${projectShare.board_ids.join(',')}:${projectShare.plan_ids.join(',')}`
      : '';
    const action = `${slug}|${trimmed}|${categoryId ?? ''}|${localityId ?? ''}${shareKey}`;
    setSending(true);
    setProblem(null);
    try {
      const created = await messagingApi.create(
        {
          professional_id: p.id,
          ...(categoryId ? { category_id: categoryId } : {}),
          ...(localityId ? { locality_id: localityId } : {}),
          first_message: { body: trimmed, client_msg_id: enquiryKeys.keyFor(`${action}#msg`) },
          ...(projectShare ? { project_share: projectShare } : {}),
          ...(fromDesign
            ? { origin: 'studio_design' as const }
            : fromIdea
              ? { origin: 'idea' as const }
              : {}),
        },
        enquiryKeys.keyFor(action),
      );
      enquiryKeys.release(action);
      enquiryKeys.release(`${action}#msg`);
      drafts.clear(`enquiry-${slug}`);
      router.replace({
        pathname: '/messages/[id]',
        params: { id: created.conversation.id, from: 'M-03' },
      });
    } catch (err) {
      const pr = enquiryProblem(err);
      setProblem(pr);
      if (pr.kind === 'role') setDialog('role');
    } finally {
      setSending(false);
    }
  };

  const back = () => {
    // The offered first line alone is not the person's writing, so leaving asks nothing.
    if (trimmed && trimmed !== ideaLine && !sending) setDialog('discard');
    else if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  // 404 and 422 replace the form (frames "Not found", "Not accepting").
  if (read.status === 'not_found' || problem?.kind === 'not_found') {
    return (
      <PushedScreen onBack={back}>
        <EmptyState
          icon="search-empty"
          title={ENQUIRY.notFoundTitle(business ?? (name || first))}
          body={ENQUIRY.notFoundBody}
          action={<Button label={ENQUIRY.backToDiscover} onPress={() => router.replace('/')} />}
        />
      </PushedScreen>
    );
  }
  if (problem?.kind === 'not_accepting') {
    return (
      <PushedScreen title={ENQUIRY.title(first)} onBack={() => router.back()}>
        <EmptyState
          icon="status-unavailable"
          title={ENQUIRY.notAcceptingTitle(business ?? name)}
          body={ENQUIRY.notAcceptingBody}
          action={
            <Button
              label={ENQUIRY.findSimilar}
              onPress={() => router.replace(primaryId ? `/?category=${primaryId}` : '/')}
            />
          }
        />
      </PushedScreen>
    );
  }

  // A block either way (SAFETY-003): known from the profile's viewer or from the send itself.
  const blocked = problem?.kind === 'blocked' || p?.viewer?.contact_disabled_reason === 'blocked';
  const banner = blocked ? (
    <Banner tone="neutral" icon="status-blocked" title={ENQUIRY.blocked} />
  ) : (
    bannerFor(problem, first, offline)
  );
  const min = problem?.kind === 'too_short' ? problem.min : FIRST_MESSAGE_MIN;
  const tooShortError =
    (tapped && short) || problem?.kind === 'too_short' ? ENQUIRY.tooShort(first, min) : null;
  const helper = restored
    ? ENQUIRY.draftRestored
    : trimmed.length > 0 && short
      ? ENQUIRY.moreNeeded(needed)
      : ENQUIRY.helper;

  return (
    <PushedScreen
      title={ENQUIRY.title(first)}
      onBack={back}
      footer={
        <View style={styles.footer}>
          <Text variant="small" tone="secondary">
            {localityId ? ENQUIRY.privacyArea(first) : ENQUIRY.privacy(first)}
          </Text>
          <Button
            label={ENQUIRY.send}
            loading={sending}
            loadingLabel={ENQUIRY.sending}
            onPress={() => void send()}
            disabled={offline || !p || blocked}
            reason={offline ? ENQUIRY.offlineReason : undefined}
          />
        </View>
      }
    >
      {banner}
      {p || peek ? (
        <View
          style={styles.strip}
          accessibilityLabel={[name, 'verified', business].filter(Boolean).join(', ')}
        >
          <Avatar name={name} uri={p?.cover?.url ?? peek?.cover?.url ?? null} />
          <View style={styles.stripText}>
            <View style={styles.row}>
              <Text variant="label" numberOfLines={1}>
                {name}
              </Text>
              <VerifiedBadge compact />
            </View>
            {business ? (
              <Text variant="small" tone="secondary" numberOfLines={1}>
                {business}
              </Text>
            ) : null}
          </View>
        </View>
      ) : (
        <Skeleton preset="row" />
      )}
      <Select
        label={ENQUIRY.category}
        optional
        value={categoryId}
        options={categoryOptions}
        onChange={setCategoryId}
        disabled={sending}
      />
      <Select
        label={ENQUIRY.locality}
        optional
        value={localityId}
        options={localityOptions}
        onChange={setLocalityId}
        loading={!localities.value && !localities.failed}
        disabled={sending}
      />
      {shareOn ? (
        <ProjectShareBlock
          shared={shared}
          disabled={sending}
          onChoose={() => setShareSheet('project')}
          onChangeItems={() => setShareSheet('items')}
          onRemove={() => setShared(null)}
        />
      ) : null}
      <TextField
        label={ENQUIRY.message}
        value={text}
        onChangeText={change}
        multiline
        maxLength={MESSAGE_MAX}
        showCounter={text.length >= COUNTER_FROM}
        helper={tooShortError ? undefined : helper}
        error={tooShortError}
        readOnly={sending}
        autoFocus
      />
      {shareOn && shared ? (
        <WillSeeBox first={first} lines={willSeeLines(shared.options, shared.choice)} />
      ) : null}
      {shareOn ? (
        <ProjectShareSheet
          visible={shareSheet !== null}
          counterpartFirst={first}
          current={shared}
          startAt={shareSheet ?? 'project'}
          onClose={() => setShareSheet(null)}
          onDone={(options, choice) => {
            setShared({ options, choice });
            setShareSheet(null);
          }}
        />
      ) : null}
      <PhoneNumberNotice
        visible={dialog === 'phone'}
        onEdit={() => setDialog(null)}
        onSendAnyway={() => {
          setDialog(null);
          void phoneNotice.markSeen(slug).then(() => send(true));
        }}
      />
      <Dialog
        visible={dialog === 'discard'}
        title={ENQUIRY.discardTitle}
        body={ENQUIRY.discardBody(first)}
        confirmLabel={ENQUIRY.discard}
        cancelLabel={ENQUIRY.keepWriting}
        destructive
        onConfirm={() => {
          drafts.clear(`enquiry-${slug}`);
          setDialog(null);
          if (router.canGoBack()) router.back();
          else router.replace('/');
        }}
        onCancel={() => setDialog(null)}
      />
      <Dialog
        visible={dialog === 'role'}
        title={ENQUIRY.roleTitle}
        body={ENQUIRY.roleBody}
        confirmLabel={ENQUIRY.roleSwitch}
        cancelLabel={ENQUIRY.notNow}
        onConfirm={() => setDialog('roles')}
        onCancel={() => setDialog(null)}
      />
      {me ? (
        <RoleSwitchSheet visible={dialog === 'roles'} onClose={() => setDialog(null)} me={me} />
      ) : null}
    </PushedScreen>
  );
}

/**
 * P2.5 (083, 085): the optional project block. Empty, a dashed row opens the picker; chosen, the
 * project's name and what is shared, with Change (another project), Remove, and the ticks below
 * with their own Change (084's sheet on the same project).
 */
function ProjectShareBlock({
  shared,
  disabled,
  onChoose,
  onChangeItems,
  onRemove,
}: {
  shared: { options: ShareOptions; choice: ShareChoice } | null;
  disabled: boolean;
  onChoose: () => void;
  onChangeItems: () => void;
  onRemove: () => void;
}) {
  if (!shared) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${PROJECT_SHARE.project}. ${PROJECT_SHARE.optional}`}
        disabled={disabled}
        onPress={onChoose}
        style={({ pressed }) => [styles.projectEmpty, pressed && styles.pressed]}
      >
        <View style={styles.projectIcon}>
          <Icon name="home" size={size.iconMd} color={color.textSecondary} />
        </View>
        <View style={styles.stripText}>
          <Text variant="label">{PROJECT_SHARE.project}</Text>
          <Text variant="small" tone="secondary">
            {PROJECT_SHARE.optional}
          </Text>
        </View>
        <Icon name="chevron-right" size={size.iconSm} color={color.textTertiary} />
      </Pressable>
    );
  }
  const { options, choice } = shared;
  return (
    <View style={styles.shareWrap}>
      <View style={styles.projectCard}>
        <View style={styles.row}>
          <View style={styles.projectIcon}>
            <Icon name="home" size={size.iconMd} color={color.textSecondary} />
          </View>
          <View style={styles.stripText}>
            <Text variant="caption" tone="secondary">
              {PROJECT_SHARE.projectLabel}
            </Text>
            <Text variant="label" numberOfLines={2}>
              {options.projectName}
            </Text>
            <Text variant="small" tone="secondary">
              {choiceSummary(options, choice)}
            </Text>
          </View>
        </View>
        <View style={styles.row}>
          <Button
            label={PROJECT_SHARE.change}
            variant="secondary"
            size="sm"
            fullWidth={false}
            disabled={disabled}
            onPress={onChoose}
          />
          <Button
            label={PROJECT_SHARE.remove}
            variant="secondary"
            size="sm"
            fullWidth={false}
            disabled={disabled}
            onPress={onRemove}
          />
        </View>
      </View>
      <View style={styles.rowBetween}>
        <Text variant="label">{PROJECT_SHARE.whatToShare}</Text>
        <Button
          label={PROJECT_SHARE.change}
          variant="secondary"
          size="sm"
          fullWidth={false}
          disabled={disabled}
          onPress={onChangeItems}
        />
      </View>
    </View>
  );
}

function bannerFor(problem: EnquiryProblem | null, first: string, offline: boolean) {
  if (offline) return null; // the global offline banner says it (A-15)
  if (!problem) return null;
  switch (problem.kind) {
    case 'limit':
      return (
        <Banner
          tone="warning"
          title={ENQUIRY.limitTitle(problem.limit)}
          message={ENQUIRY.limitBody(problem.resetsAt ? formatTime(problem.resetsAt) : '')}
          action={
            <Button
              label={ENQUIRY.goToMessages}
              variant="secondary"
              size="sm"
              fullWidth={false}
              onPress={() => router.replace('/messages')}
            />
          }
        />
      );
    case 'declined':
      return (
        <Banner
          tone="neutral"
          title={
            problem.reenquiryAfter
              ? ENQUIRY.waitTitle(first, formatDay(problem.reenquiryAfter))
              : ENQUIRY.closedTitle
          }
        />
      );
    case 'closed':
      return <Banner tone="neutral" title={ENQUIRY.closedTitle} />;
    case 'rate_limited':
      return <Banner tone="warning" title={COMPOSER.sendingQuickly} />;
    case 'offline':
    case 'failed':
      return <Banner tone="danger" title={ENQUIRY.failedTitle} message={ENQUIRY.failedBody} />;
    default:
      return null;
  }
}

const styles = StyleSheet.create({
  footer: { gap: space[8] },
  strip: { flexDirection: 'row', alignItems: 'center', gap: space[12], paddingVertical: space[8] },
  stripText: { flex: 1, gap: space[4] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pressed: { backgroundColor: color.bgSubtle },
  shareWrap: { gap: space[12] },
  projectEmpty: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    padding: space[12],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderStyle: 'dashed',
    borderColor: color.borderControl,
  },
  projectCard: {
    gap: space[12],
    padding: space[12],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.surfaceRaised,
  },
  projectIcon: {
    width: space[40],
    height: space[40],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.tile,
    backgroundColor: color.bgSunken,
  },
});
