/*
 * T2 lock elements (phone half): "Keep parts and redesign the rest", opened from the result row's
 * More on a generated design. The member ticks up to 8 parts (the 12 named elements as chips, plus
 * one short item in their own words). "Save kept parts" stores them with `PUT .../locks` for this
 * design's version; "Redesign the rest" saves first when the picks changed (and stops if that
 * fails, so a run never starts with old locks), then the screen sends `POST .../locks/generations`
 * with the current settings. The run then shows like any run (progress and the concept strip).
 *
 * Nothing is ignored in silence: while the lock-aware instructions are off the button is off with
 * a plain line, and every refusal (no locks, use limit, offline, a run already going) is words.
 */

import { Icon } from '@tatva/icons/native';
import type { UpdateWorkspaceLocks, WorkspaceLocks } from '@tatva/contracts';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { BottomSheet } from '@/components/Overlays';
import { Text } from '@/components/Text';
import type { WsResult } from '@/lib/workspace';
import { radius, size, space, typography } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import {
  ELEMENT_LOCKS_MAX,
  LOCK_ELEMENTS,
  canAddMore,
  cleanFreeText,
  fromOtherDesign,
  keptList,
  lockLabel,
  lockRefusalOf,
  locksBody,
  pickedElements,
  picksChanged,
  startingPicks,
  type LockRefusal,
} from './lock-model';
import { t } from './workspace-copy';
import { WsButton, WsText } from './ws-kit';

export function KeepPartsSheet({
  visible,
  onClose,
  versionId,
  locks,
  readOnly,
  save,
  redesign,
}: {
  visible: boolean;
  onClose: () => void;
  /** The generated version the parts are kept from. */
  versionId: string;
  /** The saved locks (from `GET` or the last `PUT`). */
  locks: WorkspaceLocks | null;
  /** Offline or the 24 h copy: everything reads, nothing saves. */
  readOnly: boolean;
  save: (body: UpdateWorkspaceLocks) => Promise<WsResult<WorkspaceLocks>>;
  /**
   * The Generate bar's state for this press (off with its reason: a run going, the use limit,
   * paused) and the press itself; it answers the refusal, or null once the run started.
   */
  redesign: {
    disabled: boolean;
    line: string | null;
    run: () => Promise<LockRefusal | null>;
  };
}) {
  // The screen mounts the sheet per open (keyed by the version), so it starts from what is saved.
  const start = startingPicks(locks, versionId);
  const [chips, setChips] = useState<string[]>(start.chips);
  const [free, setFree] = useState(start.free);
  const [busy, setBusy] = useState<'save' | 'redesign' | 'clear' | null>(null);
  const [message, setMessage] = useState<{ text: string; danger: boolean } | null>(null);
  const [lockOff, setLockOff] = useState(false);

  const picked = pickedElements(chips, free);
  const freeBad = free.trim().length > 0 && cleanFreeText(free) === null;
  const changed = picksChanged(locks, versionId, picked);
  const savedHere = locks?.source_version_id === versionId && (locks?.locks.length ?? 0) > 0;
  const other = fromOtherDesign(locks, versionId);
  const available = !!locks?.regenerate_available && !lockOff;
  const more = canAddMore(chips, free);

  const toggle = (el: string) => {
    setMessage(null);
    setChips((cur) => (cur.includes(el) ? cur.filter((x) => x !== el) : [...cur, el]));
  };

  const doSave = async (elements: string[]): Promise<boolean> => {
    const r = await save(locksBody(elements, versionId));
    if (r.ok) return true;
    setMessage({ text: r.aborted ? t('ws.lock.offline') : lockRefusalOf(r).text, danger: true });
    return false;
  };

  const pressSave = async () => {
    if (busy || readOnly || freeBad) return;
    setBusy('save');
    const ok = await doSave(picked);
    setBusy(null);
    if (ok)
      setMessage({
        text: picked.length ? t('ws.lock.saved') : t('ws.lock.cleared'),
        danger: false,
      });
  };

  const pressClear = async () => {
    if (busy || readOnly) return;
    setBusy('clear');
    const ok = await doSave([]);
    setBusy(null);
    if (ok) {
      setChips([]);
      setFree('');
      setMessage({ text: t('ws.lock.cleared'), danger: false });
    }
  };

  const pressRedesign = async () => {
    if (busy || readOnly || freeBad || picked.length === 0) return;
    setBusy('redesign');
    setMessage(null);
    // Saved first, and only a saved list is ever used: a failed save stops here.
    if (changed && !(await doSave(picked))) {
      setBusy(null);
      return;
    }
    const why = await redesign.run();
    setBusy(null);
    if (!why) return;
    if (why.kind === 'lock_off') setLockOff(true);
    setMessage({ text: why.text, danger: true });
  };

  const redesignOff =
    readOnly || !available || redesign.disabled || picked.length === 0 || freeBad || busy !== null;
  const redesignLine = readOnly
    ? t('ws.lock.offline')
    : !available
      ? t('ws.lock.off')
      : redesign.disabled
        ? redesign.line
        : picked.length === 0
          ? t('ws.lock.pick_first')
          : null;

  return (
    <BottomSheet visible={visible} onClose={onClose} title={t('ws.lock.title')} tabletPanel>
      <View style={k.body} testID="ws-keep-parts">
        <WsText variant="small" tone="secondary">
          {t('ws.lock.help', { max: ELEMENT_LOCKS_MAX })}
        </WsText>
        {other && locks ? (
          <WsText variant="small" tone="secondary" testID="ws-lock-other">
            {t('ws.lock.other_design', { items: keptList(locks.locks.map((l) => l.element)) })}
          </WsText>
        ) : null}
        <View style={k.chips} accessibilityLabel={t('ws.lock.title')}>
          {LOCK_ELEMENTS.map((el) => {
            const on = chips.includes(el);
            const off = readOnly || (!on && !more);
            const label = lockLabel(el);
            return (
              <Pressable
                key={el}
                testID={`ws-lock-${el}`}
                accessibilityRole="checkbox"
                accessibilityLabel={label}
                accessibilityState={{ checked: on, disabled: off }}
                onPress={off ? undefined : () => toggle(el)}
                style={[k.chip, on && k.chipOn, off && k.chipOff]}
              >
                {on ? <Icon name="check" size={size.iconSm} color={c.selectedText} /> : null}
                <Text
                  variant="label"
                  style={{ color: off ? c.textDisabled : on ? c.selectedText : c.textPrimary }}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <WsText variant="label">{t('ws.lock.other_label')}</WsText>
        <TextInput
          testID="ws-lock-free"
          accessibilityLabel={t('ws.lock.other_label')}
          value={free}
          maxLength={40}
          editable={!readOnly && (more || free.length > 0)}
          placeholder={t('ws.lock.other_placeholder')}
          placeholderTextColor={c.textTertiary}
          onChangeText={(v) => {
            setMessage(null);
            setFree(v);
          }}
          style={k.input}
        />
        {freeBad ? (
          <WsText variant="small" tone="danger" testID="ws-lock-free-bad">
            {t('ws.lock.other_bad')}
          </WsText>
        ) : null}
        <WsText variant="caption" tone="secondary" testID="ws-lock-count">
          {t('ws.lock.count', { n: picked.length, max: ELEMENT_LOCKS_MAX })}
        </WsText>
        {message ? (
          <WsText
            variant="small"
            tone={message.danger ? 'danger' : 'secondary'}
            live
            testID="ws-lock-message"
          >
            {message.text}
          </WsText>
        ) : null}
        <View style={k.row}>
          <WsButton
            testID="ws-lock-redesign"
            label={t('ws.lock.redesign')}
            small
            disabled={redesignOff}
            busy={busy === 'redesign'}
            hint={redesignLine ?? undefined}
            onPress={() => void pressRedesign()}
          />
          <WsButton
            testID="ws-lock-save"
            label={t('ws.lock.save')}
            variant="secondary"
            small
            disabled={readOnly || !changed || freeBad || busy !== null}
            busy={busy === 'save'}
            onPress={() => void pressSave()}
          />
          {savedHere ? (
            <WsButton
              testID="ws-lock-clear"
              label={t('ws.lock.clear')}
              variant="tertiary"
              small
              disabled={readOnly || busy !== null}
              busy={busy === 'clear'}
              onPress={() => void pressClear()}
            />
          ) : null}
        </View>
        {redesignLine ? (
          <WsText variant="caption" tone="secondary" testID="ws-lock-redesign-line">
            {redesignLine}
          </WsText>
        ) : null}
      </View>
    </BottomSheet>
  );
}

const k = StyleSheet.create({
  body: { gap: space[12], paddingBottom: space[16] },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  chip: {
    minHeight: size.target,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    paddingHorizontal: size.chipPadX,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
  },
  chipOn: { backgroundColor: c.selectedBg, borderColor: c.borderSelected },
  chipOff: { opacity: 0.6 },
  input: {
    ...typography.body,
    color: c.textPrimary,
    minHeight: size.target,
    paddingHorizontal: space[12],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
  },
});
