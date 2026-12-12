import type { SpineProject } from '@tatva/contracts';
import { Icon } from '@tatva/icons/native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import {
  choiceCount,
  defaultChoice,
  enquiryShareApi,
  loadShareOptions,
  ownedProjects,
  willSeeLines,
  type ShareChoice,
  type ShareOptions,
} from '@/lib/enquiry-share';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { Checkbox } from '../Choice';
import { BottomSheet } from '../Overlays';
import { ErrorState, Skeleton } from '../States';
import { Text } from '../Text';
import { PROJECT_SHARE } from './copy';

type Load<T> = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; value: T };

/**
 * P2.5 (084): "What to share". First a project of the person's own (skipped when one is already
 * chosen), then a checklist of what that project actually has: a brief, its boards, its saved
 * plans. Something the project lacks is shown disabled with the reason, never offered. The
 * "{name} will see" box lists exactly what sending will share; Done needs at least one tick.
 * Nothing is sent from here: the enquiry's own Send does it, in one request.
 */
export function ProjectShareSheet({
  visible,
  counterpartFirst,
  current,
  startAt,
  onClose,
  onDone,
}: {
  visible: boolean;
  counterpartFirst: string;
  current: { options: ShareOptions; choice: ShareChoice } | null;
  /** `project` re-chooses the project (085 "Change" on the project card). */
  startAt: 'project' | 'items';
  onClose: () => void;
  onDone: (options: ShareOptions, choice: ShareChoice) => void;
}) {
  const [step, setStep] = useState<'project' | 'items'>('project');
  const [projects, setProjects] = useState<Load<SpineProject[]>>({ status: 'loading' });
  const [options, setOptions] = useState<Load<ShareOptions>>({ status: 'loading' });
  const [choice, setChoice] = useState<ShareChoice | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Each opening starts from the chosen project's ticks, or from the project list.
  const [openedFor, setOpenedFor] = useState<boolean>(false);
  if (visible !== openedFor) {
    setOpenedFor(visible);
    if (visible) {
      if (current && startAt === 'items') {
        setStep('items');
        setOptions({ status: 'ready', value: current.options });
        setChoice(current.choice);
      } else {
        setStep('project');
        setProjects({ status: 'loading' });
        setChoice(null);
      }
    }
  }

  useEffect(() => {
    if (!visible || step !== 'project') return undefined;
    let live = true;
    enquiryShareApi.projects().then(
      (r) => live && setProjects({ status: 'ready', value: ownedProjects(r.data) }),
      () => live && setProjects({ status: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [visible, step, attempt]);

  const pick = (p: SpineProject) => {
    setStep('items');
    setOptions({ status: 'loading' });
    setChoice(null);
    loadShareOptions(p.id, p.name).then(
      (o) => {
        setOptions({ status: 'ready', value: o });
        setChoice(defaultChoice(o));
      },
      () => setOptions({ status: 'failed' }),
    );
  };

  const ready = options.status === 'ready' && choice ? options.value : null;
  const count = ready && choice ? choiceCount(choice) : 0;

  let body;
  if (step === 'project') {
    if (projects.status === 'loading') {
      body = (
        <View testID="share-projects-loading">
          <Skeleton preset="row" />
          <Skeleton preset="row" />
        </View>
      );
    } else if (projects.status === 'failed') {
      body = (
        <ErrorState
          title={PROJECT_SHARE.loadFailed}
          message={PROJECT_SHARE.loadFailedBody}
          onRetry={() => {
            setProjects({ status: 'loading' });
            setAttempt((a) => a + 1);
          }}
        />
      );
    } else if (projects.value.length === 0) {
      body = (
        <Text variant="small" tone="secondary">
          {PROJECT_SHARE.pickEmpty}
        </Text>
      );
    } else {
      body = (
        <View style={styles.list}>
          {projects.value.map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              accessibilityLabel={p.name}
              onPress={() => pick(p)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <View style={styles.thumb}>
                <Icon name="home" size={size.iconMd} color={color.textSecondary} />
              </View>
              <Text variant="label" numberOfLines={2} style={styles.flex}>
                {p.name}
              </Text>
              <Icon name="chevron-right" size={size.iconSm} color={color.textTertiary} />
            </Pressable>
          ))}
        </View>
      );
    }
  } else if (options.status === 'loading' || (options.status === 'ready' && !choice)) {
    body = (
      <View testID="share-options-loading">
        <Skeleton preset="row" />
        <Skeleton preset="row" />
      </View>
    );
  } else if (options.status === 'failed') {
    body = (
      <ErrorState
        title={PROJECT_SHARE.loadFailed}
        message={PROJECT_SHARE.loadFailedBody}
        onRetry={() => {
          setProjects({ status: 'loading' });
          setStep('project');
        }}
      />
    );
  } else if (ready && choice) {
    // Functional updates, so two quick taps never drop the first one.
    const set = (next: (c: ShareChoice) => Partial<ShareChoice>) =>
      setChoice((c) => (c ? { ...c, ...next(c) } : c));
    const toggle = (ids: string[], id: string, on: boolean) =>
      on ? [...ids.filter((x) => x !== id), id] : ids.filter((x) => x !== id);
    const nothing = !ready.brief && ready.boards.length === 0 && ready.plans.length === 0;
    body = (
      <View style={styles.list}>
        <Text variant="small" tone="secondary">
          {ready.projectName}
        </Text>
        <Checkbox
          label={PROJECT_SHARE.brief}
          checked={choice.brief}
          disabled={!ready.brief}
          reason={PROJECT_SHARE.noBrief}
          onChange={(on) => set(() => ({ brief: on }))}
        />
        {ready.boards.map((b) => (
          <Checkbox
            key={b.id}
            label={b.title}
            description={PROJECT_SHARE.board}
            checked={choice.boardIds.includes(b.id)}
            onChange={(on) => set((c) => ({ boardIds: toggle(c.boardIds, b.id, on) }))}
          />
        ))}
        {ready.plans.map((p) => (
          <Checkbox
            key={p.id}
            label={PROJECT_SHARE.planLine(p.title, p.version)}
            description={PROJECT_SHARE.plan}
            checked={choice.planIds.includes(p.id)}
            onChange={(on) => set((c) => ({ planIds: toggle(c.planIds, p.id, on) }))}
          />
        ))}
        {nothing ? (
          <Text variant="small" tone="secondary">
            {PROJECT_SHARE.nothingYet}
          </Text>
        ) : null}
        {count > 0 ? (
          <WillSeeBox first={counterpartFirst} lines={willSeeLines(ready, choice)} />
        ) : null}
      </View>
    );
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={step === 'project' ? PROJECT_SHARE.pickTitle : PROJECT_SHARE.whatToShare}
      footer={
        step === 'items' && ready && choice ? (
          <View style={styles.footer}>
            {count === 0 ? (
              <Text variant="small" tone="secondary">
                {PROJECT_SHARE.tickOne}
              </Text>
            ) : null}
            <Button
              label={PROJECT_SHARE.done}
              disabled={count === 0}
              onPress={() => onDone(ready, choice)}
            />
          </View>
        ) : undefined
      }
    >
      <View style={styles.body}>{body}</View>
    </BottomSheet>
  );
}

/** "{name} will see" (083 to 085): exactly what sending shares, and that no contact details go. */
export function WillSeeBox({ first, lines }: { first: string; lines: string[] }) {
  return (
    <View
      style={styles.see}
      testID="will-see"
      accessibilityLabel={`${PROJECT_SHARE.willSee(first)}: ${lines.join(', ')}. ${PROJECT_SHARE.noContact}`}
    >
      <View style={styles.seeHead}>
        <Icon name="show" size={size.iconMd} color={color.textSecondary} />
        <Text variant="label">{PROJECT_SHARE.willSee(first)}</Text>
      </View>
      {lines.map((l) => (
        <Text key={l} variant="body">
          {`• ${l}`}
        </Text>
      ))}
      <View style={styles.rule} />
      <Text variant="small" tone="secondary">
        {PROJECT_SHARE.noContact}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[12] },
  list: { gap: space[8] },
  flex: { flex: 1 },
  footer: { gap: space[8] },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    minHeight: size.row,
    paddingVertical: space[4],
    paddingHorizontal: space[8],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  pressed: { backgroundColor: color.bgSubtle },
  thumb: {
    width: space[40],
    height: space[40],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.tile,
    backgroundColor: color.bgSunken,
  },
  see: {
    gap: space[8],
    padding: space[16],
    borderRadius: radius.card,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.bgSubtle,
  },
  seeHead: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  rule: { height: size.hairline, backgroundColor: color.borderSubtle },
});
