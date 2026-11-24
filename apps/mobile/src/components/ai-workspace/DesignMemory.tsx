/*
 * ARD 07 (prompt 07 E.17, E.18, G) in Fine-tune on the phone:
 * - "What Tatva remembers for this room": the project's server-owned preferences as removable
 *   chips with "Clear"; empty says "Tatva learns from the concepts you keep". Removing a chip or
 *   Clear is the one save that sends `settings.preferences` (the host does the PATCH).
 * - "Show Vastu guidance (optional)": a switch bound to `settings.vastu`; when on, a labelled panel
 *   with the server's lines (`project.vastu`) and always its footer. No lines says "No common Vastu
 *   guidance for this room type" with "Turn off". Guidance only, never part of an image instruction.
 */

import { preferencesEmpty, type WorkspacePreferences, type WorkspaceVastu } from '@tatva/contracts';
import { X } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { t } from './workspace-copy';
import {
  clearedPreferences,
  preferenceChips,
  slugWords,
  withoutChip,
  type PrefChip,
} from './workspace-model';
import { WsButton, WsText } from './ws-kit';

export function PreferencesSection({
  preferences,
  styleName = slugWords,
  onChange,
  disabled,
  now = () => new Date().toISOString(),
}: {
  preferences: WorkspacePreferences | null | undefined;
  /** A style slug's display name (from the style list), else its words. */
  styleName?: (slug: string) => string;
  onChange: (next: WorkspacePreferences) => void;
  disabled: boolean;
  now?: () => string;
}) {
  const chips: PrefChip[] =
    preferences && !preferencesEmpty(preferences) ? preferenceChips(preferences, styleName) : [];
  return (
    <View style={k.group} testID="ws-prefs">
      <WsText variant="label" header>
        {t('ws.prefs.title')}
      </WsText>
      {chips.length === 0 || !preferences ? (
        <WsText variant="small" tone="secondary" testID="ws-prefs-empty">
          {t('ws.prefs.empty')}
        </WsText>
      ) : (
        <>
          <View style={k.chips}>
            {chips.map((chip) => (
              <Pressable
                key={chip.key}
                testID={`ws-pref-${chip.key}`}
                accessibilityRole="button"
                accessibilityLabel={t('ws.prefs.remove', { item: chip.text })}
                accessibilityState={{ disabled }}
                disabled={disabled}
                onPress={() => onChange(withoutChip(preferences, chip, now()))}
                style={[k.chip, disabled && k.off]}
              >
                <WsText variant="label">{chip.text}</WsText>
                <X size={size.iconSm} color={c.textSecondary} strokeWidth={size.iconStroke} />
              </Pressable>
            ))}
          </View>
          <View style={k.clearRow}>
            <WsButton
              testID="ws-prefs-clear"
              label={t('ws.prefs.clear')}
              variant="tertiary"
              small
              disabled={disabled}
              onPress={() => onChange(clearedPreferences(now()))}
            />
          </View>
        </>
      )}
    </View>
  );
}

export function VastuSection({
  on,
  onToggle,
  vastu,
  disabled,
}: {
  on: boolean;
  onToggle: (on: boolean) => void;
  /** `project.vastu` (null until the server has the switch saved as on). */
  vastu: WorkspaceVastu | null | undefined;
  disabled: boolean;
}) {
  return (
    <View style={k.group}>
      <Pressable
        testID="ws-vastu-toggle"
        accessibilityRole="switch"
        accessibilityLabel={t('ws.vastu.toggle')}
        accessibilityState={{ checked: on, disabled }}
        disabled={disabled}
        onPress={() => onToggle(!on)}
        style={k.switchRow}
      >
        <View style={k.switchText}>
          <WsText variant="label">{t('ws.vastu.toggle')}</WsText>
        </View>
        <View style={[k.track, on && k.trackOn, disabled && k.off]}>
          <View style={[k.thumb, on && k.thumbOn]} />
        </View>
      </Pressable>
      {on && vastu ? (
        <View
          style={k.panel}
          accessibilityRole="summary"
          accessibilityLabel={t('ws.vastu.title')}
          testID="ws-vastu-panel"
        >
          <WsText variant="eyebrow" tone="secondary" header>
            {t('ws.vastu.title')}
          </WsText>
          {vastu.lines.length === 0 ? (
            <>
              <WsText variant="small" testID="ws-vastu-none">
                {t('ws.vastu.none')}
              </WsText>
              <View style={k.clearRow}>
                <WsButton
                  testID="ws-vastu-off"
                  label={t('ws.vastu.turn_off')}
                  variant="tertiary"
                  small
                  disabled={disabled}
                  onPress={() => onToggle(false)}
                />
              </View>
            </>
          ) : (
            <View style={k.lines}>
              {vastu.lines.map((line, i) => (
                <WsText key={`${i}-${line}`} variant="small">
                  {line}
                </WsText>
              ))}
            </View>
          )}
          <WsText variant="caption" tone="secondary" testID="ws-vastu-footer">
            {vastu.footer}
          </WsText>
        </View>
      ) : null}
    </View>
  );
}

const k = StyleSheet.create({
  group: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    minHeight: size.target,
    paddingHorizontal: size.chipPadX,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
  },
  off: { opacity: 0.6 },
  clearRow: { flexDirection: 'row' },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    minHeight: size.target,
  },
  switchText: { flex: 1 },
  track: {
    width: size.switchW,
    height: size.switchH,
    borderRadius: radius.ctl,
    padding: space[2],
    justifyContent: 'center',
    backgroundColor: c.bgSunken,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
  },
  trackOn: { backgroundColor: c.actionPrimary, borderColor: c.actionPrimary },
  thumb: {
    width: size.switchH - space[8],
    height: size.switchH - space[8],
    borderRadius: radius.ctl,
    backgroundColor: c.surfaceCard,
  },
  thumbOn: { alignSelf: 'flex-end' },
  panel: {
    gap: space[8],
    padding: space[12],
    borderRadius: radius.tile,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
    backgroundColor: c.surfaceCard,
  },
  lines: { gap: space[4] },
});
