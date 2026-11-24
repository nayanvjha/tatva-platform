/*
 * 02-SCREEN-SPECS.md section 4.5 "Region edit mode", the edit bar on the phone (ARD 09): it replaces
 * the sheet content while "Change one part" is open. The same controls as the web: the type of
 * change, what should change (with its counter), one optional inspiration photo, the objects found
 * for tap to select, the scope line and Cancel. `EditApplyBar` is the sheet footer: "Make this
 * change" with the uses line or the reason it cannot run (`editBarState`). No haptics.
 */

import type { EditKind, WorkspaceReference, WorkspaceSegment } from '@tatva/contracts';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { PrivateImage } from '@/components/ai/PrivateImage';
import { radius, size, space, typography } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { EDIT_KINDS, type EditBarState, type SegmentsView } from './edit-model';
import { t, type WsKey } from './workspace-copy';
import { WsButton, WsChips, WsNote, WsSection, WsText } from './ws-kit';

const KIND_KEYS: Record<EditKind, WsKey> = {
  material: 'ws.edit.kind.material',
  colour: 'ws.edit.kind.colour',
  replace: 'ws.edit.kind.replace',
  remove: 'ws.edit.kind.remove',
  add: 'ws.edit.kind.add',
  lighting: 'ws.edit.kind.lighting',
};

export function EditBar({
  kind,
  onKind,
  instruction,
  onInstruction,
  max,
  references,
  referenceId,
  onReference,
  segmentsView,
  segments,
  selectedLabels,
  onToggleSegment,
  onFindObjects,
  findBusy = false,
  offline,
  scope,
  note,
  onCancel,
  onFocus,
}: {
  kind: EditKind;
  onKind: (k: EditKind) => void;
  instruction: string;
  onInstruction: (v: string) => void;
  max: number;
  /** The project's ready inspiration pictures (at most one is sent). */
  references: readonly WorkspaceReference[];
  referenceId: string | null;
  onReference: (id: string | null) => void;
  segmentsView: SegmentsView;
  segments: readonly WorkspaceSegment[];
  selectedLabels: readonly string[];
  onToggleSegment: (label: string) => void;
  onFindObjects: () => void;
  findBusy?: boolean;
  offline: boolean;
  /** `ws.edit.whole_scope` or `ws.edit.rest_kept`. */
  scope: string;
  /** The last refusal or failure, in plain words. */
  note: string | null;
  onCancel: () => void;
  onFocus?: () => void;
}) {
  return (
    <View style={s.root} testID="ws-edit-bar">
      <View style={s.head}>
        <WsText variant="title3" header>
          {t('ws.edit.title')}
        </WsText>
        <WsButton
          testID="ws-edit-cancel"
          label={t('ws.edit.cancel')}
          variant="tertiary"
          small
          onPress={onCancel}
        />
      </View>
      {offline ? <WsNote testID="ws-edit-offline" title={t('ws.edit.offline')} /> : null}
      {note ? <WsNote testID="ws-edit-note" tone="danger" title={note} /> : null}

      <WsSection title={t('ws.edit.kind_label')}>
        <WsChips
          testID="ws-edit-kinds"
          label={t('ws.edit.kind_label')}
          options={EDIT_KINDS.map((k) => ({ value: k, label: t(KIND_KEYS[k]) }))}
          value={kind}
          onChange={onKind}
        />
        <WsText variant="small" tone="secondary" testID="ws-edit-scope">
          {scope}
        </WsText>
      </WsSection>

      <WsSection title={t('ws.edit.instruction')}>
        <TextInput
          testID="ws-edit-instruction"
          accessibilityLabel={t('ws.edit.instruction')}
          accessibilityHint={t('ws.edit.counter', { n: instruction.length, max })}
          value={instruction}
          maxLength={max}
          multiline
          placeholder={t('ws.edit.instruction_placeholder')}
          placeholderTextColor={c.textTertiary}
          onFocus={onFocus}
          onChangeText={onInstruction}
          style={s.input}
        />
        <WsText variant="caption" tone="secondary" testID="ws-edit-counter">
          {t('ws.edit.counter', { n: instruction.length, max })}
        </WsText>
      </WsSection>

      {references.length > 0 ? (
        <WsSection title={t('ws.edit.reference')}>
          <View
            style={s.refs}
            accessibilityRole="radiogroup"
            accessibilityLabel={t('ws.edit.reference')}
          >
            <Pressable
              testID="ws-edit-ref-none"
              accessibilityRole="radio"
              accessibilityLabel={t('ws.edit.reference_none')}
              accessibilityState={{ checked: referenceId === null }}
              onPress={() => onReference(null)}
              style={[s.ref, s.refNone, referenceId === null && s.refOn]}
            >
              <WsText variant="caption">{t('ws.edit.reference_none')}</WsText>
            </Pressable>
            {references.map((r, i) => (
              <Pressable
                key={r.id}
                testID={`ws-edit-ref-${r.id}`}
                accessibilityRole="radio"
                accessibilityLabel={`${t('ws.edit.reference')} ${i + 1}`}
                accessibilityState={{ checked: referenceId === r.id }}
                onPress={() => onReference(r.id)}
                style={[s.ref, referenceId === r.id && s.refOn]}
              >
                <PrivateImage
                  fileId={r.file_id}
                  variant="thumb"
                  style={s.thumb}
                  label={`${t('ws.edit.reference')} ${i + 1}`}
                />
              </Pressable>
            ))}
          </View>
        </WsSection>
      ) : null}

      {segmentsView !== 'off' ? (
        <WsSection title={t('ws.edit.objects')}>
          {segmentsView === 'ready' ? (
            <View style={s.objects} testID="ws-edit-objects">
              {segments.map((seg) => {
                const on = selectedLabels.includes(seg.label);
                return (
                  <Pressable
                    key={seg.label}
                    testID={`ws-edit-object-${seg.label}`}
                    accessibilityRole="checkbox"
                    accessibilityLabel={seg.label}
                    accessibilityState={{ checked: on }}
                    onPress={() => onToggleSegment(seg.label)}
                    style={[s.object, on && s.objectOn]}
                  >
                    <WsText variant="label" tone={on ? 'onInverse' : 'primary'}>
                      {seg.label}
                    </WsText>
                  </Pressable>
                );
              })}
            </View>
          ) : segmentsView === 'loading' ? (
            <WsText variant="small" tone="secondary" live testID="ws-edit-segments-loading">
              {t('ws.edit.segments_loading')}
            </WsText>
          ) : segmentsView === 'not_set_up' ? (
            <WsText variant="small" tone="secondary" testID="ws-edit-segments-unavailable">
              {t('ws.edit.segments_unavailable')}
            </WsText>
          ) : (
            <>
              {segmentsView === 'failed' ? (
                <WsText variant="small" tone="secondary" testID="ws-edit-segments-failed">
                  {t('ws.edit.segments_failed')}
                </WsText>
              ) : null}
              <WsButton
                testID="ws-edit-find"
                label={t('ws.edit.segments_find')}
                variant="secondary"
                small
                busy={findBusy}
                disabled={offline || findBusy}
                onPress={onFindObjects}
              />
            </>
          )}
        </WsSection>
      ) : null}

      <WsText variant="caption" tone="secondary" testID="ws-edit-lasso">
        {t('ws.edit.lasso_web_only')}
      </WsText>
    </View>
  );
}

/** The sheet footer in edit mode: "Make this change" and the one line under it. */
export function EditApplyBar({ state, onPress }: { state: EditBarState; onPress: () => void }) {
  return (
    <View style={s.apply} testID="ws-edit-apply-bar">
      <WsButton
        testID="ws-edit-apply"
        label={state.label}
        disabled={state.disabled}
        hint={state.line ?? undefined}
        onPress={onPress}
      />
      {state.line ? (
        <WsText variant="caption" tone="secondary" testID="ws-edit-line">
          {state.line}
        </WsText>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  root: { gap: space[8] },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  input: {
    ...typography.body,
    color: c.textPrimary,
    minHeight: size.textArea,
    padding: space[12],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
    textAlignVertical: 'top',
  },
  refs: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  ref: {
    minWidth: size.target,
    minHeight: size.target,
    borderRadius: radius.img,
    borderWidth: 2,
    borderColor: c.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  refNone: { paddingHorizontal: space[12], backgroundColor: c.surfaceCard },
  refOn: { borderColor: c.borderSelected },
  thumb: { width: space[64], height: space[48], borderRadius: radius.img },
  objects: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  object: {
    minHeight: size.target,
    paddingHorizontal: space[12],
    justifyContent: 'center',
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
  },
  objectOn: { backgroundColor: c.surfaceInverse, borderColor: c.surfaceInverse },
  apply: { gap: space[4] },
});
