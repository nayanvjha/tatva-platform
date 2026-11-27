/*
 * ARD 07 (prompt 07 E.17, E.18, G) in Fine-tune on the phone:
 * - "What Tatva remembers for this room": the project's server-owned preferences as removable
 *   chips with "Clear"; empty says "Tatva learns from the concepts you keep". Removing a chip or
 *   Clear is the one save that sends `settings.preferences` (the host does the PATCH).
 * - "Show Vastu guidance (optional)": a switch bound to `settings.vastu`; when on, a labelled panel
 *   with the server's lines (`project.vastu`) and always its footer. No lines says "No common Vastu
 *   guidance for this room type" with "Turn off". Guidance only, never part of an image instruction.
 * - RR-8: inside the panel, "Which way does this wall face?" (N, NE, E, SE, S, SW, W, NW or Not
 *   sure), saved per project through the room options route and never read from the photo. The
 *   lines then come from that route (the shared Vastu rules for this room and wall); before it
 *   answers, or on an older server, the payload's lines show. "Vastu interpretations differ; this
 *   is guidance, not certification." is always shown while the panel is open.
 */

import {
  preferencesEmpty,
  type VastuWallFacing,
  type WorkspacePreferences,
  type WorkspaceVastu,
  type WorkspaceVastuGuidance,
} from '@tatva/contracts';
import { Icon } from '@tatva/icons/native';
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
import { WsButton, WsChips, WsText, type ChipOption } from './ws-kit';

/** RR-8: the wall's direction as the member says it, with what the room options route answered. */
export interface VastuFacingControl {
  facing: VastuWallFacing | null;
  /** The route's guidance for this wall (null until it answers, or on an older server). */
  guidance: WorkspaceVastuGuidance | null;
  onChange: (facing: VastuWallFacing) => void;
  saving: boolean;
  failed: boolean;
}

const NOT_CHOSEN = 'none';
const DIRECTIONS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const;
const facingChoices = (): ChipOption<VastuWallFacing | typeof NOT_CHOSEN>[] => [
  ...DIRECTIONS.map((d) => ({
    value: d,
    label: t(`ws.vastu.dir_${d}`),
    a11y: t(`ws.vastu.dir_${d}_long`),
  })),
  { value: 'unsure' as const, label: t('ws.vastu.facing_unsure') },
];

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
                <Icon name="close" size={size.iconSm} color={c.textSecondary} />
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
  facing,
}: {
  on: boolean;
  onToggle: (on: boolean) => void;
  /** `project.vastu` (null until the server has the switch saved as on). */
  vastu: WorkspaceVastu | null | undefined;
  disabled: boolean;
  /** RR-8: the wall's direction question; omitted (older callers) shows today's panel. */
  facing?: VastuFacingControl;
}) {
  const guided = facing?.guidance ?? null;
  const lines = guided ? guided.lines : (vastu?.lines ?? []);
  const footer = guided ? guided.footer : (vastu?.footer ?? '');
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
          {facing ? (
            <View style={k.facing} testID="ws-vastu-facing">
              <WsText variant="label">{t('ws.vastu.facing_q')}</WsText>
              <WsChips
                label={t('ws.vastu.facing_q')}
                options={facingChoices()}
                value={facing.facing ?? NOT_CHOSEN}
                onChange={(v) => {
                  if (v !== NOT_CHOSEN) facing.onChange(v);
                }}
                disabled={disabled || facing.saving}
                testID="ws-vastu-facing-chips"
              />
              <WsText variant="caption" tone="secondary">
                {t('ws.vastu.facing_help')}
              </WsText>
              {facing.failed ? (
                <WsText variant="caption" tone="danger" live testID="ws-vastu-facing-failed">
                  {t('ws.vastu.facing_failed')}
                </WsText>
              ) : null}
            </View>
          ) : null}
          {lines.length === 0 ? (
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
            <View style={k.lines} testID="ws-vastu-lines">
              {lines.map((line, i) => (
                <WsText key={`${i}-${line}`} variant="small">
                  {line}
                </WsText>
              ))}
            </View>
          )}
          {facing ? (
            <WsText variant="caption" tone="secondary" testID="ws-vastu-note">
              {guided?.note ?? t('ws.vastu.note')}
            </WsText>
          ) : null}
          <WsText variant="caption" tone="secondary" testID="ws-vastu-footer">
            {footer}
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
  facing: { gap: space[4] },
});
