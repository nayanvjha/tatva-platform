/*
 * 02-SCREEN-SPECS.md section 4.8 "Version history" on the phone: the strip under the canvas with the
 * newest kept versions first and the current one marked, and "All versions" opening the full
 * history screen. Thumbnails use the `thumb` variant. Empty until a design is kept
 * (`ws.versions.empty`). ARD 06: concepts are stored as versions before they are kept, so each
 * version made for a concept says "Kept" or "Not kept" (read from the project's concepts).
 */

import type { RedesignVersion, WorkspaceRun } from '@tatva/contracts';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { PrivateImage } from '@/components/ai/PrivateImage';
import { radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { t } from './workspace-copy';
import { versionKept, versionName, versionsNewestFirst } from './workspace-model';
import { WsButton, WsText } from './ws-kit';

export function VersionList({
  versions,
  currentId,
  selectedId,
  onView,
  onAll,
  runs = [],
  edit,
}: {
  /**
   * ARD 09: "Change one part" on the selected version (only while `edits_state` is not `off`);
   * `notSetUp` shows it switched off with the reason.
   */
  edit?: { notSetUp: boolean; onEdit: () => void };
  versions: readonly RedesignVersion[];
  /** The project's runs, to tell kept concept versions from unkept ones. */
  runs?: readonly Pick<WorkspaceRun, 'concepts'>[];
  currentId: string | null;
  selectedId: string | null;
  onView: (v: RedesignVersion) => void;
  onAll: () => void;
}) {
  const list = versionsNewestFirst(versions);
  return (
    <View style={s.wrap} testID="ws-versions">
      {list.length === 0 ? (
        <WsText variant="caption" tone="secondary">
          {t('ws.versions.empty')}
        </WsText>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityLabel={t('ws.versions.strip_label')}
          contentContainerStyle={s.row}
        >
          {list.map((v) => {
            const current = v.id === currentId;
            const on = v.id === selectedId;
            const kept = versionKept(v, runs);
            const keptWord =
              kept === null ? null : kept ? t('ws.canvas.kept') : t('ws.canvas.not_kept');
            const name = [versionName(v), keptWord, current ? t('ws.versions.current') : null]
              .filter(Boolean)
              .join(', ');
            return (
              <Pressable
                key={v.id}
                testID={`ws-version-${v.id}`}
                accessibilityRole="button"
                accessibilityLabel={name}
                accessibilityState={{ selected: on }}
                onPress={() => onView(v)}
                style={[s.item, on && s.itemOn]}
              >
                <PrivateImage fileId={v.file_id} variant="thumb" style={s.thumb} label={name} />
                {current ? (
                  <View style={s.badge}>
                    <WsText variant="caption">{t('ws.versions.current')}</WsText>
                  </View>
                ) : null}
                {keptWord ? (
                  <View style={[s.keptTag, kept && s.keptTagOn]}>
                    <WsText variant="caption" tone={kept ? 'onInverse' : 'secondary'}>
                      {keptWord}
                    </WsText>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
      )}
      {edit ? (
        <View style={s.edit}>
          <WsButton
            testID="ws-edit-region"
            label={t('ws.canvas.edit_region')}
            variant="secondary"
            small
            disabled={edit.notSetUp}
            hint={edit.notSetUp ? t('ws.edit.not_set_up') : undefined}
            onPress={edit.onEdit}
          />
          {edit.notSetUp ? (
            <WsText variant="caption" tone="secondary" testID="ws-edit-not-set-up">
              {t('ws.edit.not_set_up')}
            </WsText>
          ) : null}
        </View>
      ) : null}
      {list.length > 0 ? (
        <WsButton label={t('ws.versions.all')} variant="tertiary" small onPress={onAll} />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  keptTag: {
    position: 'absolute',
    top: space[2],
    right: space[2],
    paddingHorizontal: space[4],
    borderRadius: radius.xs,
    backgroundColor: c.bgSunken,
  },
  keptTagOn: { backgroundColor: c.surfaceInverse },
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.target,
  },
  edit: { gap: space[2], maxWidth: '100%' },
  row: { gap: space[8] },
  item: { borderRadius: radius.img, borderWidth: 2, borderColor: c.bgPage },
  itemOn: { borderColor: c.borderSelected },
  thumb: {
    width: space[64],
    height: space[48],
    borderRadius: radius.img,
    backgroundColor: c.bgSunken,
  },
  badge: {
    position: 'absolute',
    bottom: space[2],
    left: space[2],
    paddingHorizontal: space[4],
    borderRadius: radius.xs,
    backgroundColor: c.selectedBg,
  },
});
